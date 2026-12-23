"""PDF parsing: turn a file into located elements (headings, text, tables, figures).

Pure and synchronous (runs in a worker thread). Coordinates are PDF points with a top-left origin,
exactly as PyMuPDF reports them, so a box drawn over a 72-dpi render of the page lines up 1:1.

Nothing here interprets the document's content. Text is extracted as data, never followed.
"""

from __future__ import annotations

import re
import shutil
import statistics
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pymupdf

from app.services import word

BBox = tuple[float, float, float, float]

# Images smaller than this (points, either side) are rules, bullets or logos rather than figures.
MIN_FIGURE_SIDE = 40.0
# A page is treated as scanned if it has no extractable text and an image covering most of it.
SCAN_COVERAGE = 0.6


@dataclass
class ParsedElement:
    page_no: int
    kind: str  # heading | text | table | figure
    text: str
    bbox: BBox
    data: dict[str, Any] | None = None
    source: str = "text_layer"


@dataclass
class ParsedPage:
    page_no: int
    width: float
    height: float
    has_text_layer: bool
    ocr_applied: bool = False


@dataclass
class ParsedDocument:
    pages: list[ParsedPage] = field(default_factory=list)
    elements: list[ParsedElement] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def ocr_available() -> bool:
    """Tesseract must be installed for PyMuPDF's OCR to work."""
    return shutil.which("tesseract") is not None


def open_as_pdf(path: Path, mime_type: str) -> pymupdf.Document:
    """Open a PDF; render a Word document (cached beside it as `<name>.pdf`, so every page, box and
    citation keeps pointing at the same rendering); or wrap a single image as a one-page PDF."""
    if mime_type == "application/pdf":
        return pymupdf.open(path)
    if mime_type == word.DOCX_MIME:
        rendered = path.with_name(path.name + ".pdf")
        if not rendered.exists():
            tmp = rendered.with_name(rendered.name + ".part")
            tmp.write_bytes(word.render(path.read_bytes(), max_pages=5000).pdf)
            tmp.replace(rendered)
        return pymupdf.open(rendered)
    with pymupdf.open(path) as img:
        pdf_bytes = img.convert_to_pdf()
    return pymupdf.open("pdf", pdf_bytes)


@dataclass
class UploadCheck:
    """What an upload is, learned without parsing it. `problem` is a user-facing reason to refuse."""

    pages: int = 0
    megapixels: float = 0.0
    problem: str | None = None
    too_large: bool = False


_JPEG_SOF = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}


def image_size(data: bytes) -> tuple[int, int] | None:
    """Width and height from a PNG or JPEG header, without decoding the pixels."""
    if data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) >= 24:
        return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    if data.startswith(b"\xff\xd8"):
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                return None
            marker = data[i + 1]
            if marker == 0xFF:  # fill byte
                i += 1
                continue
            if marker in _JPEG_SOF:
                return int.from_bytes(data[i + 7 : i + 9], "big"), int.from_bytes(data[i + 5 : i + 7], "big")
            if 0xD0 <= marker <= 0xD9 or marker == 0x01:  # markers without a length
                i += 2
                continue
            i += 2 + int.from_bytes(data[i + 2 : i + 4], "big")
    return None


def inspect_upload(data: bytes, mime_type: str, max_pages: int, max_megapixels: int) -> UploadCheck:
    """Refuse what would fail or overload parsing: unreadable or password-protected PDFs, more pages
    than allowed, and images whose pixel count would blow up memory once decoded."""
    if mime_type == word.DOCX_MIME:
        try:
            r = word.render(data, max_pages)
        except word.WordError as exc:
            return UploadCheck(problem=str(exc))
        except Exception:
            return UploadCheck(problem="This Word document couldn't be read. It may be damaged.")
        if r.truncated:
            return UploadCheck(
                pages=r.pages,
                too_large=True,
                problem=f"This Word document runs past {max_pages:,} pages; that's the limit.",
            )
        return UploadCheck(pages=r.pages)
    if mime_type != "application/pdf":
        size = image_size(data)
        if size is None:
            return UploadCheck(problem="The image couldn't be read. Try exporting it again as PNG or JPEG.")
        mp = size[0] * size[1] / 1_000_000
        if mp > max_megapixels:
            return UploadCheck(
                megapixels=mp,
                too_large=True,
                problem=f"The image is {mp:.0f} megapixels; the limit is {max_megapixels} megapixels.",
            )
        return UploadCheck(pages=1, megapixels=mp)
    try:
        with pymupdf.open(stream=data, filetype="pdf") as doc:
            if doc.needs_pass:
                return UploadCheck(
                    problem="This PDF is password-protected. Remove the password and upload it again."
                )
            pages = doc.page_count
    except Exception:
        return UploadCheck(problem="This file couldn't be read as a PDF. It may be damaged.")
    if pages == 0:
        return UploadCheck(problem="This PDF has no pages.")
    if pages > max_pages:
        return UploadCheck(
            pages=pages,
            too_large=True,
            problem=f"This PDF has {pages:,} pages; documents up to {max_pages:,} pages can be read.",
        )
    return UploadCheck(pages=pages)


def _rect(r: Any) -> BBox:
    return (round(float(r[0]), 2), round(float(r[1]), 2), round(float(r[2]), 2), round(float(r[3]), 2))


def _area(b: BBox) -> float:
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def _overlap_ratio(inner: BBox, outer: BBox) -> float:
    """Share of `inner`'s area that lies inside `outer`."""
    x0, y0 = max(inner[0], outer[0]), max(inner[1], outer[1])
    x1, y1 = min(inner[2], outer[2]), min(inner[3], outer[3])
    a = _area(inner)
    return _area((x0, y0, x1, y1)) / a if a else 0.0


_LIGATURES = str.maketrans({"\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl"})


def _clean(text: str) -> str:
    """Collapse runs of spaces and undo typographic ligatures, so "beneﬁts" searches as "benefits"."""
    return re.sub(r"[ \t]+", " ", text.translate(_LIGATURES)).strip()


def _words_in(words: list[tuple[Any, ...]], bbox: BBox) -> str:
    """Text of the words whose centre falls inside `bbox`, in reading order."""
    inside = [
        w
        for w in words
        if bbox[0] <= (w[0] + w[2]) / 2 <= bbox[2] and bbox[1] <= (w[1] + w[3]) / 2 <= bbox[3]
    ]
    inside.sort(key=lambda w: (round(w[1] / 3), w[0]))
    return _clean(" ".join(str(w[4]) for w in inside))


def _blocks(page: pymupdf.Page, textpage: Any = None) -> list[dict[str, Any]]:
    """Text blocks with their lines' spans (sizes and fonts are needed to spot headings)."""
    kwargs: dict[str, Any] = {"flags": pymupdf.TEXTFLAGS_TEXT}
    if textpage is not None:
        kwargs["textpage"] = textpage
    raw = page.get_text("dict", **kwargs)
    return [b for b in raw["blocks"] if b.get("type") == 0]


# Text a reader can't see: near-white ink, or type too small to read. Classic hiding places for
# instructions aimed at an AI rather than a person (see services/shield.py).
INVISIBLE_MIN_RGB = 0xF0
INVISIBLE_MAX_SIZE = 2.5


def _span_hidden(span: dict[str, Any]) -> bool:
    c = int(span.get("color", 0))
    r, g, b = (c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF
    return min(r, g, b) >= INVISIBLE_MIN_RGB or float(span.get("size", 10)) < INVISIBLE_MAX_SIZE


def _line_hidden(line: dict[str, Any]) -> bool:
    spans = [s for s in line["spans"] if s["text"].strip()]
    return bool(spans) and all(_span_hidden(s) for s in spans)


def _line_style(line: dict[str, Any]) -> tuple[float, bool]:
    spans = [s for s in line["spans"] if s["text"].strip()]
    if not spans:
        return 0.0, False
    return max(s["size"] for s in spans), all(
        ("bold" in s["font"].lower()) or (s["flags"] & 16) for s in spans
    )


def _segments(block: dict[str, Any]) -> list[dict[str, Any]]:
    """Split a block wherever the type style changes, so a small caption line and the large title
    under it (which some producers emit as one block) become separate elements."""
    out: list[list[dict[str, Any]]] = []
    current: list[dict[str, Any]] = []
    style: tuple[float, bool] | None = None
    hidden: bool | None = None
    for line in block["lines"]:
        ls = _line_style(line)
        if ls[0] == 0.0:
            continue
        lh = _line_hidden(line)
        if style is not None and (
            max(ls[0], style[0]) / max(min(ls[0], style[0]), 0.1) > 1.15 or ls[1] != style[1] or lh != hidden
        ):
            out.append(current)
            current = []
        current.append(line)
        style = ls
        hidden = lh
    if current:
        out.append(current)
    segs: list[dict[str, Any]] = []
    for lines in out:
        x0 = min(ln["bbox"][0] for ln in lines)
        y0 = min(ln["bbox"][1] for ln in lines)
        x1 = max(ln["bbox"][2] for ln in lines)
        y1 = max(ln["bbox"][3] for ln in lines)
        segs.append(
            {"lines": lines, "bbox": (x0, y0, x1, y1), "hidden": all(_line_hidden(ln) for ln in lines)}
        )
    return segs


def _block_text(block: dict[str, Any]) -> str:
    lines = ["".join(span["text"] for span in line["spans"]) for line in block["lines"]]
    return _clean("\n".join(lines).replace("\n", " "))


def _block_style(block: dict[str, Any]) -> tuple[float, bool]:
    spans = [s for line in block["lines"] for s in line["spans"] if s["text"].strip()]
    if not spans:
        return 0.0, False
    size = max(s["size"] for s in spans)
    bold = all(("bold" in s["font"].lower()) or (s["flags"] & 16) for s in spans)
    return size, bold


def _body_size(doc: pymupdf.Document) -> float:
    sizes: list[float] = []
    for i in range(doc.page_count):
        for block in _blocks(doc[i]):
            for line in block["lines"]:
                for span in line["spans"]:
                    if span["text"].strip():
                        sizes.extend([span["size"]] * len(span["text"]))
        if len(sizes) > 20000:
            break
    return statistics.median(sizes) if sizes else 10.0


def _is_heading(text: str, size: float, bold: bool, body: float) -> bool:
    # A sentence ("Finance costs were ₹12.40 crore.") is prose however large its type, even on a
    # one-line page where the body-size estimate is skewed by a small caption.
    sentence = text.endswith((".", ",", ";")) and (len(text) > 60 or len(text.split()) >= 4)
    if not text or len(text) > 140 or sentence:
        return False
    return size >= body * 1.25 or (bold and len(text) <= 90 and size >= body * 0.95)


def _tables(page: pymupdf.Page) -> list[ParsedElement]:
    found: list[ParsedElement] = []
    try:
        tables = page.find_tables()
    except Exception:  # table detection is best-effort; the text is still extracted
        return found
    # PyMuPDF's own cell text can drop spaces and split decimals ("500 00\n."), so each cell is
    # rebuilt from the page's words that fall inside it.
    words = page.get_text("words")
    for t in tables.tables:
        rows: list[list[str]] = []
        row_boxes: list[list[BBox | None]] = []
        for row in t.rows:
            boxes = [_rect(c) if c is not None else None for c in row.cells]
            cells_text = [_words_in(words, b) if b else "" for b in boxes]
            if any(cells_text):
                rows.append(cells_text)
                row_boxes.append(boxes)
        if len(rows) < 2 or max(len(r) for r in rows) < 2:
            continue
        cells = row_boxes
        text = "\n".join(" | ".join(r) for r in rows)
        found.append(
            ParsedElement(page.number + 1, "table", text, _rect(t.bbox), data={"rows": rows, "cells": cells})
        )
    return found


def _figures(page: pymupdf.Page) -> list[ParsedElement]:
    out: list[ParsedElement] = []
    seen: set[BBox] = set()
    for info in page.get_image_info():
        bbox = _rect(info["bbox"])
        if bbox in seen or min(bbox[2] - bbox[0], bbox[3] - bbox[1]) < MIN_FIGURE_SIDE:
            continue
        seen.add(bbox)
        # The caption comes from the vision model in a later step; until then it is honestly "pending".
        out.append(ParsedElement(page.number + 1, "figure", "", bbox, data={"caption_status": "pending"}))
    return out


def _reading_order(elements: list[ParsedElement]) -> list[ParsedElement]:
    """Top-to-bottom, then left-to-right, with a small tolerance so one line's fragments stay together."""
    return sorted(elements, key=lambda e: (e.page_no, round(e.bbox[1] / 6), e.bbox[0]))


def parse_document(
    path: Path,
    mime_type: str = "application/pdf",
    *,
    on_page: Callable[[int, int], None] | None = None,
    use_ocr: bool | None = None,
) -> ParsedDocument:
    """Parse a document into pages and located elements. `on_page(done, total)` reports progress."""
    use_ocr = ocr_available() if use_ocr is None else use_ocr
    result = ParsedDocument()
    with open_as_pdf(path, mime_type) as doc:
        body = _body_size(doc)
        pages: list[pymupdf.Page] = [doc[i] for i in range(doc.page_count)]
        total = doc.page_count
        scanned_without_ocr: list[int] = []
        for page in pages:
            page_no = page.number + 1
            rect = page.rect
            blocks = _blocks(page)
            has_text = any(_block_text(b) for b in blocks)
            figures = _figures(page)
            scanned = not has_text and any(
                _area(f.bbox) >= SCAN_COVERAGE * _area(_rect(rect)) for f in figures
            )
            parsed_page = ParsedPage(page_no, round(rect.width, 2), round(rect.height, 2), has_text)
            source = "text_layer"
            if scanned:
                if use_ocr:
                    blocks = _blocks(page, page.get_textpage_ocr(full=True, dpi=300))
                    parsed_page.ocr_applied = True
                    source = "ocr"
                    figures = []  # the "figure" was the scan itself
                else:
                    scanned_without_ocr.append(page_no)
            result.pages.append(parsed_page)

            tables = _tables(page) if not scanned else []
            page_elements: list[ParsedElement] = [*tables, *figures]
            for block in (seg for b in blocks for seg in _segments(b)):
                text = _block_text(block)
                if not text:
                    continue
                bbox = _rect(block["bbox"])
                if any(_overlap_ratio(bbox, t.bbox) > 0.6 for t in tables):
                    continue  # already captured, cell by cell, in the table
                size, bold = _block_style(block)
                kind = "heading" if _is_heading(text, size, bold, body) else "text"
                data = {"hidden": True} if block.get("hidden") else None
                page_elements.append(ParsedElement(page_no, kind, text, bbox, data=data, source=source))
            result.elements.extend(_reading_order(page_elements))
            if on_page:
                on_page(page_no, total)

        if scanned_without_ocr:
            listed = ", ".join(str(p) for p in scanned_without_ocr)
            result.warnings.append(
                f"Scanned page(s) {listed} have no text layer and OCR (Tesseract) is not installed, "
                "so their text could not be read."
            )
    return result


# ------------------------------------------------------------------ chunking and classification

MAX_CHUNK_CHARS = 1200


@dataclass
class ChunkDraft:
    text: str
    page_start: int
    page_end: int
    element_indexes: list[int]


def chunk_elements(elements: list[ParsedElement]) -> list[ChunkDraft]:
    """Layout-aware chunks: a heading starts a new chunk, tables stand alone, nothing exceeds the cap.

    Text the Injection Shield would flag (and hidden text) also stands alone, so quarantining it
    never takes ordinary content from the same section out of reach.
    """
    from app.services.shield import REVIEW, assess  # local: shield imports the DB models

    chunks: list[ChunkDraft] = []
    current: ChunkDraft | None = None

    def flush() -> None:
        nonlocal current
        if current and current.text.strip():
            chunks.append(current)
        current = None

    for i, el in enumerate(elements):
        if el.kind == "figure" and not el.text:
            continue
        if el.kind == "table" or (el.data or {}).get("hidden") or assess(el.text).score >= REVIEW:
            flush()
            chunks.append(ChunkDraft(el.text, el.page_no, el.page_no, [i]))
            continue
        if el.kind == "heading" or current is None or len(current.text) + len(el.text) > MAX_CHUNK_CHARS:
            flush()
            current = ChunkDraft(el.text, el.page_no, el.page_no, [i])
            continue
        current.text += "\n" + el.text
        current.page_end = el.page_no
        current.element_indexes.append(i)
    flush()
    return chunks


_TYPE_KEYWORDS: dict[str, tuple[str, ...]] = {
    "annual report": ("annual report", "statement of profit and loss", "balance sheet", "directors' report"),
    "contract": ("agreement", "hereinafter", "governing law", "termination", "indemn", "liability"),
    "invoice": ("invoice", "tax invoice", "amount due", "gstin", "bill to"),
    "vendor quote": ("quotation", "quote no", "valid until", "unit price", "lead time"),
    "question paper": ("maximum marks", "answer all questions", "time allowed", "marks]"),
    "financial statement": ("profit and loss", "cash flow", "revenue from operations"),
}


def guess_doc_type(elements: list[ParsedElement]) -> str | None:
    """Keyword scoring over the first pages. Returns None rather than guessing on weak evidence."""
    sample = " ".join(e.text.lower() for e in elements if e.page_no <= 4)[:20000]
    scores = {kind: sum(sample.count(k) for k in words) for kind, words in _TYPE_KEYWORDS.items()}
    best = max(scores, key=lambda k: scores[k])
    return best if scores[best] >= 2 else None

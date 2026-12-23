"""Word (.docx) support: read the document's XML and render it to a PDF the rest of the pipeline reads.

A .docx is a zip of XML parts. We read `word/document.xml` (and the style names from `word/styles.xml`)
with the standard library: headings, paragraphs, lists, bold and tables survive; images and exact Word
pagination don't. The rendered PDF is what every page, box and citation refers to, so it is rendered once,
deterministically, and cached next to the original.

Defensive by design: zip size and member limits guard against zip bombs, and XML with a DOCTYPE is
refused (no entity expansion).
"""

from __future__ import annotations

import html
import io
import zipfile
from dataclasses import dataclass
from xml.etree import ElementTree as ET

import pymupdf

DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
MAX_MEMBERS = 2000
MAX_UNCOMPRESSED = 200 * 1024 * 1024
MAX_PART = 50 * 1024 * 1024

CSS = """
* { font-family: sans-serif; font-size: 10.5pt; line-height: 1.45; color: #1a1714; }
h1 { font-family: serif; font-size: 20pt; font-weight: normal; margin: 0 0 6pt 0; }
h2 { font-family: serif; font-size: 15pt; font-weight: normal; margin: 12pt 0 4pt 0; }
h3 { font-size: 11pt; font-weight: bold; margin: 10pt 0 2pt 0; }
p { margin: 0 0 6pt 0; }
table { border-collapse: collapse; width: 100%; margin: 6pt 0; }
td { border: 0.6pt solid #1a1714; padding: 3pt 5pt; font-size: 9.5pt; }
"""
A4 = pymupdf.paper_rect("a4")
MARGIN = 56


class WordError(ValueError):
    """The file can't be read as a Word document; the message is safe to show."""


def is_docx(data: bytes) -> bool:
    if not data.startswith(b"PK\x03\x04"):
        return False
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            names = set(z.namelist())
    except zipfile.BadZipFile:
        return False
    return "word/document.xml" in names and "[Content_Types].xml" in names


def _part(z: zipfile.ZipFile, name: str) -> ET.Element | None:
    try:
        info = z.getinfo(name)
    except KeyError:
        return None
    if info.file_size > MAX_PART:
        raise WordError("This Word document is too large to read.")
    raw = z.read(name)
    upper = raw.upper()
    if b"<!DOCTYPE" in upper or b"<!ENTITY" in upper:
        raise WordError("This Word document declares a DTD or entities, which isn't accepted.")
    try:
        # Safe without defusedxml: entity expansion needs a DTD (refused above), and ElementTree
        # never resolves external entities.
        return ET.fromstring(raw)  # noqa: S314
    except ET.ParseError as exc:
        raise WordError("This Word document is damaged and couldn't be read.") from exc


def _open(data: bytes) -> zipfile.ZipFile:
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise WordError("This Word document is damaged and couldn't be read.") from exc
    infos = z.infolist()
    if len(infos) > MAX_MEMBERS or sum(i.file_size for i in infos) > MAX_UNCOMPRESSED:
        raise WordError("This Word document expands to more data than can be read safely.")
    if any(i.flag_bits & 0x1 for i in infos):
        raise WordError("This Word document is encrypted. Remove the password and upload it again.")
    return z


def _style_names(z: zipfile.ZipFile) -> dict[str, str]:
    root = _part(z, "word/styles.xml")
    if root is None:
        return {}
    names: dict[str, str] = {}
    for s in root.iter(f"{_W}style"):
        sid, name = s.get(f"{_W}styleId"), s.find(f"{_W}name")
        if sid and name is not None:
            names[sid] = (name.get(f"{_W}val") or sid).lower()
    return names


def _on(el: ET.Element | None) -> bool:
    """A toggle property (<w:b/>, <w:b w:val="0"/>) is on unless its value says off."""
    return el is not None and el.get(f"{_W}val", "true").lower() not in {"0", "false", "off"}


_MC_FALLBACK = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"


def _runs_html(p: ET.Element) -> str:
    """A paragraph's text as HTML. Text boxes inside it are read once (Word stores each twice: a modern
    copy and an mc:Fallback copy for old readers) and their paragraphs are kept on separate lines."""
    out: list[str] = []

    def run(r: ET.Element) -> None:
        bold = _on(r.find(f"{_W}rPr/{_W}b"))
        text = ""
        for child in r:
            if child.tag == f"{_W}t":
                text += child.text or ""
            elif child.tag == f"{_W}tab":
                text += " "
            elif child.tag in {f"{_W}br", f"{_W}cr"}:
                text += "\n"
            else:
                walk(child)  # a drawing or text box inside the run
        if text:
            t = html.escape(text).replace("\n", "<br/>")
            out.append(f"<b>{t}</b>" if bold else t)

    def walk(el: ET.Element) -> None:
        for child in el:
            if child.tag == _MC_FALLBACK:
                continue
            if child.tag == f"{_W}r":
                run(child)
            elif child.tag == f"{_W}p":
                out.append("<br/>")  # a paragraph nested in a text box starts a new line
                walk(child)
            else:
                walk(child)

    walk(p)
    return "".join(out).removeprefix("<br/>")


def _paragraph(p: ET.Element, styles: dict[str, str]) -> str:
    body = _runs_html(p)
    if not body.strip():
        return ""
    ppr = p.find(f"{_W}pPr")
    style_el = ppr.find(f"{_W}pStyle") if ppr is not None else None
    style = styles.get(style_el.get(f"{_W}val", ""), "") if style_el is not None else ""
    if style == "title" or style == "heading 1":
        return f"<h1>{body}</h1>"
    if style == "heading 2":
        return f"<h2>{body}</h2>"
    if style.startswith("heading"):
        return f"<h3>{body}</h3>"
    listed = style.startswith("list") or (ppr is not None and ppr.find(f"{_W}numPr") is not None)
    return f"<p>• {body}</p>" if listed else f"<p>{body}</p>"


def _table(tbl: ET.Element) -> str:
    rows = []
    for tr in tbl.findall(f"{_W}tr"):
        cells = []
        for tc in tr.findall(f"{_W}tc"):
            text = " ".join(t for p in tc.iter(f"{_W}p") if (t := _runs_html(p).strip()))
            cells.append(f"<td>{text}</td>")
        if cells:
            rows.append(f"<tr>{''.join(cells)}</tr>")
    return f"<table>{''.join(rows)}</table>" if rows else ""


def _blocks(parent: ET.Element, styles: dict[str, str]) -> list[str]:
    out: list[str] = []
    for child in parent:
        if child.tag == f"{_W}p":
            out.append(_paragraph(child, styles))
        elif child.tag == f"{_W}tbl":
            out.append(_table(child))
        elif child.tag == f"{_W}sdt":  # content controls wrap ordinary paragraphs and tables
            content = child.find(f"{_W}sdtContent")
            if content is not None:
                out.extend(_blocks(content, styles))
    return [b for b in out if b]


def to_html(data: bytes) -> str:
    with _open(data) as z:
        root = _part(z, "word/document.xml")
        if root is None:
            raise WordError("This file has no Word document inside it.")
        body = root.find(f"{_W}body")
        blocks = _blocks(body, _style_names(z)) if body is not None else []
    if not blocks:
        raise WordError("This Word document has no text.")
    return "\n".join(blocks)


@dataclass
class Rendered:
    pdf: bytes
    pages: int
    truncated: bool  # stopped at the page limit


def render(data: bytes, max_pages: int) -> Rendered:
    """The document as an A4 PDF. Stops after `max_pages` + 1 pages so a huge file can't run away."""
    story = pymupdf.Story(html=to_html(data), user_css=CSS)
    buf = io.BytesIO()
    writer = pymupdf.DocumentWriter(buf)
    where = A4 + (MARGIN, MARGIN, -MARGIN, -MARGIN)  # noqa: RUF005  (Rect + tuple insets the page)
    pages, more = 0, True
    while more and pages <= max_pages:
        device = writer.begin_page(A4)
        more, _ = story.place(where)
        story.draw(device)
        writer.end_page()
        pages += 1
    writer.close()
    return Rendered(buf.getvalue(), pages, truncated=bool(more))

"""Word (.docx) uploads: rendered once to PDF, then parsed, located and searched like any other document."""

from __future__ import annotations

import io
import uuid
import zipfile

import httpx
import pymupdf
import pytest
from sqlalchemy import select

from app.db.models import Document, Fact
from app.db.session import get_session_factory
from app.services import ingestion, storage, word
from tests.conftest import Register, bearer

W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/'
    'content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'
)
STYLES = (
    f'<w:styles {W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>'
    f'<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style></w:styles>'
)


def _p(text: str, style: str | None = None, bold: bool = False, listed: bool = False) -> str:
    ppr = ""
    if style or listed:
        ppr = "<w:pPr>" + (f'<w:pStyle w:val="{style}"/>' if style else "")
        ppr += '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' if listed else ""
        ppr += "</w:pPr>"
    rpr = "<w:rPr><w:b/></w:rPr>" if bold else ""
    return f'<w:p>{ppr}<w:r>{rpr}<w:t xml:space="preserve">{text}</w:t></w:r></w:p>'


def _table(rows: list[list[str]]) -> str:
    body = "".join("<w:tr>" + "".join(f"<w:tc>{_p(c)}</w:tc>" for c in r) + "</w:tr>" for r in rows)
    return f"<w:tbl>{body}</w:tbl>"


def make_docx(body: str, extra: dict[str, str] | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("word/styles.xml", STYLES)
        z.writestr("word/document.xml", f"<w:document {W}><w:body>{body}</w:body></w:document>")
        for name, data in (extra or {}).items():
            z.writestr(name, data)
    return buf.getvalue()


BOARD_NOTE = make_docx(
    _p("Board note FY 2024–25", style="Title")
    + _p(f"Prepared {uuid.uuid4().hex[:6]} for the audit committee.")
    + _p("Results", style="Heading1")
    + _p("Revenue from operations was ₹612.40 crore for the year.")
    + _p("Margins held despite input costs.", bold=True)
    + _p("Hosur plant ran a full shift.", listed=True)
    + _table([["Particulars", "FY 2024–25", "FY 2023–24"], ["Finance costs", "9.72", "11.05"]])
)


def test_word_xml_becomes_structured_html() -> None:
    out = word.to_html(BOARD_NOTE)
    assert "<h1>Board note FY 2024–25</h1>" in out and "<h1>Results</h1>" in out
    assert "<b>Margins held despite input costs.</b>" in out
    assert "<p>• Hosur plant ran a full shift.</p>" in out
    assert "<td>Finance costs</td><td>9.72</td>" in out
    rendered = word.render(BOARD_NOTE, max_pages=10)
    assert rendered.pages == 1 and not rendered.truncated and rendered.pdf.startswith(b"%PDF-")


def test_hostile_or_empty_word_files_are_refused() -> None:
    with pytest.raises(word.WordError, match="DTD"):
        word.to_html(_docx_with_document('<!DOCTYPE w [<!ENTITY a "aaaa">]><w:document ' + W + "/>"))
    with pytest.raises(word.WordError, match="no text"):
        word.to_html(make_docx(_p("   ")))
    bomb = make_docx(_p("x"), extra={f"word/media/{i}.xml": "" for i in range(word.MAX_MEMBERS)})
    with pytest.raises(word.WordError, match="expands"):
        word.to_html(bomb)
    long = make_docx(_p("Line of text. " * 40) * 400)
    assert word.render(long, max_pages=3).truncated


def _docx_with_document(xml: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("word/document.xml", xml)
    return buf.getvalue()


async def _ws(client: httpx.AsyncClient, token: str) -> str:
    return str((await client.get("/api/v1/workspaces", headers=bearer(token))).json()["items"][0]["id"])


async def test_a_word_upload_is_parsed_located_and_cleaned_up(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    res = await client.post(
        f"/api/v1/workspaces/{ws}/documents",
        files={"file": ("board_note.docx", BOARD_NOTE, "application/octet-stream")},
        headers=bearer(token),
    )
    assert res.status_code == 201, res.text
    assert res.json()["mime_type"] == word.DOCX_MIME
    doc_id = res.json()["id"]
    async with get_session_factory()() as db:
        claimed = await ingestion.claim_next(db)
        assert claimed is not None
        doc = await ingestion.ingest_document(db, claimed)
        assert doc.status == "ready" and doc.pages == 1
        key = doc.storage_key
        assert key is not None

    elements = (
        await client.get(f"/api/v1/documents/{doc_id}/pages/1/elements", headers=bearer(token))
    ).json()["items"]
    kinds = {e["kind"] for e in elements}
    assert {"heading", "text", "table"} <= kinds
    assert all(len(e["bbox"]) == 4 for e in elements)

    async with get_session_factory()() as db:
        rows = (await db.scalars(select(Fact).where(Fact.document_id == uuid.UUID(doc_id)))).all()
        got = {(f.metric_key, f.period, f.value) for f in rows}
    assert ("revenue", "FY2024-25", "612.40") in got
    assert ("finance_costs", "FY2023-24", "11.05") in got

    image = await client.get(f"/api/v1/documents/{doc_id}/pages/1/image", headers=bearer(token))
    assert image.status_code == 200 and image.headers["content-type"] == "image/png"
    assert storage.rendered_path(key).exists()

    assert (await client.delete(f"/api/v1/documents/{doc_id}", headers=bearer(token))).status_code == 204
    assert not storage.path_for(key).exists() and not storage.rendered_path(key).exists()
    async with get_session_factory()() as db:
        assert await db.get(Document, uuid.UUID(doc_id)) is None


async def test_legacy_doc_files_get_a_clear_message(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    ole = bytes.fromhex("d0cf11e0a1b11ae1") + b"\x00" * 512
    res = await client.post(
        f"/api/v1/workspaces/{ws}/documents",
        files={"file": ("old.doc", ole, "application/msword")},
        headers=bearer(token),
    )
    assert res.status_code == 415 and ".docx" in res.json()["error"]["message"]


def test_rendering_is_deterministic() -> None:
    a = pymupdf.open(stream=word.render(BOARD_NOTE, 10).pdf, filetype="pdf")
    b = pymupdf.open(stream=word.render(BOARD_NOTE, 10).pdf, filetype="pdf")
    assert a[0].get_text("words") == b[0].get_text("words")  # same words in the same places

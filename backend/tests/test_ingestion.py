"""Phase 2: parsing accuracy on the demo set, and the upload → queue → ingest → inspect flow."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

import httpx
import pymupdf
import pytest

from app.core.config import get_settings
from app.db.models import Document, Workspace
from app.db.session import get_session_factory
from app.services import ingestion, storage
from app.services.parsing import chunk_elements, guess_doc_type, parse_document
from tests.conftest import Register, bearer

DEMO = Path(get_settings().demo_data_dir)
REPORT = DEMO / "aranya_annual_report_fy2024-25.pdf"
SCANNED = DEMO / "kestrel_invoice_scanned.pdf"
MSA_V3 = DEMO / "kestrel_msa_v3.pdf"


# ------------------------------------------------------------------ parser


def test_parser_locates_the_contradiction_with_page_and_bbox() -> None:
    parsed = parse_document(REPORT, use_ocr=False)
    assert len(parsed.pages) == 6
    claim = [e for e in parsed.elements if "550 crore" in e.text]
    assert len(claim) == 1 and claim[0].page_no == 2
    x0, y0, x1, y1 = claim[0].bbox
    page = parsed.pages[1]
    assert 0 <= x0 < x1 <= page.width and 0 <= y0 < y1 <= page.height

    pnl = [e for e in parsed.elements if e.kind == "table" and e.page_no == 5]
    assert len(pnl) == 1
    rows = pnl[0].data["rows"]  # type: ignore[index]
    revenue = next(r for r in rows if r[0] == "Revenue from operations")
    assert revenue[2:] == ["500.00", "471.20"]


def test_parser_reads_headings_and_tables_across_the_report() -> None:
    parsed = parse_document(REPORT, use_ocr=False)
    headings = {e.text for e in parsed.elements if e.kind == "heading"}
    assert "Statement of Profit and Loss" in headings
    assert "From the Managing Director" in headings
    assert sum(1 for e in parsed.elements if e.kind == "table") >= 5
    # Table cells are not duplicated as loose text blocks.
    loose = [e for e in parsed.elements if e.kind == "text" and e.page_no == 5 and "Finance costs" in e.text]
    assert loose == []
    assert guess_doc_type(parsed.elements) == "annual report"


def test_scanned_page_is_flagged_not_invented() -> None:
    parsed = parse_document(SCANNED, use_ocr=False)
    assert parsed.pages[0].has_text_layer is False
    assert [e.kind for e in parsed.elements] == ["figure"]
    assert parsed.warnings and "OCR" in parsed.warnings[0]
    assert guess_doc_type(parsed.elements) is None


def test_chunks_keep_their_source_elements() -> None:
    parsed = parse_document(MSA_V3, use_ocr=False)
    chunks = chunk_elements(parsed.elements)
    assert chunks
    for ch in chunks:
        assert ch.element_indexes
        assert all(
            parsed.elements[i].page_no in range(ch.page_start, ch.page_end + 1) for i in ch.element_indexes
        )
        assert len(ch.text) <= 1200 or len(ch.element_indexes) == 1
    tables = [ch for ch in chunks if parsed.elements[ch.element_indexes[0]].kind == "table"]
    assert all(len(t.element_indexes) == 1 for t in tables)
    clause = next(ch for ch in chunks if "thirty (30) days of receipt" in ch.text)
    assert clause.page_start == 1


# ------------------------------------------------------------------ API flow


async def _ws(client: httpx.AsyncClient, token: str) -> str:
    res = await client.get("/api/v1/workspaces", headers=bearer(token))
    return str(res.json()["items"][0]["id"])


async def _upload(
    client: httpx.AsyncClient, token: str, ws: str, path: Path, name: str | None = None
) -> httpx.Response:
    files = {"file": (name or path.name, path.read_bytes(), "application/pdf")}
    return await client.post(f"/api/v1/workspaces/{ws}/documents", files=files, headers=bearer(token))


async def _ingest(doc_id: str) -> Document:
    async with get_session_factory()() as db:
        claimed = await ingestion.claim_next(db)
        assert claimed == uuid.UUID(doc_id)
        return await ingestion.ingest_document(db, claimed)


async def test_upload_ingest_and_inspect(client: httpx.AsyncClient, register: Register) -> None:
    user = await register()
    token = user["access_token"]
    ws = await _ws(client, token)

    res = await _upload(client, token, ws, REPORT)
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["status"] == "queued" and body["mime_type"] == "application/pdf"

    doc = await _ingest(body["id"])
    assert doc.status == "ready" and doc.pages == 6 and doc.progress == 100

    detail = (await client.get(f"/api/v1/documents/{body['id']}", headers=bearer(token))).json()
    assert detail["doc_type_guess"] == "annual report"
    assert len(detail["page_list"]) == 6
    assert detail["counts"]["table"] >= 5 and detail["counts"]["chunks"] > 0

    els = (await client.get(f"/api/v1/documents/{body['id']}/pages/2/elements", headers=bearer(token))).json()
    claim = next(e for e in els["items"] if "550 crore" in e["text"])
    assert len(claim["bbox"]) == 4 and claim["bbox"][2] <= els["width"]

    img = await client.get(f"/api/v1/documents/{body['id']}/pages/5/image?dpi=72", headers=bearer(token))
    assert img.status_code == 200 and img.headers["content-type"] == "image/png"
    assert img.content.startswith(b"\x89PNG")

    missing = await client.get(f"/api/v1/documents/{body['id']}/pages/9/elements", headers=bearer(token))
    assert missing.status_code == 404


async def test_duplicates_wrong_types_and_oversize_are_refused(
    client: httpx.AsyncClient, register: Register, monkeypatch: pytest.MonkeyPatch
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    assert (await _upload(client, token, ws, MSA_V3)).status_code == 201

    dup = await _upload(client, token, ws, MSA_V3, name="renamed.pdf")
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "duplicate_document"

    fake = {"file": ("notes.pdf", b"just text pretending to be a pdf", "application/pdf")}
    bad = await client.post(f"/api/v1/workspaces/{ws}/documents", files=fake, headers=bearer(token))
    assert bad.status_code == 415

    monkeypatch.setattr(get_settings(), "max_upload_mb", 1)
    big = {"file": ("big.pdf", b"%PDF-" + b"0" * (1024 * 1024 + 10), "application/pdf")}
    too_big = await client.post(f"/api/v1/workspaces/{ws}/documents", files=big, headers=bearer(token))
    assert too_big.status_code == 413


async def test_a_png_is_ingested_as_a_one_page_document(
    client: httpx.AsyncClient, register: Register
) -> None:
    import pymupdf

    with pymupdf.open(SCANNED) as pdf:
        png = pdf[0].get_pixmap(dpi=40).tobytes("png")
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    res = await client.post(
        f"/api/v1/workspaces/{ws}/documents",
        files={"file": ("scan.png", png, "image/png")},
        headers=bearer(token),
    )
    assert res.status_code == 201 and res.json()["mime_type"] == "image/png"
    doc = await _ingest(res.json()["id"])
    assert doc.status == "ready" and doc.pages == 1


async def test_unreadable_file_is_retried_then_failed_with_a_safe_message(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    # A file unreadable at upload is refused there (test_hardening); this one is damaged on disk
    # after it was accepted, so parsing fails in the worker. It's a one-off PDF: storage is
    # content-addressed and shared, so damaging a demo file would leak into later tests.
    one_off = pymupdf.open()
    one_off.new_page().insert_text((72, 72), f"retry test {uuid.uuid4()}")
    files = {"file": ("one_off.pdf", one_off.tobytes(), "application/pdf")}
    doc_id = (
        await client.post(f"/api/v1/workspaces/{ws}/documents", files=files, headers=bearer(token))
    ).json()["id"]
    async with get_session_factory()() as db:
        doc = await db.get(Document, uuid.UUID(doc_id))
        assert doc is not None
        storage.path_for(doc.storage_key).write_bytes(b"%PDF-1.7\n this is not really a pdf")

    statuses = []
    for _ in range(ingestion.MAX_ATTEMPTS):
        statuses.append((await _ingest(doc_id)).status)
    assert statuses == ["queued"] * (ingestion.MAX_ATTEMPTS - 1) + ["failed"]

    detail = (await client.get(f"/api/v1/documents/{doc_id}", headers=bearer(token))).json()
    assert detail["error"] == ingestion.SAFE_FAILURE  # no stack trace or file path leaks out

    retried = await client.post(f"/api/v1/documents/{doc_id}/retry", headers=bearer(token))
    assert retried.json()["status"] == "queued"


async def test_interrupted_work_is_requeued_on_restart(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    doc_id = (await _upload(client, token, ws, MSA_V3)).json()["id"]
    async with get_session_factory()() as db:
        assert await ingestion.claim_next(db) == uuid.UUID(doc_id)
        assert await ingestion.claim_next(db) is None  # nothing else queued; no double-claim
        assert await ingestion.requeue_interrupted(db) == 1
        assert await ingestion.claim_next(db) == uuid.UUID(doc_id)


async def test_demo_set_loads_every_file_once_and_is_not_exposed_by_the_api(
    client: httpx.AsyncClient, register: Register
) -> None:
    """The fictional demo set is for tests and evals only; users work with what they upload."""
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    gone = await client.post(f"/api/v1/workspaces/{ws}/demo", headers=bearer(token))
    assert gone.status_code in {404, 405}
    async with get_session_factory()() as db:
        workspace = await db.get(Workspace, uuid.UUID(ws))
        assert workspace is not None
        names = sorted(d.filename for d in await ingestion.load_demo(db, workspace))
        assert await ingestion.load_demo(db, workspace) == []  # nothing queued twice
    assert names == sorted(p.name for p in ingestion.demo_files())
    # Every module has its source document in the set (the count grows as phases add demo files).
    assert {
        "aranya_annual_report_fy2024-25.pdf",
        "kestrel_msa_v3.pdf",
        "kestrel_msa_v4.pdf",
        "nilgiri_supplier_profile.pdf",
        "corporate_accounting_paper_ii.pdf",
    } <= set(names)


async def test_documents_are_isolated_between_users(client: httpx.AsyncClient, register: Register) -> None:
    alice = (await register(email="alice@example.com", name="Alice"))["access_token"]
    bob = (await register(email="bob@example.com", name="Bob"))["access_token"]
    alice_ws = await _ws(client, alice)
    doc_id = (await _upload(client, alice, alice_ws, MSA_V3)).json()["id"]
    await _ingest(doc_id)

    probes: list[tuple[str, str]] = [
        ("GET", f"/api/v1/documents/{doc_id}"),
        ("GET", f"/api/v1/documents/{doc_id}/pages/1/elements"),
        ("GET", f"/api/v1/documents/{doc_id}/pages/1/image"),
        ("POST", f"/api/v1/documents/{doc_id}/retry"),
        ("DELETE", f"/api/v1/documents/{doc_id}"),
    ]
    for method, url in probes:
        res = await client.request(method, url, headers=bearer(bob))
        assert res.status_code == 404, (method, url)
    upload_into_alice: dict[str, Any] = {"file": ("x.pdf", REPORT.read_bytes(), "application/pdf")}
    res = await client.post(
        f"/api/v1/workspaces/{alice_ws}/documents", files=upload_into_alice, headers=bearer(bob)
    )
    assert res.status_code == 404

    gone = await client.delete(f"/api/v1/documents/{doc_id}", headers=bearer(alice))
    assert gone.status_code == 204
    assert (await client.get(f"/api/v1/documents/{doc_id}", headers=bearer(alice))).status_code == 404

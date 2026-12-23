"""Ingestion: accept an upload, queue it, and turn it into pages, located elements and chunks.

State lives in the database (`documents.status`), so the worker is restart-safe: anything left
`processing` by a crash is put back in the queue on startup and parsed again from scratch.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import ConflictError, NotFoundError, PayloadTooLargeError, UnsupportedMediaError
from app.db.base import utcnow
from app.db.models import Chunk, Document, DocumentElement, DocumentPage, Fact, User, Workspace
from app.services import embeddings, facts, parsing, shield, storage
from app.services.parsing import chunk_elements, guess_doc_type, parse_document

logger = logging.getLogger("documind.ingest")

MAX_ATTEMPTS = 3
SAFE_FAILURE = "This document could not be read. It may be damaged or password-protected."


def _clean_filename(name: str | None) -> str:
    base = Path(name or "document").name.strip() or "document"
    return base[:255]


async def create_document(
    db: AsyncSession, workspace: Workspace, filename: str | None, data: bytes
) -> Document:
    """Validate, store and queue an upload. Raises on wrong type, oversize, or a duplicate."""
    limit = get_settings().max_upload_mb * 1024 * 1024
    if len(data) > limit:
        raise PayloadTooLargeError(f"Files up to {get_settings().max_upload_mb} MB can be uploaded.")
    if not data:
        raise UnsupportedMediaError("The file is empty.")
    mime = storage.sniff_mime(data)
    if mime is None:
        if data.startswith(bytes.fromhex("d0cf11e0")):  # OLE: legacy .doc, or a protected Office file
            raise UnsupportedMediaError(
                "Older .doc files and password-protected Office files can't be read. Save it as .docx."
            )
        raise UnsupportedMediaError("Only PDF, Word (.docx), PNG and JPEG files can be read.")
    s = get_settings()
    check = await asyncio.to_thread(parsing.inspect_upload, data, mime, s.max_pages, s.max_image_megapixels)
    if check.problem:
        raise (PayloadTooLargeError if check.too_large else UnsupportedMediaError)(check.problem)
    sha = storage.sha256_of(data)
    existing = await db.scalar(
        select(Document).where(Document.workspace_id == workspace.id, Document.sha256 == sha)
    )
    if existing is not None:
        raise ConflictError(
            f"This file is already in the archive as “{existing.filename}”.",
            code="duplicate_document",
            details={"document_id": str(existing.id)},
        )
    key = storage.save(data, sha, mime)
    doc = Document(
        workspace_id=workspace.id,
        filename=_clean_filename(filename),
        sha256=sha,
        mime_type=mime,
        size_bytes=len(data),
        storage_key=key,
        status="queued",
        progress=0,
    )
    db.add(doc)
    await db.commit()
    return doc


async def get_owned_document(db: AsyncSession, user: User, document_id: uuid.UUID) -> Document:
    """A document, only if it sits in a workspace `user` owns (foreign ids look like missing ones)."""
    doc = await db.scalar(
        select(Document)
        .join(Workspace, Workspace.id == Document.workspace_id)
        .where(Document.id == document_id, Workspace.owner_id == user.id)
    )
    if doc is None:
        raise NotFoundError("Document not found.")
    return doc


async def delete_document(db: AsyncSession, doc: Document) -> None:
    key, sha = doc.storage_key, doc.sha256
    await db.delete(doc)
    await db.commit()
    still_used = await db.scalar(select(func.count(Document.id)).where(Document.sha256 == sha))
    if key and not still_used:
        try:
            storage.path_for(key).unlink(missing_ok=True)
            storage.rendered_path(key).unlink(missing_ok=True)  # a Word original's cached rendering
        except (OSError, ValueError):
            logger.warning("could not remove stored file", extra={"fields": {"key": key}})


async def requeue_interrupted(db: AsyncSession) -> int:
    """On startup: documents a crash left mid-parse go back to the queue."""
    result = await db.execute(
        update(Document).where(Document.status == "processing").values(status="queued", progress=0)
    )
    await db.commit()
    return int(result.rowcount or 0)  # type: ignore[attr-defined]


async def claim_next(db: AsyncSession) -> uuid.UUID | None:
    """Atomically move the oldest queued document to `processing` and return its id."""
    candidate = await db.scalar(
        select(Document.id)
        .where(Document.status == "queued")
        .order_by(Document.created_at, Document.id)
        .limit(1)
    )
    if candidate is None:
        return None
    claimed = await db.execute(
        update(Document)
        .where(Document.id == candidate, Document.status == "queued")
        .values(
            status="processing", progress=1, started_at=utcnow(), attempts=Document.attempts + 1, error=None
        )
    )
    await db.commit()
    return candidate if claimed.rowcount else None  # type: ignore[attr-defined]


async def ingest_document(db: AsyncSession, document_id: uuid.UUID) -> Document:
    """Parse a claimed document and store its pages, elements and chunks. Safe to re-run."""
    doc = await db.get(Document, document_id)
    if doc is None:
        raise NotFoundError("Document not found.")
    if doc.status != "processing":
        doc.status, doc.progress, doc.started_at = "processing", 1, utcnow()
        doc.attempts += 1
        await db.commit()
    assert doc.storage_key and doc.mime_type  # noqa: S101  (set at upload)
    path = storage.path_for(doc.storage_key)

    progress = {"done": 0, "total": 1}

    def on_page(done: int, total: int) -> None:
        progress["done"], progress["total"] = done, total

    # The reporter is stopped with an event, never cancelled: cancelling it mid-commit would leave the
    # shared session's connection in an invalid transaction.
    stop = asyncio.Event()

    async def report() -> None:
        last = -1
        while not stop.is_set():
            try:
                await asyncio.wait_for(stop.wait(), timeout=0.4)
                break
            except TimeoutError:
                pass
            pct = 1 + int(89 * progress["done"] / max(progress["total"], 1))
            if pct != last:
                await db.execute(update(Document).where(Document.id == document_id).values(progress=pct))
                await db.commit()
                last = pct

    reporter = asyncio.create_task(report())
    try:
        parsed = await asyncio.to_thread(parse_document, path, doc.mime_type, on_page=on_page)
    except Exception:
        logger.exception("parse failed", extra={"fields": {"document_id": str(document_id)}})
        stop.set()
        await asyncio.gather(reporter, return_exceptions=True)
        await db.rollback()
        doc = await db.get(Document, document_id)
        assert doc is not None  # noqa: S101
        doc.status = "failed" if doc.attempts >= MAX_ATTEMPTS else "queued"
        doc.error = SAFE_FAILURE
        doc.progress = 0
        doc.finished_at = utcnow()
        await db.commit()
        return doc
    stop.set()
    await asyncio.gather(reporter, return_exceptions=True)

    # Re-runs start clean.
    for model in (Fact, Chunk, DocumentElement, DocumentPage):
        await db.execute(delete(model).where(model.document_id == document_id))

    for p in parsed.pages:
        db.add(
            DocumentPage(
                document_id=document_id,
                page_no=p.page_no,
                width=p.width,
                height=p.height,
                has_text_layer=p.has_text_layer,
                ocr_applied=p.ocr_applied,
            )
        )
    element_ids: list[uuid.UUID] = []
    for seq, el in enumerate(parsed.elements):
        eid = uuid.uuid4()
        element_ids.append(eid)
        db.add(
            DocumentElement(
                id=eid,
                document_id=document_id,
                page_no=el.page_no,
                seq=seq,
                kind=el.kind,
                text=el.text,
                x0=el.bbox[0],
                y0=el.bbox[1],
                x1=el.bbox[2],
                y1=el.bbox[3],
                data=el.data,
                source=el.source,
            )
        )
    drafts = chunk_elements(parsed.elements)
    vectors: list[bytes | None] = [None] * len(drafts)
    if drafts and embeddings.enabled():
        try:
            embedded = await asyncio.to_thread(embeddings.embed_passages, [d.text for d in drafts])
            vectors = [embeddings.to_bytes(v) for v in embedded]
        except Exception:
            # Keyword search still works; the worker's backfill retries the vectors later.
            logger.exception("embedding failed", extra={"fields": {"document_id": str(document_id)}})
    for seq, ch in enumerate(drafts):
        db.add(
            Chunk(
                document_id=document_id,
                workspace_id=doc.workspace_id,
                seq=seq,
                page_start=ch.page_start,
                page_end=ch.page_end,
                text=ch.text,
                element_ids=[str(element_ids[i]) for i in ch.element_indexes],
                embedding=vectors[seq],
            )
        )
    await db.flush()
    await shield.scan_document(db, document_id)
    await _store_facts(db, doc, parsed.elements, element_ids, path)
    doc.pages = len(parsed.pages)
    doc.doc_type_guess = guess_doc_type(parsed.elements)
    doc.warnings = parsed.warnings or None
    doc.status, doc.progress, doc.error, doc.finished_at = "ready", 100, None, utcnow()
    await db.commit()
    logger.info(
        "ingested",
        extra={"fields": {"document_id": str(document_id), "pages": doc.pages, "elements": len(element_ids)}},
    )
    return doc


async def _store_facts(
    db: AsyncSession,
    doc: Document,
    elements: Sequence[facts.ElementLike],
    ids: Sequence[uuid.UUID],
    path: Path,
) -> None:
    """Deterministic figure extraction (see services/facts.py). Never fails the ingest."""
    boxes = [e.bbox for e in elements]  # type: ignore[attr-defined]
    try:
        drafts = await asyncio.to_thread(
            facts.extract_facts, elements, boxes, path, doc.mime_type or "application/pdf"
        )
    except Exception:
        logger.exception("fact extraction failed", extra={"fields": {"document_id": str(doc.id)}})
        return
    for d in drafts:
        db.add(
            Fact(
                document_id=doc.id,
                workspace_id=doc.workspace_id,
                element_id=ids[d.element_index],
                metric_key=d.metric_key,
                metric_label=d.metric_label,
                kind=d.kind,
                comparator=d.comparator,
                value=str(d.value),
                unit=d.unit,
                currency=d.currency,
                period=d.period,
                is_part=d.is_part,
                source=d.source,
                page_no=d.page_no,
                x0=d.bbox[0],
                y0=d.bbox[1],
                x1=d.bbox[2],
                y1=d.bbox[3],
                raw=d.raw,
                context=d.context,
            )
        )
    doc.facts_extracted_at = utcnow()


async def backfill_facts(db: AsyncSession, limit: int = 5) -> int:
    """Extract facts for ready documents ingested before fact extraction existed."""
    docs = (
        await db.scalars(
            select(Document)
            .where(Document.status == "ready", Document.facts_extracted_at.is_(None))
            .limit(limit)
        )
    ).all()
    for doc in docs:
        rows = (
            await db.scalars(
                select(DocumentElement)
                .where(DocumentElement.document_id == doc.id)
                .order_by(DocumentElement.seq)
            )
        ).all()
        await db.execute(delete(Fact).where(Fact.document_id == doc.id))
        assert doc.storage_key  # noqa: S101
        await _store_facts(
            db, doc, _ElementView.wrap(rows), [r.id for r in rows], storage.path_for(doc.storage_key)
        )
        if doc.facts_extracted_at is None:
            doc.facts_extracted_at = utcnow()
        await db.commit()
    return len(docs)


class _ElementView:
    """Adapts a stored element to the extractor's element shape (bbox as a tuple)."""

    def __init__(self, e: DocumentElement) -> None:
        self.page_no, self.kind, self.text, self.data = e.page_no, e.kind, e.text, e.data
        self.bbox = (e.x0, e.y0, e.x1, e.y1)

    @classmethod
    def wrap(cls, rows: Sequence[DocumentElement]) -> list[_ElementView]:
        return [cls(r) for r in rows]


async def page_elements(db: AsyncSession, doc: Document, page_no: int) -> list[DocumentElement]:
    rows = await db.scalars(
        select(DocumentElement)
        .where(DocumentElement.document_id == doc.id, DocumentElement.page_no == page_no)
        .order_by(DocumentElement.seq)
    )
    return list(rows.all())


async def document_pages(db: AsyncSession, doc: Document) -> list[DocumentPage]:
    rows = await db.scalars(
        select(DocumentPage).where(DocumentPage.document_id == doc.id).order_by(DocumentPage.page_no)
    )
    return list(rows.all())


async def element_counts(db: AsyncSession, doc: Document) -> dict[str, Any]:
    rows = await db.execute(
        select(DocumentElement.kind, func.count())
        .where(DocumentElement.document_id == doc.id)
        .group_by(DocumentElement.kind)
    )
    counts: dict[str, Any] = {k: int(n) for k, n in rows.all()}
    counts["chunks"] = int(
        await db.scalar(select(func.count(Chunk.id)).where(Chunk.document_id == doc.id)) or 0
    )
    return counts


def demo_files() -> list[Path]:
    root = Path(get_settings().demo_data_dir).resolve()
    return sorted(p for p in root.glob("*") if p.suffix.lower() in {".pdf", ".png", ".jpg", ".jpeg"})


async def load_demo(db: AsyncSession, workspace: Workspace) -> list[Document]:
    """Queue every demo file not already in the workspace. Returns the newly queued documents."""
    have = set((await db.scalars(select(Document.sha256).where(Document.workspace_id == workspace.id))).all())
    added: list[Document] = []
    for path in demo_files():
        data = await asyncio.to_thread(path.read_bytes)
        if storage.sha256_of(data) in have:
            continue
        added.append(await create_document(db, workspace, path.name, data))
    return added

"""Upload, inspect and remove documents. Every route checks ownership through the workspace."""

from __future__ import annotations

import asyncio
import uuid

from fastapi import APIRouter, Query, Request, Response, UploadFile, status

from app.core.config import get_settings
from app.core.deps import CurrentUser, DbSession
from app.core.errors import NotFoundError, PayloadTooLargeError
from app.core.rate_limit import heavy_limit, limiter, user_or_address
from app.schemas.common import ERROR_RESPONSES
from app.schemas.library import (
    DocumentDetail,
    DocumentOut,
    ElementList,
    ElementOut,
    PageOut,
)
from app.services import ingestion, storage, workspaces
from app.services.parsing import open_as_pdf
from app.workers.ingest import worker

router = APIRouter(tags=["documents"], responses=ERROR_RESPONSES)


@router.post(
    "/workspaces/{workspace_id}/documents", status_code=status.HTTP_201_CREATED, response_model=DocumentOut
)
@limiter.limit(heavy_limit, key_func=user_or_address)
async def upload_document(
    request: Request, workspace_id: uuid.UUID, file: UploadFile, user: CurrentUser, db: DbSession
) -> DocumentOut:
    """Upload a PDF, Word (.docx), PNG or JPEG. It is queued and parsed in the background."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise PayloadTooLargeError(f"Files up to {get_settings().max_upload_mb} MB can be uploaded.")
    doc = await ingestion.create_document(db, ws, file.filename, data)
    worker.wake()
    return DocumentOut.model_validate(doc)


@router.get("/documents/{document_id}", response_model=DocumentDetail)
async def get_document(document_id: uuid.UUID, user: CurrentUser, db: DbSession) -> DocumentDetail:
    doc = await ingestion.get_owned_document(db, user, document_id)
    pages = await ingestion.document_pages(db, doc)
    counts = await ingestion.element_counts(db, doc)
    base = DocumentOut.model_validate(doc).model_dump()
    return DocumentDetail(**base, page_list=[PageOut.model_validate(p) for p in pages], counts=counts)


@router.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(document_id: uuid.UUID, user: CurrentUser, db: DbSession) -> Response:
    doc = await ingestion.get_owned_document(db, user, document_id)
    await ingestion.delete_document(db, doc)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/documents/{document_id}/retry", response_model=DocumentOut)
async def retry_document(document_id: uuid.UUID, user: CurrentUser, db: DbSession) -> DocumentOut:
    """Put a failed document back in the queue."""
    doc = await ingestion.get_owned_document(db, user, document_id)
    if doc.status == "failed":
        doc.status, doc.progress, doc.attempts, doc.error = "queued", 0, 0, None
        await db.commit()
        worker.wake()
    return DocumentOut.model_validate(doc)


async def _page(
    db: DbSession, user: CurrentUser, document_id: uuid.UUID, page_no: int
) -> tuple[object, PageOut]:
    doc = await ingestion.get_owned_document(db, user, document_id)
    pages = {p.page_no: p for p in await ingestion.document_pages(db, doc)}
    if page_no not in pages:
        raise NotFoundError("Page not found.")
    return doc, PageOut.model_validate(pages[page_no])


@router.get("/documents/{document_id}/pages/{page_no}/elements", response_model=ElementList)
async def page_elements(
    document_id: uuid.UUID, page_no: int, user: CurrentUser, db: DbSession
) -> ElementList:
    """Every located element on a page, in reading order."""
    doc, page = await _page(db, user, document_id, page_no)
    rows = await ingestion.page_elements(db, doc, page_no)  # type: ignore[arg-type]
    return ElementList(
        page_no=page_no,
        width=page.width,
        height=page.height,
        items=[
            ElementOut(
                id=e.id,
                page_no=e.page_no,
                seq=e.seq,
                kind=e.kind,  # type: ignore[arg-type]
                text=e.text,
                bbox=(e.x0, e.y0, e.x1, e.y1),
                data=e.data,
                source=e.source,
            )
            for e in rows
        ],
    )


@router.get(
    "/documents/{document_id}/pages/{page_no}/image",
    response_class=Response,
    responses={200: {"content": {"image/png": {}}}},
)
async def page_image(
    document_id: uuid.UUID,
    page_no: int,
    user: CurrentUser,
    db: DbSession,
    dpi: int = Query(default=110, ge=36, le=220),
) -> Response:
    """The page rendered as PNG. At `dpi`, one PDF point is dpi/72 pixels."""
    doc, _ = await _page(db, user, document_id, page_no)
    key, mime = doc.storage_key, doc.mime_type  # type: ignore[attr-defined]
    path = storage.path_for(key)

    def render() -> bytes:
        with open_as_pdf(path, mime) as pdf:
            return bytes(pdf[page_no - 1].get_pixmap(dpi=dpi, alpha=False).tobytes("png"))

    png = await asyncio.to_thread(render)
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})

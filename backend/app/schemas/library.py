from __future__ import annotations

import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

from app.schemas.auth import Name, UtcDatetime

DocumentStatus = Literal["queued", "processing", "ready", "failed"]


class WorkspaceCreate(BaseModel):
    name: Name


class WorkspaceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    created_at: UtcDatetime
    document_count: int = 0


class WorkspaceList(BaseModel):
    items: list[WorkspaceOut]


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    filename: str
    pages: int | None
    status: DocumentStatus
    progress: int
    doc_type_guess: str | None
    error: str | None
    created_at: UtcDatetime
    mime_type: str | None = None
    size_bytes: int | None = None
    warnings: list[str] | None = None
    finished_at: UtcDatetime | None = None


class DocumentList(BaseModel):
    items: list[DocumentOut]


class PageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    page_no: int
    width: float
    height: float
    has_text_layer: bool
    ocr_applied: bool


class DocumentDetail(DocumentOut):
    page_list: list[PageOut]
    counts: dict[str, int]


ElementKind = Literal["heading", "text", "table", "figure"]


class ElementOut(BaseModel):
    """A located piece of a page. `bbox` is (x0, y0, x1, y1) in PDF points, origin top-left."""

    id: uuid.UUID
    page_no: int
    seq: int
    kind: ElementKind
    text: str
    bbox: tuple[float, float, float, float]
    data: dict[str, Any] | None
    source: str


class ElementList(BaseModel):
    page_no: int
    width: float
    height: float
    items: list[ElementOut]

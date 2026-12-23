"""What ingestion produces: per-page metadata, located elements, and retrieval chunks.

Every element carries the page it sits on and a bounding box in PDF points with a top-left origin
(x0, y0, x1, y1), so any later answer can cite document + page + bbox.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

ELEMENT_KINDS = ("heading", "text", "table", "figure")


class DocumentPage(Base):
    __tablename__ = "document_pages"
    __table_args__ = (UniqueConstraint("document_id", "page_no", name="uq_document_pages_document_page"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), index=True)
    page_no: Mapped[int] = mapped_column(Integer)  # 1-based
    width: Mapped[float] = mapped_column(Float)
    height: Mapped[float] = mapped_column(Float)
    has_text_layer: Mapped[bool] = mapped_column(Boolean)
    ocr_applied: Mapped[bool] = mapped_column(Boolean, default=False)


class DocumentElement(Base):
    __tablename__ = "document_elements"
    __table_args__ = (CheckConstraint(f"kind IN {ELEMENT_KINDS!r}", name="kind_valid"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), index=True)
    page_no: Mapped[int] = mapped_column(Integer, index=True)
    seq: Mapped[int] = mapped_column(Integer)  # reading order within the document
    kind: Mapped[str] = mapped_column(String(16))
    text: Mapped[str] = mapped_column(Text, default="")
    x0: Mapped[float] = mapped_column(Float)
    y0: Mapped[float] = mapped_column(Float)
    x1: Mapped[float] = mapped_column(Float)
    y1: Mapped[float] = mapped_column(Float)
    # Tables: {"rows": [[text, ...], ...], "cells": [[[x0,y0,x1,y1] | None, ...], ...]} (same shape as rows);
    # figures: {"caption_status": ...}.
    data: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    source: Mapped[str] = mapped_column(String(16), default="text_layer")  # text_layer | ocr


class Chunk(Base):
    __tablename__ = "chunks"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), index=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"), index=True
    )
    seq: Mapped[int] = mapped_column(Integer)
    page_start: Mapped[int] = mapped_column(Integer)
    page_end: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    element_ids: Mapped[list[str]] = mapped_column(JSON)
    # float32 vector from the local embedding model (see services/embeddings.py)
    embedding: Mapped[bytes | None] = mapped_column(LargeBinary)
    # Injection Shield (services/shield.py): 0…1, NULL until scanned; reasons explain the score.
    risk: Mapped[float | None] = mapped_column(Float, index=True)
    risk_reasons: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON)

from __future__ import annotations

import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.auth import UtcDatetime


class SpanOut(BaseModel):
    element_id: str
    page: int
    bbox: tuple[float, float, float, float]
    kind: str


class SearchHit(BaseModel):
    chunk_id: uuid.UUID
    document_id: uuid.UUID
    filename: str
    page: int
    page_start: int
    page_end: int
    text: str
    score: float
    keyword_score: float
    cosine: float | None
    spans: list[SpanOut]


class SearchResults(BaseModel):
    query: str
    items: list[SearchHit]
    withheld: int = 0  # matching passages quarantined by the Injection Shield


class AskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    conversation_id: uuid.UUID | None = None


class CitationOut(BaseModel):
    n: int
    document_id: str
    filename: str
    page: int
    bbox: list[float] | None
    element_ids: list[str]
    quote: str


class MessageOut(BaseModel):
    id: uuid.UUID
    role: Literal["user", "assistant"]
    content: str
    status: Literal["complete", "insufficient", "error"]
    citations: list[CitationOut] | None
    created_at: UtcDatetime


class ConversationOut(BaseModel):
    id: uuid.UUID
    title: str
    created_at: UtcDatetime
    updated_at: UtcDatetime


class ConversationList(BaseModel):
    items: list[ConversationOut]


class MessageList(BaseModel):
    conversation: ConversationOut
    items: list[MessageOut]


class AiStatus(BaseModel):
    """DocuMind needs no API key: search runs on a local embedding model."""

    embedding_model: str | None
    embeddings_enabled: bool


def message_out(m: Any) -> MessageOut:
    return MessageOut(
        id=m.id,
        role=m.role,
        content=m.content,
        status=m.status,
        citations=m.citations,
        created_at=m.created_at,
    )

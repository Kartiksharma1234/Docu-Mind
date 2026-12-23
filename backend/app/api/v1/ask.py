"""Ask module: evidence search, streamed answers with citations, and conversation history."""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator

from fastapi import APIRouter, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select

from app.core.config import get_settings
from app.core.deps import CurrentUser, DbSession
from app.core.rate_limit import ai_limit, limiter, user_or_address
from app.db.models import Conversation, Workspace
from app.db.session import get_session_factory
from app.schemas.ask import (
    AiStatus,
    AskRequest,
    ConversationList,
    ConversationOut,
    MessageList,
    SearchHit,
    SearchResults,
    SpanOut,
    message_out,
)
from app.schemas.common import ERROR_RESPONSES
from app.services import chat, retrieval, workspaces

router = APIRouter(tags=["ask"], responses=ERROR_RESPONSES)


@router.get("/ai/status", response_model=AiStatus)
async def ai_status(_: CurrentUser) -> AiStatus:
    """What the AI side can do right now (no secrets are returned)."""
    s = get_settings()
    return AiStatus(
        embedding_model=s.embedding_model if s.embeddings_enabled else None,
        embeddings_enabled=s.embeddings_enabled,
    )


@router.get("/workspaces/{workspace_id}/search", response_model=SearchResults)
async def search(
    workspace_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    q: str = Query(min_length=1, max_length=500),
    k: int = Query(default=8, ge=1, le=30),
) -> SearchResults:
    """Hybrid evidence search. Works without a language model."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    withheld: list[retrieval.Hit] = []
    hits = await retrieval.search(db, ws.id, q, k=k, withheld=withheld)
    return SearchResults(
        query=q,
        withheld=len(withheld),
        items=[
            SearchHit(
                chunk_id=h.chunk_id,
                document_id=h.document_id,
                filename=h.filename,
                page=h.primary_page,
                page_start=h.page_start,
                page_end=h.page_end,
                text=h.text,
                score=h.score,
                keyword_score=h.keyword_score,
                cosine=h.cosine,
                spans=[
                    SpanOut(element_id=s.element_id, page=s.page, bbox=s.bbox, kind=s.kind) for s in h.spans
                ],
            )
            for h in hits
        ],
    )


@router.post(
    "/workspaces/{workspace_id}/ask",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {}}}},
)
@limiter.limit(ai_limit, key_func=user_or_address)
async def ask(
    request: Request, workspace_id: uuid.UUID, payload: AskRequest, user: CurrentUser, db: DbSession
) -> StreamingResponse:
    """Stream an answer as server-sent events: meta, sources, token…, done | error."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    if payload.conversation_id:
        await chat.get_conversation(db, ws, payload.conversation_id)  # 404 before the stream starts
    workspace_id_checked = ws.id

    async def events() -> AsyncIterator[str]:
        # FastAPI closes `yield` dependencies (the request's DB session) before a streaming body is
        # sent, so the stream works in a session of its own for its whole lifetime.
        async with get_session_factory()() as stream_db:
            workspace = await stream_db.get(Workspace, workspace_id_checked)
            if workspace is None:  # deleted between the check and the stream
                return
            async for ev in chat.ask(stream_db, workspace, payload.question, payload.conversation_id):
                name = ev.pop("event")
                yield f"event: {name}\ndata: {json.dumps(ev, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/workspaces/{workspace_id}/conversations", response_model=ConversationList)
async def list_conversations(workspace_id: uuid.UUID, user: CurrentUser, db: DbSession) -> ConversationList:
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    rows = await db.scalars(
        select(Conversation)
        .where(Conversation.workspace_id == ws.id)
        .order_by(Conversation.updated_at.desc())
    )
    return ConversationList(
        items=[
            ConversationOut(id=c.id, title=c.title, created_at=c.created_at, updated_at=c.updated_at)
            for c in rows
        ]
    )


@router.get("/workspaces/{workspace_id}/conversations/{conversation_id}", response_model=MessageList)
async def get_conversation(
    workspace_id: uuid.UUID, conversation_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> MessageList:
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    conv = await chat.get_conversation(db, ws, conversation_id)
    msgs = await chat.list_messages(db, conv)
    return MessageList(
        conversation=ConversationOut(
            id=conv.id, title=conv.title, created_at=conv.created_at, updated_at=conv.updated_at
        ),
        items=[message_out(m) for m in msgs],
    )


@router.delete(
    "/workspaces/{workspace_id}/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_conversation(
    workspace_id: uuid.UUID, conversation_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> Response:
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    conv = await chat.get_conversation(db, ws, conversation_id)
    await db.delete(conv)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)

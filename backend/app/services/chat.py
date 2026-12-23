"""Ask: answer a question from the workspace's documents, citing document + page + bbox.

No language model is involved. Order of operations:
1. Retrieve evidence (hybrid search). Nothing relevant → say so.
2. Compose the answer from the evidence itself (services/answer.py): the sentences and table rows that
   answer the question, quoted, each with an [S#] marker for its passage.
3. Resolve the markers into citations. An answer without a valid citation is never shown.

The answer streams as `token` events (one per line) so the interface reads the same as before.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.db.base import utcnow
from app.db.models import Conversation, Message, Workspace
from app.services import answer, retrieval
from app.services.retrieval import Hit

INSUFFICIENT = "I couldn't find enough evidence in your documents to answer that."
_MARKER = re.compile(r"\[\s*S\s?(\d{1,2})\s*\]")


@dataclass
class Citation:
    n: int
    hit: Hit

    def as_dict(self) -> dict[str, Any]:
        page = self.hit.primary_page
        spans = [s for s in self.hit.spans if s.page == page]
        return {
            "n": self.n,
            "document_id": str(self.hit.document_id),
            "filename": self.hit.filename,
            "page": page,
            "bbox": list(_union([s.bbox for s in spans])) if spans else None,
            "element_ids": [s.element_id for s in spans],
            "quote": self.hit.text[:300],
        }


def _union(boxes: list[tuple[float, float, float, float]]) -> tuple[float, float, float, float]:
    return (
        min(b[0] for b in boxes),
        min(b[1] for b in boxes),
        max(b[2] for b in boxes),
        max(b[3] for b in boxes),
    )


def resolve_citations(text: str, hits: list[Hit]) -> tuple[str, list[Citation]]:
    """Keep markers that point at real sources (renumbered in order of use); drop the rest."""
    mapping: dict[int, int] = {}
    cited: list[Citation] = []

    def sub(m: re.Match[str]) -> str:
        n = int(m.group(1))
        if not 1 <= n <= len(hits):
            return ""
        if n not in mapping:
            mapping[n] = len(mapping) + 1
            cited.append(Citation(mapping[n], hits[n - 1]))
        return f"[{mapping[n]}]"

    cleaned = _MARKER.sub(sub, text)
    cleaned = re.sub(r"[ \t]+([.,;:])", r"\1", cleaned).strip()
    return cleaned, cited


async def get_conversation(
    db: AsyncSession, workspace: Workspace, conversation_id: uuid.UUID
) -> Conversation:
    conv = await db.scalar(
        select(Conversation).where(
            Conversation.id == conversation_id, Conversation.workspace_id == workspace.id
        )
    )
    if conv is None:
        raise NotFoundError("Conversation not found.")
    return conv


async def list_messages(db: AsyncSession, conv: Conversation) -> list[Message]:
    rows = await db.scalars(
        select(Message).where(Message.conversation_id == conv.id).order_by(Message.created_at, Message.id)
    )
    return list(rows.all())


Event = dict[str, Any]


async def ask(
    db: AsyncSession,
    workspace: Workspace,
    question: str,
    conversation_id: uuid.UUID | None = None,
    *,
    k: int = 6,
) -> AsyncIterator[Event]:
    """Yield events: `meta`, `shield`?, `sources`, `token`*, then `done`."""
    if conversation_id:
        conv = await get_conversation(db, workspace, conversation_id)
    else:
        conv = Conversation(workspace_id=workspace.id, title=question.strip()[:120] or "Question")
        db.add(conv)
        await db.flush()
    workspace_id = workspace.id
    db.add(Message(conversation_id=conv.id, role="user", content=question.strip(), status="complete"))
    conv.updated_at = utcnow()
    await db.commit()
    yield {"event": "meta", "conversation_id": str(conv.id)}

    withheld: list[Hit] = []
    hits = await retrieval.search(db, workspace_id, question, k=k, withheld=withheld)
    if withheld:
        yield {
            "event": "shield",
            "withheld": len(withheld),
            "message": f"{len(withheld)} matching passage(s) were withheld by the Injection Shield.",
        }
    yield {
        "event": "sources",
        "sources": [
            {"n": i, "filename": h.filename, "page": h.primary_page, "document_id": str(h.document_id)}
            for i, h in enumerate(hits, start=1)
        ],
    }

    async def finish(content: str, status: str, citations: list[Citation]) -> Event:
        cites = [c.as_dict() for c in citations]
        msg = Message(
            conversation_id=conv.id, role="assistant", content=content, citations=cites, status=status
        )
        db.add(msg)
        conv.updated_at = utcnow()
        await db.commit()
        return {
            "event": "done",
            "message_id": str(msg.id),
            "content": content,
            "status": status,
            "citations": cites,
        }

    # A numbered-question lookup or an overview can cite passages search didn't return: `used`.
    raw, used = await answer.compose(db, workspace_id, question, hits)
    content, citations = resolve_citations(raw, used) if raw else ("", [])
    if not citations:
        yield await finish(INSUFFICIENT, "insufficient", [])
        return
    for line in content.split("\n"):
        yield {"event": "token", "text": line + "\n"}
    yield await finish(content, "complete", citations)

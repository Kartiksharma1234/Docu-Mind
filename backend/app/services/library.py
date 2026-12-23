"""Library service: catalogue queries over a workspace's documents."""

from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Document, Workspace


async def list_documents(db: AsyncSession, workspace: Workspace) -> Sequence[Document]:
    """Documents in an (already ownership-checked) workspace, newest first."""
    result = await db.scalars(
        select(Document)
        .where(Document.workspace_id == workspace.id)
        .order_by(Document.created_at.desc(), Document.id)
    )
    return result.all()

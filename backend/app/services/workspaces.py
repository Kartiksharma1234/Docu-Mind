"""Workspace service. `get_owned_workspace` is the single gate for per-user isolation.

A workspace that exists but belongs to someone else is reported as *not found*, so ids of other
users' workspaces cannot be probed.
"""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.db.models import Document, User, Workspace


async def get_owned_workspace(db: AsyncSession, user: User, workspace_id: uuid.UUID) -> Workspace:
    """Load a workspace only if `user` owns it."""
    workspace = await db.scalar(
        select(Workspace).where(Workspace.id == workspace_id, Workspace.owner_id == user.id)
    )
    if workspace is None:
        raise NotFoundError("Workspace not found.")
    return workspace


async def list_workspaces(db: AsyncSession, user: User) -> list[tuple[Workspace, int]]:
    """The user's workspaces with their document counts, oldest first."""
    counts = (
        select(Document.workspace_id, func.count(Document.id).label("n"))
        .group_by(Document.workspace_id)
        .subquery()
    )
    rows = await db.execute(
        select(Workspace, func.coalesce(counts.c.n, 0))
        .outerjoin(counts, counts.c.workspace_id == Workspace.id)
        .where(Workspace.owner_id == user.id)
        .order_by(Workspace.created_at, Workspace.id)
    )
    return [(ws, int(n)) for ws, n in rows.all()]


async def create_workspace(db: AsyncSession, user: User, name: str) -> Workspace:
    """Create a workspace owned by `user`."""
    workspace = Workspace(owner_id=user.id, name=name)
    db.add(workspace)
    await db.commit()
    return workspace

"""Workspace and library routes. Every lookup goes through `get_owned_workspace`."""

import uuid

from fastapi import APIRouter, status

from app.core.deps import CurrentUser, DbSession
from app.schemas.common import ERROR_RESPONSES
from app.schemas.library import DocumentList, DocumentOut, WorkspaceCreate, WorkspaceList, WorkspaceOut
from app.services import library, workspaces

router = APIRouter(prefix="/workspaces", tags=["workspaces"], responses=ERROR_RESPONSES)


@router.get("", response_model=WorkspaceList)
async def list_workspaces(user: CurrentUser, db: DbSession) -> WorkspaceList:
    """Workspaces owned by the current user."""
    rows = await workspaces.list_workspaces(db, user)
    return WorkspaceList(
        items=[
            WorkspaceOut(id=ws.id, name=ws.name, created_at=ws.created_at, document_count=n) for ws, n in rows
        ]
    )


@router.post("", status_code=status.HTTP_201_CREATED, response_model=WorkspaceOut)
async def create_workspace(payload: WorkspaceCreate, user: CurrentUser, db: DbSession) -> WorkspaceOut:
    """Create a new workspace."""
    ws = await workspaces.create_workspace(db, user, payload.name)
    return WorkspaceOut(id=ws.id, name=ws.name, created_at=ws.created_at, document_count=0)


@router.get("/{workspace_id}/documents", response_model=DocumentList)
async def list_documents(workspace_id: uuid.UUID, user: CurrentUser, db: DbSession) -> DocumentList:
    """The workspace's document catalogue, newest first."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    docs = await library.list_documents(db, ws)
    return DocumentList(items=[DocumentOut.model_validate(d) for d in docs])

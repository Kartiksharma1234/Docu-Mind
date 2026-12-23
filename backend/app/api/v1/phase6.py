"""Injection Shield, Knowledge Graph and Agent."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.core.deps import CurrentUser, DbSession
from app.core.rate_limit import ai_limit, heavy_limit, limiter, user_or_address
from app.db.models import Document
from app.schemas.common import ERROR_RESPONSES
from app.services import agent, graph, shield, workspaces

router = APIRouter(tags=["shield", "graph", "agent"], responses=ERROR_RESPONSES)


class ShieldReason(BaseModel):
    rule: str
    weight: float
    match: str | None


class ShieldItem(BaseModel):
    chunk_id: str
    document_id: str
    filename: str
    page: int
    score: float
    level: str
    reasons: list[ShieldReason]
    text: str
    element_ids: list[str]
    bbox: list[float] | None
    hidden: bool


class ShieldReport(BaseModel):
    scanned_chunks: int
    quarantined: int
    review: int
    quarantine_threshold: float = shield.QUARANTINE
    items: list[ShieldItem]


class GraphEvidence(BaseModel):
    document_id: str
    filename: str
    page: int
    element_id: str | None
    bbox: list[float] | None
    text: str


class GraphNode(BaseModel):
    id: str
    kind: str
    label: str
    degree: int
    document_id: str | None = None
    doc_type: str | None = None
    flagged: bool | None = None
    summary: str | None = None
    gap: str | None = None
    gap_percent: str | None = None


class GraphEdge(BaseModel):
    source: str
    target: str
    rel: str
    label: str
    evidence: list[GraphEvidence]


class GraphOut(BaseModel):
    nodes: list[GraphNode]
    edges: list[GraphEdge]


class ToolInfo(BaseModel):
    name: str
    description: str


class AgentTools(BaseModel):
    tools: list[ToolInfo]


class AgentRequest(BaseModel):
    task: str = Field(min_length=3, max_length=2000)


class AgentStep(BaseModel):
    tool: str
    arguments: dict[str, Any]
    result_preview: str


class AgentCitation(BaseModel):
    n: int
    document_id: str
    filename: str | None
    page: int
    element_ids: list[str] | None
    quote: str | None


class AgentOut(BaseModel):
    status: str
    answer: str
    citations: list[AgentCitation]
    steps: list[AgentStep]
    message: str | None


@router.get("/workspaces/{workspace_id}/shield", response_model=ShieldReport)
async def shield_report(workspace_id: uuid.UUID, user: CurrentUser, db: DbSession) -> ShieldReport:
    """Passages that read like instructions to an AI, with the rules that flagged them."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    return ShieldReport.model_validate(await shield.report(db, ws.id))


@router.post("/workspaces/{workspace_id}/shield/scan", response_model=ShieldReport)
@limiter.limit(heavy_limit, key_func=user_or_address)
async def shield_rescan(
    request: Request, workspace_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> ShieldReport:
    """Re-score every passage in the workspace (e.g. after the rules change)."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    for doc_id in (
        await db.scalars(
            select(Document.id).where(Document.workspace_id == ws.id, Document.status == "ready")
        )
    ).all():
        await shield.scan_document(db, doc_id)
    await db.commit()
    return ShieldReport.model_validate(await shield.report(db, ws.id))


@router.get("/workspaces/{workspace_id}/graph", response_model=GraphOut)
async def knowledge_graph(workspace_id: uuid.UUID, user: CurrentUser, db: DbSession) -> GraphOut:
    """Organisations, people, documents and findings, and how they connect, with page evidence."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    return GraphOut.model_validate(await graph.build(db, ws.id))


@router.get("/agent/tools", response_model=AgentTools)
async def agent_tools(_: CurrentUser) -> AgentTools:
    """What the agent can do. Works without a configured model."""
    return AgentTools(
        tools=[ToolInfo(name=n, description=d) for n, (d, _p, _h) in agent.TOOLS.items()],
    )


@router.post("/workspaces/{workspace_id}/agent", response_model=AgentOut)
@limiter.limit(ai_limit, key_func=user_or_address)
async def run_agent(
    request: Request, workspace_id: uuid.UUID, payload: AgentRequest, user: CurrentUser, db: DbSession
) -> AgentOut:
    """Run a multi-step task: a planner picks tools from the wording, the answer cites their evidence."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    return AgentOut.model_validate(await agent.run(db, ws, payload.task))

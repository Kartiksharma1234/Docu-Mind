"""Compare, What-If and Executive Brief."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Query
from sqlalchemy import select

from app.core.deps import CurrentUser, DbSession
from app.core.errors import AppError, NotFoundError
from app.db.models import Document
from app.schemas.common import ERROR_RESPONSES
from app.schemas.insights import FactRef
from app.schemas.phase5 import (
    BriefNarrative,
    BriefOut,
    CompareOut,
    ComparePairs,
    DocRef,
    WhatIfBase,
    WhatIfOut,
    WhatIfRequest,
)
from app.services import analytics, brief, compare, verify, workspaces

router = APIRouter(tags=["compare", "brief"], responses=ERROR_RESPONSES)


def _ref(d: Document) -> DocRef:
    return DocRef(document_id=str(d.id), filename=d.filename)


@router.get("/workspaces/{workspace_id}/compare/pairs", response_model=ComparePairs)
async def compare_pairs(workspace_id: uuid.UUID, user: CurrentUser, db: DbSession) -> ComparePairs:
    """Documents that look like versions of each other, plus every comparable document."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    docs = list(
        (
            await db.scalars(
                select(Document)
                .where(Document.workspace_id == ws.id, Document.status == "ready")
                .order_by(Document.filename)
            )
        ).all()
    )
    suggested = compare.version_pairs(docs)
    latest = sorted(docs, key=lambda d: d.created_at)[-2:]
    first = suggested[0] if suggested else (latest[0], latest[1]) if len(latest) == 2 else None
    return ComparePairs(
        suggested=[(_ref(a), _ref(b)) for a, b in suggested],
        documents=[_ref(d) for d in docs],
        default=(_ref(first[0]), _ref(first[1])) if first else None,
    )


@router.get("/workspaces/{workspace_id}/compare", response_model=CompareOut)
async def compare_documents(
    workspace_id: uuid.UUID, a: uuid.UUID, b: uuid.UUID, user: CurrentUser, db: DbSession
) -> CompareOut:
    """Clause-by-clause differences from document `a` (before) to `b` (after)."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    docs = {
        d.id: d
        for d in (
            await db.scalars(select(Document).where(Document.workspace_id == ws.id, Document.id.in_([a, b])))
        ).all()
    }
    if a not in docs or b not in docs:
        raise NotFoundError("Document not found.")
    if a == b:
        raise AppError("Choose two different documents to compare.", code="same_document", status_code=422)
    if any(docs[x].status != "ready" for x in (a, b)):
        raise AppError("Both documents must finish reading first.", code="not_ready", status_code=409)
    return CompareOut.model_validate(await compare.compare_documents(db, docs[a], docs[b]))


@router.post("/workspaces/{workspace_id}/whatif", response_model=WhatIfOut)
async def what_if(
    workspace_id: uuid.UUID, payload: WhatIfRequest, user: CurrentUser, db: DbSession
) -> WhatIfOut:
    """Project revenue (and profit at a margin) from the latest audited figure. Pure arithmetic."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    series, names = await analytics.build_series(db, ws.id)
    result = analytics.scenario(series, payload.growth, payload.years, payload.margin)
    if result is None:
        raise AppError(
            "No revenue figures across periods yet. Bring a report with a revenue table first.",
            code="no_revenue_series",
            status_code=422,
        )
    base = result.pop("base")
    return WhatIfOut(
        base=WhatIfBase(
            period=base["period"],
            value=base["value"],
            display=base["display"],
            sources=[FactRef(**verify.fact_ref(f, names[f.document_id])) for f in base["facts"]],
        ),
        **result,
    )


@router.get("/workspaces/{workspace_id}/brief", response_model=BriefOut)
async def executive_brief(
    workspace_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    narrative: bool = Query(
        default=False, description="Also ask the language model for an opening paragraph"
    ),
) -> BriefOut:
    """A one-page brief from verified facts, findings and contract changes, every line cited."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    data = await brief.build(db, ws)
    note = (
        await brief.narrative(data)
        if narrative
        else {"status": "not_requested", "text": None, "message": None}
    )
    return BriefOut.model_validate({**data, "narrative": BriefNarrative(**note)})

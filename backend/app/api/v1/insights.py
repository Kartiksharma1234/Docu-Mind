"""Verify and Analyse: deterministic findings and metrics computed from extracted facts."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Query
from sqlalchemy import func, select

from app.core.deps import CurrentUser, DbSession
from app.db.models import Document, Fact
from app.schemas.common import ERROR_RESPONSES
from app.schemas.insights import (
    AnalyticsOut,
    Derived,
    FactList,
    FactRef,
    FindingOut,
    HeatmapColumn,
    HeatmapRow,
    MarginOut,
    PaperStats,
    SeriesOut,
    SeriesPoint,
    VerifyOut,
)
from app.services import analytics, papers, verify, workspaces

router = APIRouter(tags=["insights"], responses=ERROR_RESPONSES)


@router.get("/workspaces/{workspace_id}/verify", response_model=VerifyOut)
async def verify_workspace(workspace_id: uuid.UUID, user: CurrentUser, db: DbSession) -> VerifyOut:
    """Contradictions between documents and re-added table totals, each with both locations."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    report = await verify.run(db, ws.id)
    return VerifyOut(
        findings=[
            FindingOut(
                kind=f.kind,
                metric_key=f.metric_key,
                metric_label=f.metric_label,
                period=f.period,
                severity=float(f.severity),
                summary=f.summary,
                facts=[FactRef(**x) for x in f.facts],
                computed=f.computed,
            )
            for f in report.findings
        ],
        agreements=report.agreements,
        arithmetic_checked=report.arithmetic_checked,
        metrics=[HeatmapRow(**m) for m in report.metrics],
        documents=[HeatmapColumn(**d) for d in report.documents],
    )


@router.get("/workspaces/{workspace_id}/analytics", response_model=AnalyticsOut)
async def workspace_analytics(workspace_id: uuid.UUID, user: CurrentUser, db: DbSession) -> AnalyticsOut:
    """Series per metric over periods, with YoY growth, CAGR and net margin, all computed in Python."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    series, names = await analytics.build_series(db, ws.id)
    out: list[SeriesOut] = []
    for s in series:
        js = analytics.series_json(s, names)
        d = js["derived"]
        cagr = d.get("cagr")
        out.append(
            SeriesOut(
                metric_key=js["metric_key"],
                label=js["label"],
                kind=js["kind"],
                unit=js["unit"],
                currency=js["currency"],
                points=[SeriesPoint(**p) for p in js["points"]],
                yoy=[Derived(**y) for y in d.get("yoy", [])],
                cagr=Derived(
                    value=cagr["value"],
                    formula=cagr["formula"],
                    from_=cagr["from"],
                    to=cagr["to"],
                    years=cagr["years"],
                )
                if cagr
                else None,
            )
        )
    margins = [
        MarginOut(
            period=m["period"],
            value=m["value"],
            formula=m["formula"],
            inputs=[FactRef(**verify.fact_ref(f, names[f.document_id])) for f in m["inputs"]],
        )
        for m in analytics.margins(series)
    ]
    count = await db.scalar(select(func.count(Fact.id)).where(Fact.workspace_id == ws.id))
    paper_stats = [PaperStats(**p) for p in await papers.stats(db, ws.id)]
    return AnalyticsOut(series=out, net_margin=margins, fact_count=int(count or 0), papers=paper_stats)


@router.get("/workspaces/{workspace_id}/facts", response_model=FactList)
async def list_facts(
    workspace_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    metric: str | None = Query(default=None, max_length=80),
    document_id: uuid.UUID | None = None,
) -> FactList:
    """Every extracted figure (optionally one metric or one document), in page order."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    stmt = (
        select(Fact, Document.filename)
        .join(Document, Document.id == Fact.document_id)
        .where(Fact.workspace_id == ws.id)
    )
    if metric:
        stmt = stmt.where(Fact.metric_key == metric)
    if document_id:
        stmt = stmt.where(Fact.document_id == document_id)
    rows = (await db.execute(stmt.order_by(Document.filename, Fact.page_no, Fact.y0).limit(2000))).all()
    return FactList(items=[FactRef(**verify.fact_ref(f, name)) for f, name in rows])

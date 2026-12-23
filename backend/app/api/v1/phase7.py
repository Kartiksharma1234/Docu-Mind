"""Assessment intelligence and the paper builder."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app.core.deps import CurrentUser, DbSession
from app.core.rate_limit import ai_limit, heavy_limit, limiter, user_or_address
from app.schemas.common import ERROR_RESPONSES
from app.services import assessment, paper_builder, workspaces

router = APIRouter(tags=["assessment"], responses=ERROR_RESPONSES)


class Evidence(BaseModel):
    document_id: str
    filename: str
    page: int
    element_ids: list[str]
    quote: str


class QuestionOut(BaseModel):
    id: str
    document_id: str
    filename: str
    number: int
    text: str
    marks: int | None
    page: int
    element_ids: list[str]
    bbox: list[float]
    bloom: str
    higher_order: bool
    topic: str
    minutes: str | None
    evidence: Evidence | None
    generated: bool = False
    position: int | None = None


class PaperMetaOut(BaseModel):
    document_id: str
    filename: str
    title: str
    minutes: int | None
    max_marks: int | None


class BankSummary(BaseModel):
    questions: int
    marks: int
    grounded: int
    bloom: dict[str, int]
    topics: dict[str, int]
    higher_order_marks: int


class AssessmentOut(BaseModel):
    papers: list[PaperMetaOut]
    questions: list[QuestionOut]
    summary: BankSummary
    bloom_levels: list[str]


class BuildRequest(BaseModel):
    title: str = Field(default="Assessment", max_length=120)
    target_marks: int = Field(ge=1, le=300)
    tolerance: int = Field(default=0, ge=0, le=20)
    max_minutes: int | None = Field(default=None, ge=5, le=600)
    required_topics: list[str] = Field(default_factory=list, max_length=20)
    min_higher_order_pct: int = Field(default=0, ge=0, le=100)
    grounded_only: bool = False
    include: list[str] = Field(default_factory=list, max_length=100)
    exclude: list[str] = Field(default_factory=list, max_length=500)
    max_questions: int | None = Field(default=None, ge=1, le=100)
    extra: list[QuestionOut] = Field(
        default_factory=list, max_length=50, description="Generated questions to consider too"
    )


class BuildTotals(BaseModel):
    marks: int
    minutes: int
    questions: int
    topics: list[str]
    higher_order_pct: int
    grounded: int
    bloom: dict[str, int]


class BuildOut(BaseModel):
    title: str
    status: str
    message: str | None
    questions: list[QuestionOut]
    totals: BuildTotals | None = None
    relax: list[str]


class GenerateRequest(BaseModel):
    topic: str | None = Field(default=None, max_length=120)
    count: int = Field(default=3, ge=1, le=10)
    marks: int = Field(default=4, ge=1, le=20)


class GenerateOut(BaseModel):
    questions: list[QuestionOut]


@router.get("/workspaces/{workspace_id}/assessment", response_model=AssessmentOut)
async def assessment_bank(workspace_id: uuid.UUID, user: CurrentUser, db: DbSession) -> AssessmentOut:
    """Every question in the workspace's papers: marks, time, Bloom level, topic, and where its answer lives."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    metas, bank = await assessment.question_bank(db, ws.id)
    return AssessmentOut(
        papers=[
            PaperMetaOut(
                document_id=m.document_id,
                filename=m.filename,
                title=m.title,
                minutes=m.minutes,
                max_marks=m.max_marks,
            )
            for m in metas
        ],
        questions=[QuestionOut.model_validate(q.as_dict()) for q in bank],
        summary=BankSummary.model_validate(assessment.summary(bank)),
        bloom_levels=list(assessment.BLOOM),
    )


@router.post("/workspaces/{workspace_id}/paper", response_model=BuildOut)
@limiter.limit(heavy_limit, key_func=user_or_address)
async def build_paper(
    request: Request, workspace_id: uuid.UUID, payload: BuildRequest, user: CurrentUser, db: DbSession
) -> BuildOut:
    """Choose questions that satisfy the constraints (OR-Tools CP-SAT), or say which constraint to relax."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    _, bank = await assessment.question_bank(db, ws.id)
    bank += [assessment.from_dict(q.model_dump()) for q in payload.extra]
    spec = paper_builder.Spec(
        target_marks=payload.target_marks,
        tolerance=payload.tolerance,
        max_minutes=payload.max_minutes,
        required_topics=payload.required_topics,
        min_higher_order_pct=payload.min_higher_order_pct,
        grounded_only=payload.grounded_only,
        include=payload.include,
        exclude=payload.exclude,
        max_questions=payload.max_questions,
    )
    # CP-SAT can run for seconds; off the event loop so other requests aren't held up.
    result: dict[str, Any] = await asyncio.to_thread(paper_builder.build, bank, spec)
    return BuildOut.model_validate({"title": payload.title, **result})


@router.post("/workspaces/{workspace_id}/questions/generate", response_model=GenerateOut)
@limiter.limit(ai_limit, key_func=user_or_address)
async def generate_questions(
    request: Request, workspace_id: uuid.UUID, payload: GenerateRequest, user: CurrentUser, db: DbSession
) -> GenerateOut:
    """Draft new questions from the figures in the archive; each cites the page it is built on."""
    ws = await workspaces.get_owned_workspace(db, user, workspace_id)
    qs = await assessment.generate(db, ws.id, topic=payload.topic, count=payload.count, marks=payload.marks)
    return GenerateOut(questions=[QuestionOut.model_validate(q) for q in qs])

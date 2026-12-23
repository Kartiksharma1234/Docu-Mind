from __future__ import annotations

from pydantic import BaseModel


class FactRef(BaseModel):
    """A figure as printed in a document, with where it is."""

    fact_id: str | None = None
    document_id: str
    filename: str
    page: int
    bbox: list[float]
    element_id: str | None
    value: str
    comparator: str | None = None
    raw: str
    context: str
    source: str
    side: str | None = None  # claim | reported (contradictions)


class FindingOut(BaseModel):
    kind: str
    metric_key: str
    metric_label: str
    period: str | None
    severity: float
    summary: str
    facts: list[FactRef]
    computed: dict[str, str]


class HeatmapRow(BaseModel):
    metric_key: str
    metric_label: str
    cells: dict[str, str | None]


class HeatmapColumn(BaseModel):
    document_id: str
    filename: str


class VerifyOut(BaseModel):
    findings: list[FindingOut]
    agreements: int
    arithmetic_checked: int
    metrics: list[HeatmapRow]
    documents: list[HeatmapColumn]


class SeriesPoint(BaseModel):
    period: str
    value: str
    display: str
    disputed: bool
    sources: list[FactRef]


class Derived(BaseModel):
    period: str | None = None
    value: str
    formula: str
    from_: str | None = None
    to: str | None = None
    years: int | None = None


class SeriesOut(BaseModel):
    metric_key: str
    label: str
    kind: str
    unit: str
    currency: str | None
    points: list[SeriesPoint]
    yoy: list[Derived]
    cagr: Derived | None


class MarginOut(BaseModel):
    period: str
    value: str
    formula: str
    inputs: list[FactRef]


class PaperStats(BaseModel):
    document_id: str
    filename: str
    title: str
    minutes: int | None
    max_marks: int | None
    questions: int
    marks: int
    attempt_marks: int
    by_section: dict[str, int]
    by_bloom: dict[str, int]
    by_topic: dict[str, int]


class AnalyticsOut(BaseModel):
    series: list[SeriesOut]
    net_margin: list[MarginOut]
    fact_count: int
    papers: list[PaperStats] = []


class FactList(BaseModel):
    items: list[FactRef]

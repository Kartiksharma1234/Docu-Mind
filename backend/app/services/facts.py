"""Deterministic fact extraction: figures from tables and prose, with metric, unit, period and location.

No model is involved. Tables give the most reliable facts (row label × period column, or period row ×
metric column). Prose gives claims ("revenue crossed ₹550 crore"), including their comparator, so
"crossed 550" is recorded as "> 550", not "= 550". Precise bboxes for prose figures come from
searching the page for the printed figure inside its paragraph.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Protocol

from app.services.parsing import open_as_pdf

BBox = tuple[float, float, float, float]

SCALES: dict[str, Decimal] = {
    "crore": Decimal(10_000_000),
    "lakh": Decimal(100_000),
    "million": Decimal(1_000_000),
    "billion": Decimal(1_000_000_000),
    "": Decimal(1),
}
_SCALE_ALIASES = {"cr": "crore", "crores": "crore", "lakhs": "lakh", "mn": "million", "bn": "billion"}

# Canonical metrics and the phrases that name them. Longer phrases win ties.
METRICS: dict[str, tuple[str, ...]] = {
    "revenue": ("revenue from operations", "revenue", "sales", "turnover"),
    "other_income": ("other income",),
    "total_income": ("total income",),
    "total_expenses": ("total expenses",),
    "cost_of_materials": ("cost of materials consumed",),
    "employee_benefits": ("employee benefits expense",),
    "finance_costs": ("finance costs", "interest cost"),
    "depreciation": ("depreciation and amortisation", "depreciation"),
    "other_expenses": ("other expenses",),
    "profit_before_tax": ("profit before tax",),
    "tax_expense": ("tax expense",),
    "profit_for_year": ("profit for the year", "net profit", "profit after tax"),
    "operating_margin": ("operating margin",),
    "net_profit_margin": ("net profit margin",),
    "return_on_equity": ("return on equity",),
    "debt_to_equity": ("debt to equity",),
    "current_ratio": ("current ratio",),
    "employees": ("employees", "employee strength", "headcount", "people"),
    "dividend_per_share": ("dividend",),
    "capex": ("capital expenditure", "capex"),
    "debt_repaid": ("term debt", "term loans", "term loan"),
    "face_value": ("face value",),
    "subtotal": ("sub-total", "subtotal", "sub total"),
    "gst": ("gst",),
    "amount_due": ("amount due", "balance due", "total due"),
    "total_amount": ("total", "grand total"),
}
_PHRASES = sorted(((p, k) for k, ps in METRICS.items() for p in ps), key=lambda x: -len(x[0]))
# Whole words only (plurals allowed): "totalled" isn't "total", "revenues" is "revenue".
_PHRASE_RES = [(re.compile(rf"(?<![a-z]){re.escape(p)}(?:s|es)?(?![a-z])"), p, k) for p, k in _PHRASES]
LABELS = {k: v[0].capitalize() for k, v in METRICS.items()}
# Metrics a bare percentage can state directly ("an operating margin of 16.2%").
PERCENT_METRICS = frozenset({"operating_margin", "net_profit_margin", "return_on_equity"})
# Amount-only metrics: a percentage next to them ("GST (18%)") is a rate, not the metric.
AMOUNT_ONLY = frozenset({"subtotal", "gst", "amount_due", "total_amount", "face_value", "dividend_per_share"})
_GROWTH_UP = (
    "increase of",
    "increased by",
    "growth of",
    "grew by",
    "grew",
    "rose by",
    "rose",
    "up by",
    "higher by",
)
_GROWTH_DOWN = (
    "decrease of",
    "decreased by",
    "decline of",
    "declined by",
    "fell by",
    "fell",
    "down by",
    "lower by",
)
_SHARE = re.compile(r"^\s*of (?:total |the )?(revenue|sales|turnover|income)\b", re.IGNORECASE)
_PERCENT = re.compile(r"(?P<num>\d+(?:\.\d+)?)\s?(?:%|per cent\b|percent\b)", re.IGNORECASE)

_GT = ("crossed", "exceeded", "surpassed", "over", "more than", "above", "upwards of", "in excess of")
_LT = ("under", "below", "less than", "short of")
_APPROX = ("about", "approximately", "around", "nearly", "almost", "close to", "roughly")
_PART = ("of which", "out of which", "including", "includes")
_PREV = ("previous year", "last year", "prior year", "preceding year")
_LINKS = (
    "against",
    "from",
    "compared with",
    "compared to",
    "versus",
    "vs",
    "of which",
    "out of which",
    "including",
)


class ElementLike(Protocol):
    @property
    def page_no(self) -> int: ...
    @property
    def kind(self) -> str: ...
    @property
    def text(self) -> str: ...
    @property
    def data(self) -> dict[str, Any] | None: ...


@dataclass
class FactDraft:
    element_index: int
    metric_key: str
    metric_label: str
    kind: str
    comparator: str
    value: Decimal
    unit: str
    currency: str | None
    period: str | None
    is_part: bool
    source: str
    page_no: int
    bbox: BBox
    raw: str
    context: str

    def base_value(self) -> Decimal:
        """Value in base units (rupees, people…), for comparing across scales."""
        return self.value * SCALES.get(self.unit, Decimal(1))


# ------------------------------------------------------------------ small parsers


def norm(text: str) -> str:
    t = unicodedata.normalize("NFKC", text).replace("–", "-").replace("—", "-").replace("−", "-")
    return re.sub(r"\s+", " ", t).strip()


_PERIOD_FY = re.compile(r"\bFY\s?(\d{4})\s?-\s?(\d{2,4})\b", re.IGNORECASE)
_PERIOD_PAIR = re.compile(r"\b(20\d{2})\s?-\s?(\d{2})\b")
_PERIOD_SHORT = re.compile(r"\bFY\s?(\d{2})\b", re.IGNORECASE)
_YEAR_ENDED = re.compile(r"year ended \d{1,2} \w+ (20\d{2})", re.IGNORECASE)


def fy(start: int) -> str:
    return f"FY{start}-{(start + 1) % 100:02d}"


def parse_period(text: str) -> str | None:
    t = norm(text)
    if m := _PERIOD_FY.search(t):
        return fy(int(m.group(1)))
    if m := _YEAR_ENDED.search(t):
        return fy(int(m.group(1)) - 1)
    if m := _PERIOD_SHORT.search(t):
        return fy(2000 + int(m.group(1)) - 1)
    if (m := _PERIOD_PAIR.search(t)) and (int(m.group(1)) + 1) % 100 == int(m.group(2)):
        return fy(int(m.group(1)))
    return None


def previous_period(period: str | None) -> str | None:
    if not period:
        return None
    return fy(int(period[2:6]) - 1)


_NUM = re.compile(r"^\(?-?[\d,]*\d(?:\.\d+)?\)?%?$")


def parse_number(cell: str) -> tuple[Decimal, str] | None:
    """'1,234.50' → 1234.50; '(12.3)' → -12.3; '16.2%' → (16.2, '%'). Returns None for non-numbers."""
    s = norm(cell).replace("₹", "").replace(" ", "")
    if not s or not _NUM.match(s):
        return None
    pct = s.endswith("%")
    neg = s.startswith("(") and s.rstrip("%").endswith(")")
    digits = s.strip("()%").replace(",", "")
    try:
        v = Decimal(digits)
    except InvalidOperation:
        return None
    return (-v if neg else v), ("%" if pct else "")


def metric_for(label: str) -> tuple[str, str]:
    """Canonical (key, label) for a row/column label; unknown labels keep a slug of themselves."""
    low = norm(label).lower()
    for phrase, key in _PHRASES:
        if low == phrase or low.startswith(phrase + " ") or low.endswith(" " + phrase):
            return key, LABELS[key]
    for phrase, key in _PHRASES:
        if phrase in low and len(phrase) > 6:
            return key, LABELS[key]
    slug = re.sub(r"[^a-z0-9]+", "_", low).strip("_")[:70] or "value"
    return slug, norm(label)[:200]


def _kind_for(key: str, unit: str) -> str:
    if unit == "%":
        return "percent"
    if key in {"debt_to_equity", "current_ratio"}:
        return "ratio"
    if key == "employees":
        return "count"
    return "amount"


def table_unit(context_text: str) -> tuple[str, str | None]:
    """Scale and currency from a table's caption, e.g. '₹ in crore' → ('crore', 'INR')."""
    t = norm(context_text).lower()
    currency = "INR" if ("₹" in t or "rs" in t.split() or "inr" in t) else None
    for word in ("crore", "lakh", "million", "billion"):
        if re.search(rf"\b{word}s?\b", t):
            return word, currency or "INR"
    return "", currency


def document_period(elements: Sequence[ElementLike]) -> str | None:
    """The reporting period the document is about (most-mentioned FY in its first pages)."""
    found = Counter(p for e in elements if e.page_no <= 6 and (p := parse_period(e.text)))
    return found.most_common(1)[0][0] if found else None


# ------------------------------------------------------------------ tables


def _table_facts(
    i: int, el: ElementLike, caption: str, heading: str, default_unit: tuple[str, str | None]
) -> list[FactDraft]:
    data = el.data or {}
    rows: list[list[str]] = data.get("rows") or []
    cells: list[list[Any]] = data.get("cells") or []
    if len(rows) < 2:
        return []
    unit, currency = table_unit(caption + " " + heading)
    if not unit:
        # Notes often omit "₹ crore" because the statements above already set it.
        unit, currency = default_unit
    header = rows[0]
    out: list[FactDraft] = []

    def cell_box(r: int, c: int) -> BBox:
        try:
            b = cells[r][c]
            if b:
                return (float(b[0]), float(b[1]), float(b[2]), float(b[3]))
        except (IndexError, TypeError):
            pass
        return (0.0, 0.0, 0.0, 0.0)

    def add(r: int, c: int, label: str, period: str | None) -> None:
        parsed = parse_number(rows[r][c])
        if parsed is None:
            return
        value, pct = parsed
        if label.lower().strip() in {"total", "grand total"} and heading:
            key, mlabel = metric_for(heading)
        else:
            key, mlabel = metric_for(label)
        u = "%" if pct else unit
        out.append(
            FactDraft(
                element_index=i,
                metric_key=key,
                metric_label=mlabel,
                kind=_kind_for(key, u),
                comparator="eq",
                value=value,
                unit="" if key in {"debt_to_equity", "current_ratio"} else u,
                currency=None if pct or key in {"debt_to_equity", "current_ratio"} else currency,
                period=period,
                is_part=False,
                source="table",
                page_no=el.page_no,
                bbox=cell_box(r, c),
                raw=norm(rows[r][c])[:80],
                context=norm(label)[:300],
            )
        )

    col_periods = [parse_period(h) for h in header]
    row_periods = [parse_period(r[0]) if r else None for r in rows]
    if sum(p is not None for p in col_periods[1:]) >= 1:
        # Periods across the top (a P&L): row label × period column.
        for r in range(1, len(rows)):
            label = rows[r][0] if rows[r] else ""
            if not label:
                continue
            for c, period in enumerate(col_periods):
                if c > 0 and period:
                    add(r, c, label, period)
    elif sum(p is not None for p in row_periods[1:]) >= 2:
        # Periods down the side (a five-year table): period row × metric column.
        for r in range(1, len(rows)):
            period = row_periods[r]
            if not period:
                continue
            for c in range(1, len(header)):
                add(r, c, header[c], period)
    return out


# ------------------------------------------------------------------ prose

_AMOUNT = re.compile(
    r"(?P<cur>₹|Rs\.?|INR)\s?(?P<num>\d[\d,]*(?:\.\d+)?)\s*(?P<scale>crores?|cr|lakhs?|million|mn|billion|bn)?\b"
    r"(?P<per>\s+per\s+(?:equity\s+)?share)?",
    re.IGNORECASE,
)
_COUNT = re.compile(r"(?P<num>\d{1,3}(?:,\d{3})+|\d+)\s+(?P<noun>people|employees|staff)\b", re.IGNORECASE)
# Sentence ends: . ! ? followed by space and a capital/₹/( — never the "." inside "₹500.00".
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[A-Z₹(\d])")


def _nearest_metric(before: str, after: str, exclude: frozenset[str] = frozenset()) -> tuple[str, str] | None:
    """The metric a figure belongs to: the closest label before it or just after it ("₹500 crore revenue",
    "₹40 crore of term debt"). On a tie the label before wins, so in "GST (18%): ₹316,530 · Total: …"
    the amount is GST's, not the next line's."""
    best: tuple[int, int, int, str] | None = None
    b, a = before.lower(), after.lower()
    for pattern, phrase, key in _PHRASE_RES:
        if key in exclude:
            continue
        matches = list(pattern.finditer(b))
        if matches:
            cand = (len(b) - matches[-1].end(), 0, -len(phrase), key)
            best = cand if best is None or cand < best else best
        m = pattern.search(a)
        if m and m.start() <= 25:
            cand = (m.start() + 5, 1, -len(phrase), key)  # slight preference for what comes before
            best = cand if best is None or cand < best else best
    if best is None:
        return None
    return best[3], LABELS[best[3]]


def _comparator(before: str) -> str:
    tail = before.lower()[-28:]
    if any(w in tail for w in _GT):
        return "gt"
    if any(w in tail for w in _LT):
        return "lt"
    if any(w in tail for w in _APPROX):
        return "approx"
    return "eq"


def _text_facts(i: int, el: ElementLike, default_period: str | None) -> list[FactDraft]:
    text = norm(el.text)
    out: list[FactDraft] = []
    for sentence in _SENTENCE_END.split(text):
        hits: list[tuple[int, int, str, Decimal, str, str | None, bool]] = []
        for m in _AMOUNT.finditer(sentence):
            scale = (m.group("scale") or "").lower()
            scale = _SCALE_ALIASES.get(scale, scale.rstrip("s") if scale in {"crores", "lakhs"} else scale)
            hits.append(
                (
                    m.start(),
                    m.end(),
                    m.group(0),
                    Decimal(m.group("num").replace(",", "")),
                    scale,
                    "INR",
                    bool(m.group("per")),
                )
            )
        for m in _COUNT.finditer(sentence):
            hits.append(
                (
                    m.start(),
                    m.end(),
                    m.group(0),
                    Decimal(m.group("num").replace(",", "")),
                    "people",
                    None,
                    False,
                )
            )
        hits.sort()
        last: tuple[str, str] | None = None
        spans: list[tuple[int, str]] = []  # (end, metric) of each figure kept, for percentages
        for n, (start, end, raw, value, scale, currency, per_share) in enumerate(hits):
            before, after = sentence[max(0, start - 80) : start], sentence[end : end + 40]
            # Between this figure and the previous one, if any, is the only safe context.
            if n:
                before = sentence[hits[n - 1][1] : start]
            found = _nearest_metric(before, after)
            if per_share:
                found = (
                    ("dividend_per_share", LABELS["dividend_per_share"])
                    if found and found[0] == "dividend_per_share"
                    else found
                )
            if scale == "people":
                found = ("employees", LABELS["employees"])
            low_before = before.lower()
            # "…₹500 crore, against ₹471 crore", "…to ₹73 crore from ₹64 crore", "…₹62 crore, of which
            # ₹41 crore…": a figure joined to the previous one by a connector is about the same metric.
            if found is None and last is not None and any(w in low_before for w in _LINKS):
                found = last
            if found is None:
                continue
            last = found
            key, label = found
            is_part = any(w in low_before[-30:] for w in _PART)
            # A year named earlier in the sentence ("In FY 2023–24, revenue was …") beats the document's.
            period = parse_period(sentence[:start]) or default_period
            if any(w in after.lower()[:30] for w in _PREV) or (
                re.search(r"\bfrom\s*$", low_before) and n and "to" in sentence[:start].lower()
            ):
                period = previous_period(period)
            kind = "per_share" if per_share else ("count" if scale == "people" else "amount")
            out.append(
                FactDraft(
                    element_index=i,
                    metric_key=key,
                    metric_label=label,
                    kind=kind,
                    comparator=_comparator(before),
                    value=value,
                    unit="" if per_share else scale,
                    currency=currency,
                    period=period,
                    is_part=is_part,
                    source="text",
                    page_no=el.page_no,
                    bbox=(0.0, 0.0, 0.0, 0.0),
                    raw=raw.strip()[:80],
                    context=sentence.strip()[:300],
                )
            )
            spans.append((end, key))
        out.extend(_percent_facts(i, el, sentence, hits, spans, default_period))
    return out


def _percent_facts(
    i: int,
    el: ElementLike,
    sentence: str,
    hits: list[tuple[int, int, str, Decimal, str, str | None, bool]],
    spans: list[tuple[int, str]],
    default_period: str | None,
) -> list[FactDraft]:
    """Percentages in prose: growth ("an increase of 6.1%"), share ("71% of revenue") and stated
    margins ("an operating margin of 16.2%"). Others are left alone: a bare rate isn't a fact."""
    out: list[FactDraft] = []
    ends = sorted([h[1] for h in hits])
    for m in _PERCENT.finditer(sentence):
        start, end = m.start(), m.end()
        prev = max([e for e in ends if e <= start] or [0])
        before, after = sentence[max(prev, start - 80) : start], sentence[end : end + 40]
        low = before.lower()
        value = Decimal(m.group("num"))
        share = _SHARE.match(after)
        growth = next((w for w in (*_GROWTH_UP, *_GROWTH_DOWN) if w in low[-30:]), None)
        key: str | None = None
        if share:
            base = metric_for(share.group(1))[0]
            key, label = f"{base}_share", f"Share of {LABELS.get(base, base).lower()}"
        elif growth:
            found = _nearest_metric(before, "", AMOUNT_ONLY)
            if found is None:  # "…₹500 crore, against ₹471 crore last year, an increase of 6.1%"
                found = next(((k, LABELS[k]) for e, k in reversed(spans) if e <= start), None)
            if found and found[0] not in PERCENT_METRICS:
                key, label = f"{found[0]}_growth", f"{found[1]} growth"
                value = -value if growth in _GROWTH_DOWN else value
        else:
            found = _nearest_metric(before, after, AMOUNT_ONLY)
            if found and found[0] in PERCENT_METRICS:
                key, label = found
        if key is None:
            continue
        ends.append(end)
        out.append(
            FactDraft(
                element_index=i,
                metric_key=key,
                metric_label=label,
                kind="percent",
                comparator=_comparator(before),
                value=value,
                unit="%",
                currency=None,
                period=parse_period(sentence[:start]) or default_period,
                is_part=False,
                source="text",
                page_no=el.page_no,
                bbox=(0.0, 0.0, 0.0, 0.0),
                raw=m.group(0).strip()[:80],
                context=sentence.strip()[:300],
            )
        )
    return out


# ------------------------------------------------------------------ entry point


def extract_facts(
    elements: Sequence[ElementLike],
    element_bboxes: Sequence[BBox],
    pdf_path: Path | None = None,
    mime_type: str = "application/pdf",
) -> list[FactDraft]:
    """All facts in a document, in reading order. `element_bboxes[i]` is element i's box."""
    default_period = document_period(elements)
    units = Counter(
        table_unit(e.text)
        for e in elements
        if e.kind == "text" and len(e.text) < 140 and table_unit(e.text)[0]
    )
    default_unit: tuple[str, str | None] = units.most_common(1)[0][0] if units else ("", None)
    out: list[FactDraft] = []
    caption, heading = "", ""
    for i, el in enumerate(elements):
        if el.kind == "heading":
            heading = norm(el.text)
            caption = ""
            continue
        if el.kind == "text" and len(el.text) < 140 and table_unit(el.text)[0]:
            caption = el.text  # e.g. "for the year ended 31 March 2025 · ₹ in crore"
        if el.kind == "table":
            out.extend(_table_facts(i, el, caption, heading, default_unit))
        elif el.kind == "text" and not (el.data or {}).get("hidden"):
            drafts = _text_facts(i, el, default_period)
            for d in drafts:
                d.bbox = element_bboxes[i]
            out.extend(drafts)
    if pdf_path is not None:
        _refine_text_boxes(out, elements, pdf_path, mime_type)
    return out


def _refine_text_boxes(
    facts: list[FactDraft], elements: Sequence[ElementLike], path: Path, mime: str
) -> None:
    """Shrink prose facts' boxes from the paragraph to the printed figure itself."""
    todo = [f for f in facts if f.source == "text"]
    if not todo:
        return
    try:
        with open_as_pdf(path, mime) as doc:
            for f in todo:
                page = doc[f.page_no - 1]
                clip = f.bbox
                rects = page.search_for(f.raw, clip=clip) or page.search_for(
                    f.raw.replace("₹", "").strip(), clip=clip
                )
                if rects:
                    r = rects[0]
                    f.bbox = (round(r.x0, 2), round(r.y0, 2), round(r.x1, 2), round(r.y1, 2))
    except Exception:  # noqa: S110  (keep the paragraph box; the figure is still located on its page)
        pass

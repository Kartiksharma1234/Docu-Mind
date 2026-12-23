"""Agent: multi-step tasks without a language model. A planner reads the task's wording and picks tools;
deterministic tools do the work; the answer is written from their results.

Each tool reads the user's own workspace (already ownership-checked). Evidence a tool returns is numbered
[S1], [S2], … across the whole run, and every sentence of the answer carries those numbers; with no
evidence the answer is an honest refusal. Arithmetic goes through `calculate` (exact Decimal). The
Injection Shield has already withheld quarantined passages from search.
"""

from __future__ import annotations

import ast
import json
import operator
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation, getcontext
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.db.models import Document, Fact, Workspace
from app.services import analytics, answer, compare, retrieval, verify
from app.services.facts import _nearest_metric, parse_period

INSUFFICIENT = "I couldn't establish an answer from your documents with the tools available."
_MARKER = re.compile(r"\[\s*S\s?(\d{1,3})\s*(?:[†:#][^\]]{0,24})?\]")  # [S1], [ S1 ], [S1†L3]

# ------------------------------------------------------------------ safe calculator

_OPS: dict[type, Callable[[Decimal, Decimal], Decimal]] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
}


def calculate(expression: str) -> Decimal:
    """Exact arithmetic on numbers, + − × ÷ ** and brackets only. Anything else is rejected."""
    getcontext().prec = 28
    if len(expression) > 200:
        raise ValueError("Expression too long.")
    tree = ast.parse(
        expression.replace("×", "*").replace("÷", "/").replace("^", "**").replace(",", ""), mode="eval"
    )

    def ev(node: ast.AST) -> Decimal:
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, int | float)
            and not isinstance(node.value, bool)
        ):
            return Decimal(str(node.value))
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub | ast.UAdd):
            v = ev(node.operand)
            return -v if isinstance(node.op, ast.USub) else v
        if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
            left, right = ev(node.left), ev(node.right)
            if isinstance(node.op, ast.Pow) and abs(right) > 50:
                raise ValueError("Exponent too large.")
            return _OPS[type(node.op)](left, right)
        raise ValueError("Only numbers, + - * / ** and brackets are allowed.")

    try:
        return ev(tree)
    except (InvalidOperation, ZeroDivisionError) as exc:
        raise ValueError("That calculation isn't defined.") from exc


# ------------------------------------------------------------------ tools


@dataclass
class RunState:
    db: AsyncSession
    workspace: Workspace
    sources: list[dict[str, Any]] = field(default_factory=list)

    def cite(self, ref: dict[str, Any]) -> str:
        """Register a piece of evidence and return its [S#] label."""
        for i, s in enumerate(self.sources, start=1):
            if (s["document_id"], s["page"], s.get("element_id")) == (
                ref["document_id"],
                ref["page"],
                ref.get("element_id"),
            ):
                return f"S{i}"
        self.sources.append(ref)
        return f"S{len(self.sources)}"


Handler = Callable[[RunState, dict[str, Any]], Awaitable[Any]]


async def _search(st: RunState, args: dict[str, Any]) -> Any:
    try:
        k = max(1, min(int(args.get("k", 5)), 8))
    except (TypeError, ValueError):
        k = 5
    hits = await retrieval.search(st.db, st.workspace.id, str(args.get("query", "")), k=k)
    out = []
    for h in hits:
        spans = [s for s in h.spans if s.page == h.primary_page]
        label = st.cite(
            {
                "document_id": str(h.document_id),
                "filename": h.filename,
                "page": h.primary_page,
                "element_id": spans[0].element_id if spans else None,
                "element_ids": [s.element_id for s in spans],
                "quote": h.text[:300],
            }
        )
        out.append({"source": label, "document": h.filename, "page": h.primary_page, "text": h.text[:900]})
    return out or {"result": "No matching passages."}


async def _list_documents(st: RunState, _: dict[str, Any]) -> Any:
    docs = (await st.db.scalars(select(Document).where(Document.workspace_id == st.workspace.id))).all()
    return [
        {"filename": d.filename, "type": d.doc_type_guess, "pages": d.pages, "status": d.status} for d in docs
    ]


async def _facts(st: RunState, args: dict[str, Any]) -> Any:
    stmt = (
        select(Fact, Document.filename)
        .join(Document, Document.id == Fact.document_id)
        .where(Fact.workspace_id == st.workspace.id)
    )
    if args.get("metric"):
        stmt = stmt.where(Fact.metric_key == str(args["metric"]))
    if args.get("period"):
        stmt = stmt.where(Fact.period == str(args["period"]))
    # Audited table figures first ("table" sorts before "text"), then prose claims.
    rows = (await st.db.execute(stmt.order_by(Fact.period, Fact.source, Fact.page_no).limit(40))).all()
    out = []
    for f, filename in rows:
        ref = verify.fact_ref(f, filename)
        label = st.cite(
            {**ref, "element_ids": [ref["element_id"]] if ref["element_id"] else [], "quote": f.context[:300]}
        )
        out.append(
            {
                "source": label,
                "metric": f.metric_key,
                "period": f.period,
                "value": f.value,
                "unit": f.unit,
                "comparator": f.comparator,
                "printed": f.raw,
                "document": filename,
                "page": f.page_no,
            }
        )
    if not out:
        keys = sorted(
            {
                k
                for k in (
                    await st.db.scalars(select(Fact.metric_key).where(Fact.workspace_id == st.workspace.id))
                ).all()
            }
        )
        return {"result": "No facts matched.", "available_metrics": keys[:60]}
    return out


async def _verify(st: RunState, _: dict[str, Any]) -> Any:
    r = await verify.run(st.db, st.workspace.id)
    findings = []
    for f in r.findings[:8]:
        labels = [
            st.cite(
                {
                    **x,
                    "element_ids": [x["element_id"]] if x.get("element_id") else [],
                    "quote": x["context"][:300],
                }
            )
            for x in f.facts[:4]
        ]
        findings.append({"kind": f.kind, "summary": f.summary, "sources": labels})
    return {"findings": findings, "corroborations": r.agreements, "totals_checked": r.arithmetic_checked}


async def _compare(st: RunState, args: dict[str, Any]) -> Any:
    docs = {
        d.filename: d
        for d in (
            await st.db.scalars(
                select(Document).where(Document.workspace_id == st.workspace.id, Document.status == "ready")
            )
        ).all()
    }
    a, b = docs.get(str(args.get("before"))), docs.get(str(args.get("after")))
    if not a or not b:
        pairs = [(x.filename, y.filename) for x, y in compare.version_pairs(list(docs.values()))]
        return {"error": "Unknown document name.", "version_pairs": pairs}
    r = await compare.compare_documents(st.db, a, b)
    changes = []
    for c in r["changes"][:15]:
        side = c["b"] or c["a"]
        doc = b if c["b"] else a
        label = st.cite(
            {
                "document_id": str(doc.id),
                "filename": doc.filename,
                "page": side["page"],
                "element_id": side["element_ids"][0] if side["element_ids"] else None,
                "element_ids": side["element_ids"],
                "quote": side["text"][:300],
            }
        )
        changes.append(
            {
                "source": label,
                "kind": c["kind"],
                "before": (c["a"] or {}).get("text"),
                "after": (c["b"] or {}).get("text"),
                "numbers": c["numbers"],
            }
        )
    return {"counts": r["counts"], "changes": changes}


async def _what_if(st: RunState, args: dict[str, Any]) -> Any:
    series, names = await analytics.build_series(st.db, st.workspace.id)
    margin = Decimal(str(args["margin"])) if args.get("margin") is not None else None
    result = analytics.scenario(
        series, Decimal(str(args.get("growth", "0"))), max(1, min(int(args.get("years", 3)), 10)), margin
    )
    if result is None:
        return {"error": "No revenue series to project."}
    base = result.pop("base")
    labels = []
    for f in base["facts"][:2]:
        ref = verify.fact_ref(f, names[f.document_id])
        labels.append(
            st.cite(
                {
                    **ref,
                    "element_ids": [ref["element_id"]] if ref["element_id"] else [],
                    "quote": f.context[:300],
                }
            )
        )
    return {"base": {k: base[k] for k in ("period", "value", "display")}, "base_sources": labels, **result}


async def _calculate(_: RunState, args: dict[str, Any]) -> Any:
    try:
        value = calculate(str(args.get("expression", "")))
    except (ValueError, SyntaxError) as exc:
        return {"error": str(exc)}
    return {
        "expression": args.get("expression"),
        "result": str(value.quantize(Decimal("0.0001")).normalize()),
    }


TOOLS: dict[str, tuple[str, dict[str, Any], Handler]] = {
    "search_documents": (
        "Find passages in the user's documents relevant to a query.",
        {
            "type": "object",
            # No min/max: the handler clamps k to 1–8, and a schema bound the model overshoots makes
            # the provider reject the whole call.
            "properties": {"query": {"type": "string"}, "k": {"type": "integer"}},
            "required": ["query"],
        },
        _search,
    ),
    "list_documents": (
        "List the documents in the workspace with type, pages and status.",
        {"type": "object", "properties": {}},
        _list_documents,
    ),
    "get_facts": (
        "Get extracted figures. Optional metric key (e.g. revenue, profit_for_year, employees) and period (e.g. FY2024-25).",
        {"type": "object", "properties": {"metric": {"type": "string"}, "period": {"type": "string"}}},
        _facts,
    ),
    "verify_workspace": (
        "Contradictions between documents and re-added table totals.",
        {"type": "object", "properties": {}},
        _verify,
    ),
    "compare_documents": (
        "Clause-by-clause changes between two documents, by filename.",
        {
            "type": "object",
            "properties": {"before": {"type": "string"}, "after": {"type": "string"}},
            "required": ["before", "after"],
        },
        _compare,
    ),
    "what_if": (
        "Project revenue (and profit at a margin) from the latest audited figure.",
        {
            "type": "object",
            "properties": {
                "growth": {"type": "number"},
                "years": {"type": "integer"},
                "margin": {"type": "number"},
            },
            "required": ["growth"],
        },
        _what_if,
    ),
    "calculate": (
        "Exact arithmetic. Numbers, + - * / ** and brackets only, e.g. (500 - 471.2) / 471.2.",
        {"type": "object", "properties": {"expression": {"type": "string"}}, "required": ["expression"]},
        _calculate,
    ),
}


def tool_specs() -> list[dict[str, Any]]:
    return [
        {"type": "function", "function": {"name": n, "description": d, "parameters": p}}
        for n, (d, p, _) in TOOLS.items()
    ]


# ------------------------------------------------------------------ the planner (no language model)

_WHAT_IF = re.compile(r"\bwhat if\b|\bproject\w*|\bforecast\w*|\bif .{0,40}\bgrow", re.IGNORECASE)
_COMPARE = re.compile(r"\bcompar\w*|\bchang\w*|\bdiffer\w*|\bversions?\b|\bdrafts?\b|\bv\d\b", re.IGNORECASE)
_CHECK = re.compile(
    # "agree", "agrees", "agreed", not "agreement"
    r"\bcontradict\w*|\bverif\w*|\bcheck\w*|\bagree[sd]?\b|\bconsistent|\breally\b|\btrue\b|\baccurate"
    r"|\bmismatch\w*",
    re.IGNORECASE,
)
_GROWTH = re.compile(r"\bgr[eo]w\w*|\bgrowth\b|\bincrease\w*|\bcagr\b|\brise\b|\brose\b", re.IGNORECASE)
_PERCENT = re.compile(r"(-?\d+(?:\.\d+)?)\s*(?:%|per ?cent)", re.IGNORECASE)
_YEARS = re.compile(r"\b(\d{1,2})\s*years?\b", re.IGNORECASE)


def _pair_for(task: str, docs: list[Document]) -> tuple[str, str] | None:
    """The two documents a compare task means: ones it names (by a word of the filename), else a version
    pair, else the two latest uploads (older first)."""
    low = task.lower()
    named = [
        d for d in docs if any(len(w) > 3 and w in low for w in re.split(r"[_\-. ]+", d.filename.lower()))
    ]
    pool = named if len(named) >= 2 else docs
    pairs = compare.version_pairs(pool)
    if pairs:
        return pairs[0][0].filename, pairs[0][1].filename
    pool = sorted(pool, key=lambda d: d.created_at)
    return (pool[-2].filename, pool[-1].filename) if len(pool) >= 2 else None


def plan(task: str, docs: list[Document]) -> list[tuple[str, dict[str, Any]]]:
    """Which tools a task needs, read from its wording, in the order the answer is written."""
    steps: list[tuple[str, dict[str, Any]]] = []
    pct = _PERCENT.search(task)
    if _WHAT_IF.search(task) and pct:
        args: dict[str, Any] = {"growth": float(pct.group(1)) / 100}
        years = _YEARS.search(task)
        if years:
            args["years"] = int(years.group(1))
        elif target := parse_period(task):
            args["target_period"] = target
        steps.append(("what_if", args))
    if _COMPARE.search(task) and (pair := _pair_for(task, docs)):
        steps.append(("compare_documents", {"before": pair[0], "after": pair[1]}))
    if _CHECK.search(task):
        steps.append(("verify_workspace", {}))
    found = _nearest_metric(task, "")
    if found and not any(s[0] == "what_if" for s in steps):
        args = {"metric": found[0]}
        if period := parse_period(task):
            args["period"] = period
        steps.append(("get_facts", args))
    if not steps:
        steps.append(("search_documents", {"query": task}))
    return steps


def _labels(sources: list[str]) -> str:
    return "".join(f"[{s}]" for s in sources)


def _write(task: str, tool: str, args: dict[str, Any], result: Any) -> list[str]:
    """Sentences for one tool's result, each carrying the [S#] labels of its evidence."""
    if isinstance(result, dict) and result.get("error"):
        return []
    if tool == "verify_workspace":
        found = result["findings"]
        if not found:
            return [
                f"Verify found no contradictions; {result['corroborations']} statements corroborate each other."
            ]
        return [f"Verify found {len(found)} issue(s)."] + [
            f"{f['summary']} {_labels(f['sources'])}" for f in found[:3]
        ]
    if tool == "compare_documents":
        c = result["counts"]
        out = [
            f"{args['before']} → {args['after']}: {c['modified']} modified, {c['removed']} removed, "
            f"{c['added']} added, {c['renumbered']} renumbered."
        ]
        for ch in result["changes"][:6]:
            text = (ch["after"] or ch["before"] or "")[:140]
            nums = "; ".join(f"{n['from']} → {n['to']}" for n in ch["numbers"])
            out.append(f"{ch['kind'].capitalize()}: “{text}”{f' ({nums})' if nums else ''} [{ch['source']}]")
        return out
    if tool == "what_if":
        rows = result["projection"]
        if not rows:
            return []
        target = args.get("target_period")
        row = next((r for r in rows if r["period"] == target), rows[-1])
        base = result["base"]
        return [
            f"From the audited {base['display']} ({base['period']}) {_labels(result['base_sources'])}, growing "
            f"{result['assumptions']['growth']} a year gives {row['revenue_display']} in {row['period']} "
            f"(calculated: {row['revenue_formula']})."
        ]
    if tool == "get_facts":
        if isinstance(result, dict):
            return []
        seen: set[tuple[str, str]] = set()
        out = []
        for f in result:
            key = (f["period"] or "", f["printed"])
            if key in seen or len(out) == 4:
                continue
            seen.add(key)
            unit = f" {f['unit']}" if f["unit"] and f["unit"] not in f["printed"] and f["unit"] != "%" else ""
            out.append(
                f"{f['metric'].replace('_', ' ').capitalize()}: {f['printed']}{unit} in "
                f"{f['period'] or 'an unstated period'}, {f['document']} p. {f['page']} [{f['source']}]."
            )
        if _GROWTH.search(task):
            out.extend(_growth(result))
        return out
    return []


def _growth(facts: list[dict[str, Any]]) -> list[str]:
    """Growth between the two latest periods, computed with the safe calculator."""
    by_period: dict[str, dict[str, Any]] = {}
    for f in facts:
        if f["period"] and f["comparator"] == "eq":
            by_period.setdefault(f["period"], f)
    periods = sorted(by_period)
    if len(periods) < 2:
        return []
    prev, cur = by_period[periods[-2]], by_period[periods[-1]]
    expr = f"({cur['value']} - {prev['value']}) / {prev['value']} * 100"
    pct = calculate(expr).quantize(Decimal("0.01"))
    return [
        f"From {prev['printed']} ({prev['period']}) to {cur['printed']} ({cur['period']}) is {pct}% growth "
        f"(calculated: {expr}) [{prev['source']}][{cur['source']}]."
    ]


async def _search_answer(st: RunState, task: str) -> list[str]:
    """The Ask answer for the task, with its passages registered as the agent's evidence."""
    hits = await retrieval.search(st.db, st.workspace.id, task, k=6)
    text, used = await answer.compose(st.db, st.workspace.id, task, hits)
    if not text:
        return []
    labels: dict[int, str] = {}
    for i, h in enumerate(used, start=1):
        spans = [s for s in h.spans if s.page == h.primary_page]
        labels[i] = st.cite(
            {
                "document_id": str(h.document_id),
                "filename": h.filename,
                "page": h.primary_page,
                "element_id": spans[0].element_id if spans else None,
                "element_ids": [s.element_id for s in spans],
                "quote": h.text[:300],
            }
        )
    return [_MARKER.sub(lambda m: f"[{labels.get(int(m.group(1)), '')}]", line) for line in text.split("\n")]


async def _latest_revenue_period(st: RunState) -> str | None:
    series, _ = await analytics.build_series(st.db, st.workspace.id)
    rev = next((s for s in series if s.metric_key == "revenue" and s.kind == "amount"), None)
    return rev.points[-1].period if rev and rev.points else None


async def run(db: AsyncSession, workspace: Workspace, task: str) -> dict[str, Any]:
    """Plan from the task's wording, run deterministic tools, and write the answer from their results."""
    st = RunState(db, workspace)
    docs = list(
        (
            await db.scalars(
                select(Document).where(Document.workspace_id == workspace.id, Document.status == "ready")
            )
        ).all()
    )
    steps: list[dict[str, Any]] = []
    sentences: list[str] = []
    for tool, args in plan(task, docs):
        if tool == "search_documents":
            lines = await _search_answer(st, task)
            steps.append({"tool": tool, "arguments": args, "result_preview": " ".join(lines)[:400]})
            sentences.extend(lines)
            continue
        call = {k: v for k, v in args.items() if k != "target_period"}
        if "target_period" in args:
            latest = await _latest_revenue_period(st)
            call["years"] = (
                max(1, min(10, int(args["target_period"][2:6]) - int(latest[2:6]))) if latest else 3
            )
        try:
            result = await TOOLS[tool][2](st, call)
        except AppError as exc:
            result = {"error": exc.message}
        preview = json.dumps(result, ensure_ascii=False, default=str)[:400]
        steps.append({"tool": tool, "arguments": call, "result_preview": preview})
        sentences.extend(_write(task, tool, args, result))
    if not sentences and not any(s["tool"] == "search_documents" for s in steps):
        lines = await _search_answer(st, task)
        steps.append(
            {
                "tool": "search_documents",
                "arguments": {"query": task},
                "result_preview": " ".join(lines)[:400],
            }
        )
        sentences.extend(lines)

    mapping: dict[int, int] = {}
    citations: list[dict[str, Any]] = []

    def sub(m: re.Match[str]) -> str:
        n = int(m.group(1))
        if not 1 <= n <= len(st.sources):
            return ""
        if n not in mapping:
            mapping[n] = len(mapping) + 1
            src = st.sources[n - 1]
            citations.append(
                {
                    "n": mapping[n],
                    **{k: src.get(k) for k in ("document_id", "filename", "page", "element_ids", "quote")},
                }
            )
        return f"[{mapping[n]}]"

    text = "\n".join(re.sub(r"[ \t]+([.,;:])", r"\1", _MARKER.sub(sub, s)).strip() for s in sentences)
    if not citations:
        return {
            "status": "insufficient",
            "answer": INSUFFICIENT,
            "citations": [],
            "steps": steps,
            "message": "The tools found no evidence for this task in your documents.",
        }
    return {"status": "complete", "answer": text, "citations": citations, "steps": steps, "message": None}

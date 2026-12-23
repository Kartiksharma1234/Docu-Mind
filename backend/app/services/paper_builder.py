"""Paper builder: choose questions from the bank with a constraint solver (OR-Tools CP-SAT).

Hard constraints: total marks (exact, or within a tolerance), a time limit, topics that must
appear, a minimum share of marks at higher-order cognitive levels, questions to include or exclude,
an optional "only questions answerable from the archive", and never two near-duplicate questions.
Objective: cover as many topics as possible, prefer answerable questions, then stay closest to the
mark target. One worker and a fixed seed keep results reproducible.

If no paper satisfies the constraints, each constraint group is relaxed in turn to report which
ones make it impossible, so the reply is "relax X" rather than a bare failure.
"""

from __future__ import annotations

import difflib
import math
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from ortools.sat.python import cp_model

from app.services.assessment import BLOOM, Question

DUPLICATE_SIMILARITY = 0.8
TIME_LIMIT_SECONDS = 5.0


@dataclass
class Spec:
    target_marks: int
    tolerance: int = 0
    max_minutes: int | None = None
    required_topics: list[str] = field(default_factory=list)
    min_higher_order_pct: int = 0
    grounded_only: bool = False
    include: list[str] = field(default_factory=list)
    exclude: list[str] = field(default_factory=list)
    max_questions: int | None = None


GROUPS = ("marks", "time", "topics", "higher_order", "grounded_only", "include", "max_questions")
GROUP_LABELS = {
    "marks": "the total-marks target",
    "time": "the time limit",
    "topics": "the required topics",
    "higher_order": "the higher-order share",
    "grounded_only": "“answerable from the archive only”",
    "include": "the must-include questions",
    "max_questions": "the question limit",
}


def _minutes_tenths(q: Question) -> int:
    """Time in tenths of a minute (CP-SAT needs integers)."""
    m = q.minutes if q.minutes is not None else Decimal(q.marks or 0) * Decimal("3.5")
    return int((m * 10).to_integral_value(rounding=ROUND_HALF_UP))


def near_duplicates(bank: list[Question]) -> list[tuple[int, int]]:
    out = []
    for i in range(len(bank)):
        for j in range(i + 1, len(bank)):
            if (
                difflib.SequenceMatcher(a=bank[i].text.lower(), b=bank[j].text.lower()).ratio()
                >= DUPLICATE_SIMILARITY
            ):
                out.append((i, j))
    return out


def _solve(bank: list[Question], spec: Spec, skip: frozenset[str] = frozenset()) -> tuple[Any, list[int]]:
    model = cp_model.CpModel()
    x = [model.new_bool_var(f"q{i}") for i in range(len(bank))]
    marks = [q.marks or 0 for q in bank]
    total = sum(marks[i] * x[i] for i in range(len(bank)))

    if "marks" not in skip:
        model.add(total >= spec.target_marks - spec.tolerance)
        model.add(total <= spec.target_marks + spec.tolerance)
    if spec.max_minutes is not None and "time" not in skip:
        model.add(sum(_minutes_tenths(q) * x[i] for i, q in enumerate(bank)) <= spec.max_minutes * 10)
    if "topics" not in skip:
        for t in spec.required_topics:
            model.add(sum(x[i] for i, q in enumerate(bank) if q.topic == t) >= 1)
    if spec.min_higher_order_pct and "higher_order" not in skip:
        higher = sum(marks[i] * x[i] for i, q in enumerate(bank) if q.higher_order)
        model.add(100 * higher >= spec.min_higher_order_pct * total)
    if spec.grounded_only and "grounded_only" not in skip:
        for i, q in enumerate(bank):
            if q.evidence is None:
                model.add(x[i] == 0)
    if "include" not in skip:
        for i, q in enumerate(bank):
            if q.id in spec.include:
                model.add(x[i] == 1)
    for i, q in enumerate(bank):
        if q.id in spec.exclude:
            model.add(x[i] == 0)
    if spec.max_questions is not None and "max_questions" not in skip:
        model.add(sum(x) <= spec.max_questions)
    for i, j in near_duplicates(bank):
        model.add(x[i] + x[j] <= 1)

    # Objective: topic coverage first, then answerable questions, then closeness to the target.
    topics = sorted({q.topic for q in bank})
    covered = []
    for t in topics:
        y = model.new_bool_var(f"t_{t}")
        model.add(y <= sum(x[i] for i, q in enumerate(bank) if q.topic == t))
        covered.append(y)
    dev = model.new_int_var(0, sum(marks), "dev")
    model.add_abs_equality(dev, total - spec.target_marks)
    grounded = sum(x[i] for i, q in enumerate(bank) if q.evidence is not None)
    model.maximize(1000 * sum(covered) + 10 * grounded - 50 * dev)

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = TIME_LIMIT_SECONDS
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 0
    status = solver.solve(model)
    chosen = [
        i for i in range(len(bank)) if status in (cp_model.OPTIMAL, cp_model.FEASIBLE) and solver.value(x[i])
    ]
    return status, chosen


def build(bank: list[Question], spec: Spec) -> dict[str, Any]:
    if not bank:
        return {
            "status": "infeasible",
            "message": "The question bank is empty. Bring a question paper first.",
            "questions": [],
            "relax": [],
        }
    unknown = [t for t in spec.required_topics if t not in {q.topic for q in bank}]
    if unknown:
        return {
            "status": "infeasible",
            "message": f"No question in the bank covers: {', '.join(unknown)}.",
            "questions": [],
            "relax": ["topics"],
        }
    status, chosen = _solve(bank, spec)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        culprits = [
            g
            for g in GROUPS
            if _solve(bank, spec, frozenset({g}))[0] in (cp_model.OPTIMAL, cp_model.FEASIBLE)
        ]
        if culprits:
            msg = (
                "No paper fits all the constraints. Relaxing "
                + " or ".join(GROUP_LABELS[g] for g in culprits)
                + " would make one possible."
            )
        else:
            msg = (
                "No paper fits these constraints, even relaxing any single one of them; "
                "loosen several together."
            )
        return {"status": "infeasible", "message": msg, "questions": [], "relax": culprits}

    picked = [bank[i] for i in chosen]
    # Running order: easier cognitive levels first, then by marks, as a candidate would expect.
    picked.sort(key=lambda q: (BLOOM.index(q.bloom), q.marks or 0, q.id))
    total_marks = sum(q.marks or 0 for q in picked)
    minutes = sum(_minutes_tenths(q) for q in picked) / 10
    higher = sum(q.marks or 0 for q in picked if q.higher_order)
    return {
        "status": "optimal" if status == cp_model.OPTIMAL else "feasible",
        "message": None,
        "questions": [q.as_dict() | {"position": n} for n, q in enumerate(picked, start=1)],
        "totals": {
            "marks": total_marks,
            "minutes": math.ceil(minutes),
            "questions": len(picked),
            "topics": sorted({q.topic for q in picked}),
            "higher_order_pct": round(100 * higher / total_marks) if total_marks else 0,
            "grounded": sum(q.evidence is not None for q in picked),
            "bloom": {lv: sum(1 for q in picked if q.bloom == lv) for lv in BLOOM},
        },
        "relax": [],
    }

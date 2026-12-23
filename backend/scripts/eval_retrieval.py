"""Score hybrid retrieval against evals/retrieval.json on a workspace that holds the demo set.

    python -m scripts.eval_retrieval [workspace_id]

Reports hit@1, hit@3 and MRR over answerable questions, and the abstention rate (no evidence
returned) over unanswerable ones. Uses the same `retrieval.search` the app uses.
"""

from __future__ import annotations

import asyncio
import json
import sys
import uuid
from pathlib import Path
from typing import Any

from sqlalchemy import select

from app.db.models import Workspace
from app.db.session import get_session_factory
from app.services import retrieval

EVAL = Path(__file__).resolve().parents[1] / "evals" / "retrieval.json"


def _matches(hit: retrieval.Hit, expect: dict[str, Any]) -> bool:
    files = expect["file"] if isinstance(expect["file"], list) else [expect["file"]]
    pages = set(range(hit.page_start, hit.page_end + 1)) | {s.page for s in hit.spans}
    return hit.filename in files and bool(pages & set(expect["pages"]))


async def run(workspace_id: uuid.UUID | None) -> dict[str, Any]:
    spec = json.loads(EVAL.read_text(encoding="utf-8"))
    async with get_session_factory()() as db:
        if workspace_id is None:
            workspace_id = await db.scalar(select(Workspace.id).order_by(Workspace.created_at).limit(1))
        if workspace_id is None:
            raise SystemExit("No workspace found. Load the demo workspace first.")
        rows, rr, h1, h3, answerable, abstained, unanswerable = [], 0.0, 0, 0, 0, 0, 0
        for item in spec["questions"]:
            hits = await retrieval.search(db, workspace_id, item["q"], k=5)
            if item["expect"] is None:
                unanswerable += 1
                ok = not hits
                abstained += ok
                rows.append((item["q"], "abstain" if ok else f"returned {len(hits)} hits", None))
                continue
            answerable += 1
            rank = next((i + 1 for i, h in enumerate(hits) if _matches(h, item["expect"])), None)
            if rank:
                rr += 1 / rank
                h1 += rank == 1
                h3 += rank <= 3
            rows.append((item["q"], f"rank {rank}" if rank else "MISS", rank))
    return {
        "answerable": answerable,
        "hit@1": round(h1 / answerable, 3),
        "hit@3": round(h3 / answerable, 3),
        "mrr": round(rr / answerable, 3),
        "unanswerable": unanswerable,
        "abstention": round(abstained / unanswerable, 3) if unanswerable else None,
        "rows": rows,
    }


def main() -> None:
    ws = uuid.UUID(sys.argv[1]) if len(sys.argv) > 1 else None
    result = asyncio.run(run(ws))
    for q, outcome, _ in result.pop("rows"):
        print(f"  {outcome:>18}  {q}")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()

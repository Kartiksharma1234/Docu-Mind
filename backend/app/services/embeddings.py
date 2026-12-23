"""Local sentence embeddings (FastEmbed, ONNX; no API key, no GPU).

Vectors are L2-normalised float32, stored as raw bytes on `chunks.embedding`, so cosine similarity
is a dot product. Retrieval still works on keywords alone if embeddings are switched off or fail.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Sequence
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import Chunk

logger = logging.getLogger("documind.embeddings")
_lock = threading.Lock()
BATCH = 32


@lru_cache
def _model() -> Any:
    from fastembed import TextEmbedding

    settings = get_settings()
    cache = Path(settings.model_cache_dir).resolve()
    cache.mkdir(parents=True, exist_ok=True)
    return TextEmbedding(settings.embedding_model, cache_dir=str(cache))


def enabled() -> bool:
    return get_settings().embeddings_enabled


def embed_passages(texts: Sequence[str]) -> list[np.ndarray]:
    """Embed document chunks (blocking; call from a worker thread)."""
    with _lock:
        vectors = list(_model().passage_embed(list(texts), batch_size=BATCH))
    return [_normalise(v) for v in vectors]


def embed_query(text: str) -> np.ndarray:
    """Embed a question (BGE uses a query-specific instruction, which FastEmbed adds)."""
    with _lock:
        vector = next(iter(_model().query_embed([text])))
    return _normalise(vector)


def _normalise(v: Any) -> np.ndarray:
    arr = np.asarray(v, dtype=np.float32)
    norm = float(np.linalg.norm(arr))
    return arr / norm if norm else arr


def to_bytes(v: np.ndarray) -> bytes:
    return v.astype(np.float32).tobytes()


def from_bytes(b: bytes) -> np.ndarray:
    return np.frombuffer(b, dtype=np.float32)


async def backfill(db: AsyncSession, limit: int = 256) -> int:
    """Embed chunks that don't have a vector yet (e.g. ingested before embeddings existed)."""
    import asyncio

    if not enabled():
        return 0
    rows = (await db.scalars(select(Chunk).where(Chunk.embedding.is_(None)).limit(limit))).all()
    if not rows:
        return 0
    vectors = await asyncio.to_thread(embed_passages, [c.text for c in rows])
    for chunk, vec in zip(rows, vectors, strict=True):
        chunk.embedding = to_bytes(vec)
    await db.commit()
    return len(rows)

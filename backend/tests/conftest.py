"""Test fixtures: an isolated SQLite database per test and an HTTP client bound to the app."""

from __future__ import annotations

import os
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest

_DB_PATH = Path(__file__).parent / ".test.db"
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_DB_PATH.as_posix()}"
os.environ["JWT_SECRET"] = secrets.token_urlsafe(48)
os.environ["ENVIRONMENT"] = "test"
os.environ["BCRYPT_ROUNDS"] = "4"
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["RATE_LIMIT_STORAGE_URI"] = "memory://"
os.environ["LOG_LEVEL"] = "WARNING"
# Never inherit a developer's local .env switches (e.g. AUTH_DISABLED=true for local runs).
os.environ["AUTH_DISABLED"] = "false"
# Tests drive ingestion directly; no background worker, and files go to a throwaway folder.
os.environ["INGEST_WORKER_ENABLED"] = "false"
os.environ["STORAGE_DIR"] = str(Path(__file__).parent / ".storage")
# Embeddings are off by default (fast keyword path) and switched on by the tests that exercise them.
os.environ["EMBEDDINGS_ENABLED"] = "false"
os.environ.setdefault("MODEL_CACHE_DIR", str(Path(__file__).resolve().parents[1] / "models"))
os.environ["DEMO_DATA_DIR"] = str(Path(__file__).resolve().parents[2] / "demo-data")

import httpx  # noqa: E402

import app.db.models  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.session import get_engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(autouse=True)
async def _fresh_db() -> AsyncIterator[None]:
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield
    await engine.dispose()


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


Register = Callable[..., Awaitable[dict[str, Any]]]


@pytest.fixture
def register(client: httpx.AsyncClient) -> Register:
    """Register a user and return the session body (access token + user)."""

    async def _register(
        email: str = "ada@example.com", name: str = "Ada", password: str = "correct-horse-battery"
    ) -> dict[str, Any]:
        res = await client.post(
            "/api/v1/auth/register", json={"email": email, "name": name, "password": password}
        )
        assert res.status_code == 201, res.text
        body: dict[str, Any] = res.json()
        return body

    return _register


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}

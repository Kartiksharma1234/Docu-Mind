"""Health probes, request ids, error shape, rate limiting, security helpers and migrations."""

from __future__ import annotations

import asyncio
import uuid
from datetime import timedelta
from pathlib import Path

import httpx
import pytest
from alembic import command
from alembic.config import Config
from fastapi import APIRouter
from sqlalchemy import inspect
from sqlalchemy.ext.asyncio import create_async_engine

from app.core import security
from app.core.errors import AuthenticationError
from app.core.rate_limit import limiter
from app.main import app, create_app

BACKEND = Path(__file__).resolve().parents[1]


async def test_health_and_ready(client: httpx.AsyncClient) -> None:
    assert (await client.get("/health")).json() == {"status": "ok"}
    ready = await client.get("/ready")
    assert ready.status_code == 200
    assert ready.json()["checks"]["database"] == "ok"


async def test_request_id_generated_and_echoed(client: httpx.AsyncClient) -> None:
    generated = await client.get("/health")
    assert len(generated.headers["x-request-id"]) == 32
    echoed = await client.get("/health", headers={"X-Request-ID": "trace-123"})
    assert echoed.headers["x-request-id"] == "trace-123"
    hostile = await client.get("/health", headers={"X-Request-ID": "bad id\nwith newline"})
    assert hostile.headers["x-request-id"] != "bad id\nwith newline"


async def test_unknown_route_uses_error_shape(client: httpx.AsyncClient) -> None:
    res = await client.get("/api/v1/nope")
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "not_found"


async def test_unhandled_exception_is_hidden() -> None:
    boom_app = create_app()
    router = APIRouter()

    @router.get("/boom")
    async def boom() -> None:
        raise RuntimeError("secret internals")

    boom_app.include_router(router)
    transport = httpx.ASGITransport(app=boom_app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        res = await c.get("/boom")
    assert res.status_code == 500
    assert res.json()["error"]["code"] == "internal_error"
    assert "secret" not in res.text


async def test_cors_allows_configured_origin_only(client: httpx.AsyncClient) -> None:
    ok = await client.options(
        "/api/v1/auth/login",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST"},
    )
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:5173"
    bad = await client.options(
        "/api/v1/auth/login",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in bad.headers


async def test_login_is_rate_limited(client: httpx.AsyncClient) -> None:
    limiter.enabled = True
    limiter.reset()
    try:
        statuses = [
            (
                await client.post("/api/v1/auth/login", json={"email": "x@example.com", "password": "pw"})
            ).status_code
            for _ in range(11)
        ]
    finally:
        limiter.enabled = False
        limiter.reset()
    assert statuses[:10] == [401] * 10
    assert statuses[10] == 429


async def test_rate_limited_response_shape(client: httpx.AsyncClient) -> None:
    limiter.enabled = True
    limiter.reset()
    try:
        res = None
        for _ in range(11):
            res = await client.post("/api/v1/auth/login", json={"email": "x@example.com", "password": "pw"})
    finally:
        limiter.enabled = False
        limiter.reset()
    assert res is not None
    assert res.json()["error"]["code"] == "rate_limited"


def test_password_hashing_round_trip() -> None:
    hashed = security.hash_password("hunter2-hunter2")
    assert hashed != "hunter2-hunter2"
    assert security.verify_password("hunter2-hunter2", hashed)
    assert not security.verify_password("wrong", hashed)
    assert not security.verify_password("x", "not-a-bcrypt-hash")


def test_expired_token_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    issued = security._encode(uuid.uuid4(), "access", timedelta(seconds=-5), None)
    with pytest.raises(AuthenticationError) as exc:
        security.decode_token(issued.token, "access")
    assert exc.value.code == "token_expired"


def test_wrong_token_type_rejected() -> None:
    issued = security.create_refresh_token(uuid.uuid4(), uuid.uuid4())
    with pytest.raises(AuthenticationError):
        security.decode_token(issued.token, "access")


def test_alembic_migration_matches_models(tmp_path: Path) -> None:
    url = f"sqlite+aiosqlite:///{(tmp_path / 'migrated.db').as_posix()}"
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "app" / "db" / "migrations"))
    cfg.set_main_option("sqlalchemy.url", url)
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")

    async def tables() -> set[str]:
        engine = create_async_engine(url)
        async with engine.connect() as conn:
            names = await conn.run_sync(lambda c: set(inspect(c).get_table_names()))
        await engine.dispose()
        return names

    assert {"users", "workspaces", "documents", "refresh_tokens"} <= asyncio.run(tables())
    command.downgrade(cfg, "base")


def test_app_exposes_openapi() -> None:
    schema = app.openapi()
    assert "/api/v1/auth/login" in schema["paths"]
    assert "/api/v1/workspaces/{workspace_id}/documents" in schema["paths"]

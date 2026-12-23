from __future__ import annotations

import httpx

from app.api.v1.auth import REFRESH_COOKIE
from tests.conftest import Register, bearer


async def test_register_returns_session_and_sets_httponly_cookie(client: httpx.AsyncClient) -> None:
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": "  Ada@Example.com ", "name": " Ada Lovelace ", "password": "correct-horse-battery"},
    )
    assert res.status_code == 201
    body = res.json()
    assert body["token_type"] == "bearer"
    assert body["expires_in"] > 0
    assert body["user"]["email"] == "ada@example.com"
    assert body["user"]["name"] == "Ada Lovelace"
    assert "password_hash" not in body["user"]
    set_cookie = res.headers["set-cookie"]
    assert REFRESH_COOKIE in set_cookie
    assert "HttpOnly" in set_cookie
    assert "samesite=strict" in set_cookie.lower()
    assert "Path=/api/v1/auth" in set_cookie


async def test_register_creates_default_workspace(client: httpx.AsyncClient, register: Register) -> None:
    session = await register()
    res = await client.get("/api/v1/workspaces", headers=bearer(session["access_token"]))
    assert res.status_code == 200
    items = res.json()["items"]
    assert [w["name"] for w in items] == ["My Archive"]
    assert items[0]["document_count"] == 0


async def test_duplicate_email_conflicts(client: httpx.AsyncClient, register: Register) -> None:
    await register()
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": "ADA@example.com", "name": "Other", "password": "another-password"},
    )
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "email_taken"


async def test_register_validation_uses_error_shape(client: httpx.AsyncClient) -> None:
    res = await client.post(
        "/api/v1/auth/register", json={"email": "not-an-email", "name": "", "password": "short"}
    )
    assert res.status_code == 422
    err = res.json()["error"]
    assert err["code"] == "validation_error"
    fields = {d["loc"][-1] for d in err["details"]}
    assert {"email", "name", "password"} <= fields


async def test_password_over_72_bytes_rejected(client: httpx.AsyncClient) -> None:
    res = await client.post(
        "/api/v1/auth/register", json={"email": "a@example.com", "name": "A", "password": "é" * 40}
    )
    assert res.status_code == 422


async def test_login_and_me(client: httpx.AsyncClient, register: Register) -> None:
    await register()
    client.cookies.clear()
    res = await client.post(
        "/api/v1/auth/login", json={"email": "ADA@example.com", "password": "correct-horse-battery"}
    )
    assert res.status_code == 200
    me = await client.get("/api/v1/auth/me", headers=bearer(res.json()["access_token"]))
    assert me.status_code == 200
    assert me.json()["email"] == "ada@example.com"


async def test_login_wrong_password_and_unknown_email_look_identical(
    client: httpx.AsyncClient, register: Register
) -> None:
    await register()
    wrong = await client.post(
        "/api/v1/auth/login", json={"email": "ada@example.com", "password": "nope-nope"}
    )
    unknown = await client.post(
        "/api/v1/auth/login", json={"email": "ghost@example.com", "password": "nope-nope"}
    )
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert wrong.json()["error"]["code"] == "invalid_credentials"


async def test_me_requires_valid_bearer(client: httpx.AsyncClient, register: Register) -> None:
    assert (await client.get("/api/v1/auth/me")).status_code == 401
    bad = await client.get("/api/v1/auth/me", headers=bearer("garbage"))
    assert bad.status_code == 401
    assert bad.headers["www-authenticate"] == "Bearer"


async def test_refresh_token_cannot_be_used_as_access_token(
    client: httpx.AsyncClient, register: Register
) -> None:
    await register()
    refresh = client.cookies[REFRESH_COOKIE]
    res = await client.get("/api/v1/auth/me", headers=bearer(refresh))
    assert res.status_code == 401


async def test_refresh_rotates_cookie(client: httpx.AsyncClient, register: Register) -> None:
    await register()
    first = client.cookies[REFRESH_COOKIE]
    res = await client.post("/api/v1/auth/refresh")
    assert res.status_code == 200
    second = client.cookies[REFRESH_COOKIE]
    assert second != first
    me = await client.get("/api/v1/auth/me", headers=bearer(res.json()["access_token"]))
    assert me.status_code == 200


async def test_refresh_reuse_revokes_whole_family(client: httpx.AsyncClient, register: Register) -> None:
    await register()
    stolen = client.cookies[REFRESH_COOKIE]
    assert (await client.post("/api/v1/auth/refresh")).status_code == 200
    current = client.cookies[REFRESH_COOKIE]

    client.cookies.set(REFRESH_COOKIE, stolen, path="/api/v1/auth")
    replay = await client.post("/api/v1/auth/refresh")
    assert replay.status_code == 401
    assert replay.json()["error"]["code"] == "token_reused"

    # The legitimate successor is now revoked too.
    client.cookies.clear()
    client.cookies.set(REFRESH_COOKIE, current, path="/api/v1/auth")
    assert (await client.post("/api/v1/auth/refresh")).status_code == 401


async def test_refresh_without_cookie_is_401(client: httpx.AsyncClient) -> None:
    res = await client.post("/api/v1/auth/refresh")
    assert res.status_code == 401


async def test_logout_revokes_refresh_and_clears_cookie(
    client: httpx.AsyncClient, register: Register
) -> None:
    await register()
    token = client.cookies[REFRESH_COOKIE]
    res = await client.post("/api/v1/auth/logout")
    assert res.status_code == 204
    assert REFRESH_COOKIE not in client.cookies
    client.cookies.set(REFRESH_COOKIE, token, path="/api/v1/auth")
    assert (await client.post("/api/v1/auth/refresh")).status_code == 401


async def test_logout_is_idempotent_without_session(client: httpx.AsyncClient) -> None:
    assert (await client.post("/api/v1/auth/logout")).status_code == 204
    client.cookies.set(REFRESH_COOKIE, "junk", path="/api/v1/auth")
    assert (await client.post("/api/v1/auth/logout")).status_code == 204


async def test_timestamps_are_utc_aware(client: httpx.AsyncClient, register: Register) -> None:
    session = await register()
    assert session["user"]["created_at"].endswith("Z") or session["user"]["created_at"].endswith("+00:00")

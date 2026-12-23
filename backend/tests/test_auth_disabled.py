"""Development switch that skips sign-in and acts as one local user."""

from __future__ import annotations

from collections.abc import Iterator

import httpx
import pytest
from pydantic import ValidationError

from app.core.config import Settings, get_settings


@pytest.fixture
def auth_off() -> Iterator[None]:
    settings = get_settings()
    settings.auth_disabled = True
    try:
        yield
    finally:
        settings.auth_disabled = False


@pytest.mark.usefixtures("auth_off")
async def test_requests_act_as_local_user_without_a_token(client: httpx.AsyncClient) -> None:
    me = await client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["name"] == "Hiten"
    again = await client.get("/api/v1/auth/me")
    assert again.json()["id"] == me.json()["id"]

    workspaces = await client.get("/api/v1/workspaces")
    assert [w["name"] for w in workspaces.json()["items"]] == ["My Archive"]


@pytest.mark.usefixtures("auth_off")
async def test_local_user_cannot_be_signed_into(client: httpx.AsyncClient) -> None:
    await client.get("/api/v1/auth/me")
    res = await client.post(
        "/api/v1/auth/login", json={"email": "local@documind.dev", "password": "anything-at-all"}
    )
    assert res.status_code == 401


async def test_auth_is_required_when_switch_is_off(client: httpx.AsyncClient) -> None:
    assert (await client.get("/api/v1/auth/me")).status_code == 401


def test_switch_refused_in_production() -> None:
    with pytest.raises(ValidationError, match="AUTH_DISABLED"):
        Settings(environment="production", auth_disabled=True)  # type: ignore[call-arg]

"""Per-user isolation: user A must never see or probe user B's workspaces or documents."""

from __future__ import annotations

import uuid

import httpx

from app.db.models import Document
from app.db.session import get_session_factory
from tests.conftest import Register, bearer


async def _workspace_id(client: httpx.AsyncClient, token: str) -> str:
    res = await client.get("/api/v1/workspaces", headers=bearer(token))
    return str(res.json()["items"][0]["id"])


async def test_user_cannot_read_another_users_documents(
    client: httpx.AsyncClient, register: Register
) -> None:
    alice = await register(email="alice@example.com", name="Alice")
    bob = await register(email="bob@example.com", name="Bob")
    alice_ws = await _workspace_id(client, alice["access_token"])

    async with get_session_factory()() as db:
        db.add(Document(workspace_id=uuid.UUID(alice_ws), filename="secret.pdf", sha256="a" * 64))
        await db.commit()

    own = await client.get(f"/api/v1/workspaces/{alice_ws}/documents", headers=bearer(alice["access_token"]))
    assert own.status_code == 200
    assert [d["filename"] for d in own.json()["items"]] == ["secret.pdf"]

    other = await client.get(f"/api/v1/workspaces/{alice_ws}/documents", headers=bearer(bob["access_token"]))
    assert other.status_code == 404
    assert other.json()["error"]["code"] == "not_found"


async def test_foreign_and_missing_workspaces_are_indistinguishable(
    client: httpx.AsyncClient, register: Register
) -> None:
    alice = await register(email="alice@example.com", name="Alice")
    bob = await register(email="bob@example.com", name="Bob")
    alice_ws = await _workspace_id(client, alice["access_token"])

    foreign = await client.get(
        f"/api/v1/workspaces/{alice_ws}/documents", headers=bearer(bob["access_token"])
    )
    missing = await client.get(
        f"/api/v1/workspaces/{uuid.uuid4()}/documents", headers=bearer(bob["access_token"])
    )
    assert foreign.status_code == missing.status_code == 404
    assert foreign.json() == missing.json()


async def test_workspace_list_only_contains_own(client: httpx.AsyncClient, register: Register) -> None:
    alice = await register(email="alice@example.com", name="Alice")
    bob = await register(email="bob@example.com", name="Bob")
    res = await client.post(
        "/api/v1/workspaces", json={"name": "Vendors"}, headers=bearer(alice["access_token"])
    )
    assert res.status_code == 201

    alice_names = [
        w["name"]
        for w in (await client.get("/api/v1/workspaces", headers=bearer(alice["access_token"]))).json()[
            "items"
        ]
    ]
    bob_names = [
        w["name"]
        for w in (await client.get("/api/v1/workspaces", headers=bearer(bob["access_token"]))).json()["items"]
    ]
    assert alice_names == ["My Archive", "Vendors"]
    assert bob_names == ["My Archive"]


async def test_documents_require_auth(client: httpx.AsyncClient) -> None:
    res = await client.get(f"/api/v1/workspaces/{uuid.uuid4()}/documents")
    assert res.status_code == 401


async def test_document_count_reflects_workspace(client: httpx.AsyncClient, register: Register) -> None:
    alice = await register(email="alice@example.com", name="Alice")
    ws = await _workspace_id(client, alice["access_token"])
    async with get_session_factory()() as db:
        for i in range(3):
            db.add(Document(workspace_id=uuid.UUID(ws), filename=f"f{i}.pdf", sha256=str(i) * 64))
        await db.commit()
    items = (await client.get("/api/v1/workspaces", headers=bearer(alice["access_token"]))).json()["items"]
    assert items[0]["document_count"] == 3

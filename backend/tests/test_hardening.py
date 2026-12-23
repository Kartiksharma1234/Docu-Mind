"""Phase 9 hardening: upload refusals, body-size guard, security headers and per-user rate limits."""

from __future__ import annotations

import httpx
import pymupdf
import pytest
from fastapi import FastAPI

from app.core.config import get_settings
from app.core.middleware import SecurityMiddleware
from app.core.rate_limit import limiter
from app.services.parsing import image_size
from tests.conftest import Register, bearer


async def _ws(client: httpx.AsyncClient, token: str) -> str:
    return str((await client.get("/api/v1/workspaces", headers=bearer(token))).json()["items"][0]["id"])


async def _post_file(
    client: httpx.AsyncClient, token: str, ws: str, name: str, data: bytes, mime: str = "application/pdf"
) -> httpx.Response:
    return await client.post(
        f"/api/v1/workspaces/{ws}/documents", files={"file": (name, data, mime)}, headers=bearer(token)
    )


def _pdf(pages: int, password: str | None = None) -> bytes:
    doc = pymupdf.open()
    for i in range(pages):
        doc.new_page().insert_text((72, 72), f"Page {i + 1}")
    if password:
        out: bytes = doc.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw=password, user_pw=password)
    else:
        out = doc.tobytes()
    doc.close()
    return out


def _png_header(width: int, height: int) -> bytes:
    """Just enough PNG to claim a size: the signature and an IHDR chunk, no pixel data."""
    ihdr = width.to_bytes(4, "big") + height.to_bytes(4, "big") + b"\x08\x02\x00\x00\x00"
    return b"\x89PNG\r\n\x1a\n" + len(ihdr).to_bytes(4, "big") + b"IHDR" + ihdr + b"\x00\x00\x00\x00"


# ------------------------------------------------------------------ uploads


async def test_unreadable_and_locked_pdfs_are_refused_at_upload(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)

    broken = await _post_file(client, token, ws, "broken.pdf", b"%PDF-1.7\n this is not really a pdf")
    assert broken.status_code == 415
    assert "couldn't be read as a PDF" in broken.json()["error"]["message"]

    locked = await _post_file(client, token, ws, "locked.pdf", _pdf(1, password="s3cret"))
    assert locked.status_code == 415
    assert "password-protected" in locked.json()["error"]["message"]

    # Nothing refused was stored or queued.
    docs = (await client.get(f"/api/v1/workspaces/{ws}/documents", headers=bearer(token))).json()
    assert docs["items"] == []


async def test_page_and_pixel_limits(
    client: httpx.AsyncClient, register: Register, monkeypatch: pytest.MonkeyPatch
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    monkeypatch.setattr(get_settings(), "max_pages", 3)
    monkeypatch.setattr(get_settings(), "max_image_megapixels", 10)

    long = await _post_file(client, token, ws, "long.pdf", _pdf(4))
    assert long.status_code == 413 and "4 pages" in long.json()["error"]["message"]
    assert (await _post_file(client, token, ws, "ok.pdf", _pdf(3))).status_code == 201

    # A tiny file claiming 20,000 × 20,000 pixels would need gigabytes once decoded.
    bomb = await _post_file(client, token, ws, "bomb.png", _png_header(20_000, 20_000), "image/png")
    assert bomb.status_code == 413 and "400 megapixels" in bomb.json()["error"]["message"]


def test_image_size_is_read_from_the_header() -> None:
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 123, 45), False)
    pix.clear_with(255)
    assert image_size(pix.tobytes("png")) == (123, 45)
    assert image_size(pix.tobytes("jpeg")) == (123, 45)
    assert image_size(b"\xff\xd8\xff\xe0 truncated") is None


# ------------------------------------------------------------------ transport


async def test_oversized_bodies_are_refused_before_they_are_read() -> None:
    inner = FastAPI()

    @inner.post("/echo")
    async def echo() -> dict[str, bool]:
        return {"ok": True}

    app = SecurityMiddleware(inner, max_body_bytes=100)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        assert (await c.post("/echo", content=b"x" * 50)).status_code == 200
        big = await c.post("/echo", content=b"x" * 101)
    assert big.status_code == 413 and big.json()["error"]["code"] == "payload_too_large"


async def test_every_response_carries_security_headers(client: httpx.AsyncClient) -> None:
    for path in ("/health", "/api/v1/auth/me"):  # a success and an error
        res = await client.get(path)
        assert res.headers["x-content-type-options"] == "nosniff"
        assert res.headers["x-frame-options"] == "DENY"
        assert res.headers["referrer-policy"] == "no-referrer"


# ------------------------------------------------------------------ rate limits


async def test_expensive_routes_are_rate_limited_per_user(
    client: httpx.AsyncClient, register: Register, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "heavy_rate_limit", "2/minute")
    monkeypatch.setattr(limiter, "enabled", True)
    limiter.reset()
    try:
        ada = (await register())["access_token"]
        bob = (await register(email="bob@example.com", name="Bob"))["access_token"]
        ws_ada, ws_bob = await _ws(client, ada), await _ws(client, bob)
        spec = {"target_marks": 10}

        def build(ws: str, token: str):  # type: ignore[no-untyped-def]
            return client.post(f"/api/v1/workspaces/{ws}/paper", json=spec, headers=bearer(token))

        assert [(await build(ws_ada, ada)).status_code for _ in range(2)] == [200, 200]
        third = await build(ws_ada, ada)
        assert third.status_code == 429 and third.json()["error"]["code"] == "rate_limited"
        # Another user behind the same address has their own allowance.
        assert (await build(ws_bob, bob)).status_code == 200
    finally:
        limiter.reset()

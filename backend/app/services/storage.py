"""Content-addressed file storage for uploaded originals.

Files are stored by SHA-256 (so the same bytes are stored once) under `STORAGE_DIR`. The stored
name is never derived from the user's filename, which keeps path tricks out of the filesystem.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

from app.core.config import get_settings
from app.services.word import DOCX_MIME, is_docx

_EXT = {"application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg", DOCX_MIME: ".docx"}


def storage_root() -> Path:
    root = Path(get_settings().storage_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def sniff_mime(data: bytes) -> str | None:
    """Identify the file by its magic bytes, never by its extension or the client's claim."""
    if data.startswith(b"%PDF-"):
        return "application/pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if is_docx(data):
        return DOCX_MIME
    return None


def sha256_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def save(data: bytes, sha256: str, mime_type: str) -> str:
    """Write the bytes (if not already stored) and return the storage key."""
    key = f"{sha256[:2]}/{sha256}{_EXT[mime_type]}"
    path = storage_root() / key
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + ".part")
        tmp.write_bytes(data)
        tmp.replace(path)
    return key


def rendered_path(key: str) -> Path:
    """Where the PDF rendering of a Word original is cached (`<key>.pdf`)."""
    return path_for(key + ".pdf")


def path_for(key: str) -> Path:
    root = storage_root()
    path = (root / key).resolve()
    if root not in path.parents:
        raise ValueError("Storage key escapes the storage root.")
    return path

"""Print the OpenAPI schema as JSON (used to generate the typed frontend client).

Usage (from backend/):  python -m scripts.export_openapi > ../frontend/openapi.json
"""

from __future__ import annotations

import json
import os
import secrets
import sys

# Schema export needs no real database or secret; use throwaway values that are never persisted.
os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///:memory:")
os.environ.setdefault("JWT_SECRET", secrets.token_urlsafe(48))

from app.main import create_app


def main() -> None:
    json.dump(create_app().openapi(), sys.stdout, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()

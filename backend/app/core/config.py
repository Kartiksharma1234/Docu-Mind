"""Application settings, loaded exclusively from environment variables (or a `.env` file)."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed runtime configuration. Secrets have no defaults and must come from the environment."""

    model_config = SettingsConfigDict(env_file=(".env", "../.env"), env_file_encoding="utf-8", extra="ignore")

    app_name: str = "DocuMind AI"
    environment: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"

    database_url: str
    jwt_secret: SecretStr = Field(min_length=32)
    jwt_algorithm: Literal["HS256", "HS384", "HS512"] = "HS256"
    access_token_ttl_minutes: int = Field(default=15, ge=1, le=120)
    refresh_token_ttl_days: int = Field(default=14, ge=1, le=90)
    bcrypt_rounds: int = Field(default=12, ge=4, le=16)

    cookie_secure: bool = False
    cors_origins: str = "http://localhost:5173"

    rate_limit_enabled: bool = True
    rate_limit_storage_uri: str = "memory://"
    auth_rate_limit: str = "10/minute"
    # Per signed-in user: routes that call the language model, and routes that do heavy local work.
    ai_rate_limit: str = "20/minute"
    heavy_rate_limit: str = "60/minute"

    # Ingestion
    storage_dir: str = "storage"
    demo_data_dir: str = "../demo-data"
    max_upload_mb: int = Field(default=50, ge=1, le=500)
    max_pages: int = Field(default=500, ge=1, le=5000)
    max_image_megapixels: int = Field(default=40, ge=1, le=400)
    ingest_worker_enabled: bool = True
    ingest_poll_seconds: float = Field(default=1.0, gt=0)

    # Retrieval (local, no API key needed)
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    model_cache_dir: str = "models"
    embeddings_enabled: bool = True

    # No language model and no API key: every feature runs locally. (Old GROQ_* lines in .env are ignored.)

    # Development only: skip sign-in and act as a single local user. Refused in production.
    auth_disabled: bool = False
    local_user_name: str = "Hiten"
    local_user_email: str = "local@documind.dev"

    @model_validator(mode="after")
    def _auth_never_disabled_in_production(self) -> Settings:
        if self.auth_disabled and self.environment == "production":
            raise ValueError("AUTH_DISABLED=true is not allowed when ENVIRONMENT=production.")
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        """CORS origins parsed from the comma-separated `CORS_ORIGINS` value."""
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    """Return the process-wide settings instance."""
    return Settings()

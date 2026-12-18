"""Application configuration loaded from environment variables with safe defaults."""

from __future__ import annotations

import os
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = BASE_DIR / "erp_pos.db"


def _normalize_database_url(raw_url: str) -> str:
    if raw_url.startswith("postgres://"):
        return "postgresql+psycopg://" + raw_url[len("postgres://") :]
    if raw_url.startswith("postgresql://"):
        return "postgresql+psycopg://" + raw_url[len("postgresql://") :]
    return raw_url


_RAW_DB_URL: str = (
    os.getenv("ERP_DATABASE_URL")
    or os.getenv("DATABASE_URL")
    or f"sqlite:///{DEFAULT_DB_PATH.as_posix()}"
)
DATABASE_URL: str = _normalize_database_url(_RAW_DB_URL.strip())
AUTH_SECRET: str = os.getenv("ERP_AUTH_SECRET", "pos-erp-retail-secret-key-change-in-prod-2026")
TOKEN_TTL_SECONDS: int = int(os.getenv("ERP_TOKEN_TTL_SECONDS", "43200"))  # 12 hours
FRONTEND_DIR: Path = BASE_DIR / "frontend"

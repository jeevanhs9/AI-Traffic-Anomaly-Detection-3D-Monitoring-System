"""Backend environment settings."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv


PROJECT_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(PROJECT_ROOT / ".env")


def database_url() -> str | None:
    """Return the configured SQLAlchemy PostgreSQL URL without embedding credentials."""
    value = os.getenv("DATABASE_URL", "").strip()
    return value or None


def demo_mode() -> bool:
    """Keep the project runnable locally unless production mode is requested."""
    return os.getenv("DEMO_MODE", "true").strip().lower() in {"1", "true", "yes", "on"}


def demo_database_path() -> Path:
    """Return the local SQLite path used by the no-PostgreSQL demo backend."""
    configured = os.getenv("DEMO_DATABASE_PATH", "").strip()
    return Path(configured).expanduser() if configured else PROJECT_ROOT / "data" / "traffic-demo.sqlite3"

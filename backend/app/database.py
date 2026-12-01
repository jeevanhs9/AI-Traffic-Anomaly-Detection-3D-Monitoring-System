"""Lazy synchronous SQLAlchemy database sessions for FastAPI worker threads."""

from __future__ import annotations

from functools import lru_cache
from collections.abc import Generator

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from backend.app.settings import database_url


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    """Create one pooled engine per API process; migrations create the schema separately."""
    url = database_url()
    if not url:
        raise RuntimeError("DATABASE_URL is not configured. Copy .env.example to .env and set it first.")
    return create_engine(
        url,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=10,
        pool_recycle=1800,
    )


@lru_cache(maxsize=1)
def get_session_factory() -> sessionmaker[Session]:
    return sessionmaker(bind=get_engine(), autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    """Yield a request-scoped session and return a clear 503 if DB settings are absent."""
    try:
        factory = get_session_factory()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    session = factory()
    try:
        yield session
    finally:
        session.close()


def dispose_engine() -> None:
    """Close pooled connections during application shutdown, if initialized."""
    if get_engine.cache_info().currsize:
        get_engine().dispose()
        get_engine.cache_clear()
        get_session_factory.cache_clear()

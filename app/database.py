"""Database engine, session factory, and strict ACID transaction context manager."""

from __future__ import annotations

from contextlib import contextmanager
from typing import Generator

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import DATABASE_URL


class Base(DeclarativeBase):
    """Base declarative class for all ERP/POS ORM models."""


def _build_engine(url: str):
    is_sqlite = url.startswith("sqlite")
    connect_args = {"check_same_thread": False, "timeout": 30} if is_sqlite else {}
    eng = create_engine(
        url,
        connect_args=connect_args,
        future=True,
        pool_pre_ping=True,
    )
    if is_sqlite:
        @event.listens_for(eng, "connect")
        def _set_sqlite_pragmas(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys = ON")
            cursor.execute("PRAGMA journal_mode = WAL")
            cursor.execute("PRAGMA synchronous = NORMAL")
            cursor.execute("PRAGMA busy_timeout = 5000")
            cursor.close()
    return eng


engine = _build_engine(DATABASE_URL)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a SQLAlchemy session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@contextmanager
def atomic_transaction(db: Session) -> Generator[Session, None, None]:
    """
    Execute a block inside a strict ACID transaction.

    Uses an explicit depth counter on ``db.info`` instead of ``db.in_transaction()``
    because SQLAlchemy 2.0 begins an implicit transaction on prior ``SELECT`` queries
    (such as ``get_current_user``), which would otherwise skip ``db.commit()``.
    """
    depth = db.info.get("_atomic_depth", 0)
    if depth > 0:
        db.info["_atomic_depth"] = depth + 1
        try:
            with db.begin_nested():
                yield db
        finally:
            db.info["_atomic_depth"] = depth
        return

    is_sqlite = db.bind is not None and db.bind.dialect.name == "sqlite"
    if is_sqlite and db.in_transaction():
        db.rollback()

    db.info["_atomic_depth"] = 1
    try:
        if is_sqlite:
            db.execute(text("BEGIN IMMEDIATE"))
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.info["_atomic_depth"] = 0

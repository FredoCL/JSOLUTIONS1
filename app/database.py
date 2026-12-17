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

    On SQLite, uses BEGIN IMMEDIATE when starting a new transaction so concurrent
    stock, average cost, order, reception, or sale writes serialize cleanly
    without SQLITE_BUSY write-upgrade deadlocks.
    """
    is_sqlite = db.bind is not None and db.bind.dialect.name == "sqlite"
    if db.in_transaction():
        # Already inside an outer transaction: use a SAVEPOINT (nested transaction).
        with db.begin_nested():
            yield db
        return

    try:
        if is_sqlite:
            db.execute(text("BEGIN IMMEDIATE"))
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise

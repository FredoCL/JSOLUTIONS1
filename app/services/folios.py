"""Sequential folio generators executed inside ACID transactions."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import KardexMovement, PurchaseOrder, Reception, Sale


def next_folio(db: Session, model, column, prefix: str) -> str:
    year = datetime.now(timezone.utc).year
    pattern = f"{prefix}-{year}-%"
    latest = db.scalar(
        select(func.max(column)).where(column.like(pattern))
    )
    if not latest:
        seq = 1
    else:
        try:
            seq = int(str(latest).rsplit("-", 1)[-1]) + 1
        except ValueError:
            seq = 1
    return f"{prefix}-{year}-{seq:04d}"


def next_order_number(db: Session) -> str:
    return next_folio(db, PurchaseOrder, PurchaseOrder.order_number, "PED")


def next_reception_folio(db: Session) -> str:
    return next_folio(db, Reception, Reception.reception_folio, "REC")


def next_entry_folio(db: Session) -> str:
    return next_folio(db, Reception, Reception.entry_folio, "ENT")


def next_sale_folio(db: Session) -> str:
    return next_folio(db, Sale, Sale.sale_folio, "VTA")


def next_kardex_folio(db: Session, prefix: str) -> str:
    return next_folio(db, KardexMovement, KardexMovement.reference_folio, prefix)

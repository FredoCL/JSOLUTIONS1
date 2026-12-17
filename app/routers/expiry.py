"""Expiry (next 60 days) and Shrinkage (Mermas) control endpoints."""

from __future__ import annotations

from datetime import date, datetime, time, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.database import atomic_transaction, get_db
from app.models import Branch, ExpiryShrinkageLog, Product, UserBranchAssignment
from app.schemas import ExpiryShrinkageCreateRequest
from app.security import AuthenticatedUser, require_permission
from app.services.tax_engine import r2, r3, r4

router = APIRouter(prefix="/api/expiry-shrinkage", tags=["Expiry & Shrinkage"])


def _serialize(row: ExpiryShrinkageLog) -> dict:
    return {
        "id": row.id,
        "folio": row.folio,
        "branch_id": row.branch_id,
        "branch_code": row.branch.code if row.branch else "",
        "branch_name": row.branch.name if row.branch else "",
        "user_id": row.user_id,
        "user_name": row.user_name,
        "product_id": row.product_id,
        "sku_primary": row.product.sku_primary if row.product else "",
        "description": row.product.description if row.product else "",
        "presentation": row.product.presentation if row.product else "",
        "status": row.status,
        "qty": float(r3(row.qty)),
        "expiration_date": row.expiration_date.isoformat() if row.expiration_date else None,
        "days_remaining": row.days_remaining,
        "unit_cost": float(r4(row.unit_cost)),
        "total_amount": float(r2(row.total_amount)),
        "reason": row.reason,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


@router.get("")
def list_expiry_shrinkage(
    branch_id: int | None = None,
    status_filter: str | None = None,
    q: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = 300,
    _: AuthenticatedUser = Depends(require_permission("kardex.adjust")),
    db: Session = Depends(get_db),
):
    stmt = (
        select(ExpiryShrinkageLog)
        .options(
            joinedload(ExpiryShrinkageLog.branch),
            joinedload(ExpiryShrinkageLog.product),
        )
        .order_by(ExpiryShrinkageLog.created_at.desc(), ExpiryShrinkageLog.id.desc())
    )
    if branch_id:
        stmt = stmt.where(ExpiryShrinkageLog.branch_id == branch_id)
    if status_filter and status_filter.strip():
        stmt = stmt.where(ExpiryShrinkageLog.status == status_filter.strip().upper())
    if date_from:
        stmt = stmt.where(
            ExpiryShrinkageLog.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc)
        )
    if date_to:
        stmt = stmt.where(
            ExpiryShrinkageLog.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc)
        )
    if q and q.strip():
        like_q = f"%{q.strip()}%"
        stmt = stmt.join(ExpiryShrinkageLog.product).where(
            or_(
                ExpiryShrinkageLog.folio.ilike(like_q),
                ExpiryShrinkageLog.user_name.ilike(like_q),
                ExpiryShrinkageLog.reason.ilike(like_q),
                Product.sku_primary.ilike(like_q),
                Product.description.ilike(like_q),
            )
        )
    rows = db.scalars(stmt.limit(min(max(limit, 1), 1000))).unique().all()
    return [_serialize(r) for r in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_expiry_shrinkage(
    payload: ExpiryShrinkageCreateRequest,
    user: AuthenticatedUser = Depends(require_permission("kardex.adjust")),
    db: Session = Depends(get_db),
):
    if payload.status == "PROXIMO" and payload.expiration_date is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="La fecha de caducidad es obligatoria cuando el estatus es PROXIMO",
        )

    with atomic_transaction(db):
        target_branch_id = payload.branch_id
        if user.role_code not in ("ADMIN", "PURCHASING_MANAGER"):
            assigned = db.scalar(
                select(UserBranchAssignment.branch_id).where(UserBranchAssignment.user_id == user.id).limit(1)
            )
            if assigned:
                target_branch_id = assigned

        branch = db.get(Branch, target_branch_id)
        if not branch:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sucursal no encontrada")

        prod = db.get(Product, payload.product_id)
        if not prod:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")

        unit_cost = r4(payload.unit_cost if payload.unit_cost is not None else prod.avg_cost)
        qty = r3(payload.qty)
        total_amount = r2(qty * Decimal(str(unit_cost)))

        days_rem: int | None = None
        if payload.expiration_date is not None:
            days_rem = (payload.expiration_date - date.today()).days

        seq = (db.scalar(select(func.count(ExpiryShrinkageLog.id))) or 0) + 1
        folio = f"CADMER-{branch.code}-{date.today().strftime('%Y%m%d')}-{seq:04d}"

        row = ExpiryShrinkageLog(
            folio=folio,
            branch_id=branch.id,
            user_id=user.id,
            user_name=user.full_name,
            product_id=prod.id,
            status=payload.status,
            qty=qty,
            expiration_date=payload.expiration_date,
            days_remaining=days_rem,
            unit_cost=unit_cost,
            total_amount=total_amount,
            reason=payload.reason.strip(),
        )
        db.add(row)
        db.flush()

    created = db.scalar(
        select(ExpiryShrinkageLog)
        .options(joinedload(ExpiryShrinkageLog.branch), joinedload(ExpiryShrinkageLog.product))
        .where(ExpiryShrinkageLog.id == row.id)
    )
    return _serialize(created)

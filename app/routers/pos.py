"""POS checkout, receipts/tickets, and customer returns endpoints."""

from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.database import atomic_transaction, get_db
from app.models import CashierShift, Sale, User
from app.schemas import SaleCreateRequest, SaleReturnCreateRequest, ShiftCloseRequest, ShiftOpenRequest
from app.security import AuthenticatedUser, require_permission, verify_password
from app.services import pos_service
from app.services.tax_engine import r2

router = APIRouter(prefix="/api", tags=["POS Sales & Returns"])


@router.get("/sales")
def list_sales(
    folio: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    _: AuthenticatedUser = Depends(require_permission("pos.sales.read")),
    db: Session = Depends(get_db),
):
    return pos_service.list_sales(db, folio=folio, date_from=date_from, date_to=date_to)


@router.get("/sales/{sale_id}")
def get_sale(
    sale_id: int,
    _: AuthenticatedUser = Depends(require_permission("pos.sales.read")),
    db: Session = Depends(get_db),
):
    return pos_service.get_sale(db, sale_id)


@router.post("/sales", status_code=status.HTTP_201_CREATED)
def create_sale(
    payload: SaleCreateRequest,
    user: AuthenticatedUser = Depends(require_permission("pos.sell")),
    db: Session = Depends(get_db),
):
    return pos_service.create_sale(db, payload, user)


@router.post("/sales/{sale_id}/return")
def create_sale_return(
    sale_id: int,
    payload: SaleReturnCreateRequest,
    user: AuthenticatedUser = Depends(require_permission("pos.return")),
    db: Session = Depends(get_db),
):
    return pos_service.create_sale_return(db, sale_id, payload, user)


def _serialize_shift(s: CashierShift) -> dict:
    return {
        "id": s.id,
        "cashier_id": s.cashier_id,
        "cashier_name": s.cashier_name,
        "authorized_by": s.authorized_by,
        "authorized_by_name": s.authorized_by_name,
        "opening_cash": float(r2(s.opening_cash)),
        "base_liquidated": s.base_liquidated,
        "status": s.status,
        "cash_total": float(r2(s.cash_total)),
        "card_total": float(r2(s.card_total)),
        "transfer_total": float(r2(s.transfer_total)),
        "recharge_total": float(r2(s.recharge_total)),
        "voucher_total": float(r2(s.voucher_total)),
        "mixed_total": float(r2(s.mixed_total)),
        "grand_total": float(r2(s.grand_total)),
        "notes": s.notes,
        "opened_at": s.opened_at.isoformat() if s.opened_at else None,
        "closed_at": s.closed_at.isoformat() if s.closed_at else None,
    }


@router.get("/shifts/current")
def get_current_shift(
    user: AuthenticatedUser = Depends(require_permission("pos.sell")),
    db: Session = Depends(get_db),
):
    s = db.scalar(
        select(CashierShift)
        .where(CashierShift.cashier_id == user.id, CashierShift.status == "OPEN")
        .order_by(CashierShift.opened_at.desc())
    )
    return _serialize_shift(s) if s else None


@router.post("/shifts/open", status_code=status.HTTP_201_CREATED)
def open_shift(
    payload: ShiftOpenRequest,
    user: AuthenticatedUser = Depends(require_permission("pos.sell")),
    db: Session = Depends(get_db),
):
    mgr = db.scalar(
        select(User).options(joinedload(User.role)).where(User.username == payload.manager_username.strip().lower())
    )
    if not mgr or not mgr.is_active or not verify_password(payload.manager_password, mgr.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Credenciales de gerente inválidas")
    if mgr.role.code not in ("ADMIN", "GERENTE_TIENDA", "SUBGERENTE_TIENDA", "GERENTE_ZONA", "PURCHASING_MANAGER"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="El usuario no tiene perfil gerencial para autorizar base")

    with atomic_transaction(db):
        existing = db.scalar(
            select(CashierShift).where(CashierShift.cashier_id == user.id, CashierShift.status == "OPEN")
        )
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Ya tienes un turno abierto")
        s = CashierShift(
            cashier_id=user.id,
            cashier_name=user.full_name,
            authorized_by=mgr.id,
            authorized_by_name=mgr.full_name,
            opening_cash=r2(payload.opening_cash),
            base_liquidated=False,
            status="OPEN",
        )
        db.add(s)
        db.flush()
    return _serialize_shift(s)


@router.get("/shifts")
def list_shifts(
    _: AuthenticatedUser = Depends(require_permission("pos.sales.read")),
    db: Session = Depends(get_db),
):
    rows = db.scalars(select(CashierShift).order_by(CashierShift.opened_at.desc()).limit(100)).all()
    return [_serialize_shift(s) for s in rows]


@router.post("/shifts/{shift_id}/liquidate-base")
def liquidate_shift_base(
    shift_id: int,
    _: AuthenticatedUser = Depends(require_permission("pos.sales.read")),
    db: Session = Depends(get_db),
):
    with atomic_transaction(db):
        s = db.get(CashierShift, shift_id)
        if not s:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Turno no encontrado")
        if s.status != "OPEN":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="El turno ya está cerrado")
        s.base_liquidated = True
        db.flush()
    return _serialize_shift(s)


@router.post("/shifts/{shift_id}/close")
def close_shift(
    shift_id: int,
    payload: ShiftCloseRequest | None = None,
    _: AuthenticatedUser = Depends(require_permission("pos.sales.read")),
    db: Session = Depends(get_db),
):
    with atomic_transaction(db):
        s = db.get(CashierShift, shift_id)
        if not s:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Turno no encontrado")
        if s.status != "OPEN":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="El turno ya está cerrado")
        if not s.base_liquidated:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Primero debes liquidar la base en efectivo antes de realizar el corte de caja.",
            )

        sales = db.scalars(
            select(Sale).where(Sale.cashier_id == s.cashier_id, Sale.created_at >= s.opened_at)
        ).all()

        totals = {"CASH": Decimal("0.00"), "CARD": Decimal("0.00"), "TRANSFER": Decimal("0.00"), "RECHARGE": Decimal("0.00"), "VOUCHER": Decimal("0.00"), "MIXED": Decimal("0.00")}
        for sale in sales:
            pm = sale.payment_method if sale.payment_method in totals else "CASH"
            totals[pm] += Decimal(str(sale.grand_total))

        s.cash_total = r2(totals["CASH"])
        s.card_total = r2(totals["CARD"])
        s.transfer_total = r2(totals["TRANSFER"])
        s.recharge_total = r2(totals["RECHARGE"])
        s.voucher_total = r2(totals["VOUCHER"])
        s.mixed_total = r2(totals["MIXED"])
        s.grand_total = r2(sum(totals.values(), Decimal("0.00")))
        s.notes = (payload.notes.strip() if payload else "")
        s.status = "CLOSED"
        s.closed_at = datetime.now(timezone.utc)
        db.flush()
    return _serialize_shift(s)

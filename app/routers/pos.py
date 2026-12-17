"""POS checkout, receipts/tickets, and customer returns endpoints."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import SaleCreateRequest, SaleReturnCreateRequest
from app.security import AuthenticatedUser, require_permission
from app.services import pos_service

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

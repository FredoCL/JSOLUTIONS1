"""Purchasing Flow endpoints: Purchase Orders -> Receptions -> Entries."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import PurchaseOrderCreateRequest, ReceptionCreateRequest
from app.security import AuthenticatedUser, require_permission
from app.services import purchasing_service

router = APIRouter(prefix="/api", tags=["Purchasing Flow"])


@router.get("/purchase-orders")
def list_purchase_orders(
    supplier_id: int | None = None,
    status_filter: str | None = None,
    order_number: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    _: AuthenticatedUser = Depends(require_permission("purchase_orders.read")),
    db: Session = Depends(get_db),
):
    return purchasing_service.list_purchase_orders(
        db,
        supplier_id=supplier_id,
        status_filter=status_filter,
        order_number=order_number,
        date_from=date_from,
        date_to=date_to,
    )


@router.get("/purchase-orders/{po_id}")
def get_purchase_order(
    po_id: int,
    _: AuthenticatedUser = Depends(require_permission("purchase_orders.read")),
    db: Session = Depends(get_db),
):
    return purchasing_service.get_purchase_order(db, po_id)


@router.post("/purchase-orders", status_code=status.HTTP_201_CREATED)
def create_purchase_order(
    payload: PurchaseOrderCreateRequest,
    user: AuthenticatedUser = Depends(require_permission("purchase_orders.write")),
    db: Session = Depends(get_db),
):
    return purchasing_service.create_purchase_order(db, payload, user)


@router.post("/purchase-orders/{po_id}/cancel")
def cancel_purchase_order(
    po_id: int,
    _: AuthenticatedUser = Depends(require_permission("purchase_orders.cancel")),
    db: Session = Depends(get_db),
):
    return purchasing_service.cancel_purchase_order(db, po_id)


@router.post("/receptions", status_code=status.HTTP_201_CREATED)
def create_reception(
    payload: ReceptionCreateRequest,
    user: AuthenticatedUser = Depends(require_permission("receptions.write")),
    db: Session = Depends(get_db),
):
    return purchasing_service.create_reception(db, payload, user)


@router.post("/receptions/{reception_id}/confirm")
def confirm_preliminary_reception(
    reception_id: int,
    user: AuthenticatedUser = Depends(require_permission("receptions.write")),
    db: Session = Depends(get_db),
):
    return purchasing_service.confirm_preliminary_reception(db, reception_id, user)


@router.get("/receptions/{reception_id}")
def get_reception(
    reception_id: int,
    _: AuthenticatedUser = Depends(require_permission("entries.read")),
    db: Session = Depends(get_db),
):
    return purchasing_service.get_reception(db, reception_id)


@router.get("/entries")
def list_entries(
    supplier_id: int | None = None,
    order_number: str | None = None,
    invoice_number: str | None = None,
    product_query: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    _: AuthenticatedUser = Depends(require_permission("entries.read")),
    db: Session = Depends(get_db),
):
    return purchasing_service.list_entries(
        db,
        supplier_id=supplier_id,
        order_number=order_number,
        invoice_number=invoice_number,
        product_query=product_query,
        date_from=date_from,
        date_to=date_to,
    )

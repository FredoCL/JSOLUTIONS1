"""Universal Kardex, advanced multi-code search, complete product report, and inventory adjustments."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import InventoryMovementCreateRequest
from app.security import AuthenticatedUser, require_permission
from app.services import kardex_service

router = APIRouter(prefix="/api/kardex", tags=["Kardex & Product Report"])


@router.get("/search-products")
def search_products(
    q: str = "",
    include_inactive_codes: bool = True,
    _: AuthenticatedUser = Depends(require_permission("catalog.read")),
    db: Session = Depends(get_db),
):
    return kardex_service.search_products(db, query=q, include_inactive_codes=include_inactive_codes)


@router.get("/products/{product_id}/report")
def get_product_report(
    product_id: int,
    date_from: date | None = None,
    date_to: date | None = None,
    movement_type: str | None = None,
    _: AuthenticatedUser = Depends(require_permission("kardex.read")),
    db: Session = Depends(get_db),
):
    return kardex_service.get_product_full_report(
        db,
        product_id=product_id,
        date_from=date_from,
        date_to=date_to,
        movement_type=movement_type,
    )


@router.get("/movements")
def list_kardex_movements(
    product_id: int | None = None,
    q: str | None = None,
    movement_type: str | None = None,
    folio: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = 200,
    _: AuthenticatedUser = Depends(require_permission("kardex.read")),
    db: Session = Depends(get_db),
):
    return kardex_service.list_kardex(
        db,
        product_id=product_id,
        q=q,
        movement_type=movement_type,
        folio=folio,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
    )


@router.post("/movements", status_code=status.HTTP_201_CREATED)
def create_inventory_movement(
    payload: InventoryMovementCreateRequest,
    user: AuthenticatedUser = Depends(require_permission("kardex.adjust")),
    db: Session = Depends(get_db),
):
    return kardex_service.create_inventory_movement(db, payload, user)


@router.get("/integrity")
def verify_integrity(
    _: AuthenticatedUser = Depends(require_permission("kardex.read")),
    db: Session = Depends(get_db),
):
    return kardex_service.verify_kardex_integrity(db)

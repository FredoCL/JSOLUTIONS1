"""Catalog, suppliers, multi-code management, and bulk/individual pricing endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import (
    BulkPriceUpdateRequest,
    BulkProductCreateRequest,
    ProductCodeInput,
    ProductCreateRequest,
    ProductUpdateRequest,
    SupplierActionRequest,
    SupplierCreateRequest,
    SupplierUpdateRequest,
)
from app.security import AuthenticatedUser, require_permission
from app.services import catalog_service

router = APIRouter(prefix="/api", tags=["Catalog & Purchasing Manager"])


@router.get("/branches")
def list_branches(
    _: AuthenticatedUser = Depends(require_permission("catalog.read")),
    db: Session = Depends(get_db),
):
    from app.models import Branch
    from sqlalchemy import select
    rows = db.scalars(select(Branch).order_by(Branch.id.asc())).all()
    return [
        {"id": b.id, "code": b.code, "name": b.name, "address": b.address, "is_active": b.is_active}
        for b in rows
    ]


@router.get("/suppliers")
def list_suppliers(
    active_only: bool = False,
    _: AuthenticatedUser = Depends(require_permission("catalog.read")),
    db: Session = Depends(get_db),
):
    return catalog_service.list_suppliers(db, active_only=active_only)


@router.post("/suppliers", status_code=status.HTTP_201_CREATED)
def create_supplier(
    payload: SupplierCreateRequest,
    _: AuthenticatedUser = Depends(require_permission("suppliers.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.create_supplier(db, payload)


@router.patch("/suppliers/{supplier_id}")
def update_supplier(
    supplier_id: int,
    payload: SupplierUpdateRequest,
    _: AuthenticatedUser = Depends(require_permission("suppliers.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.update_supplier(db, supplier_id, payload)


@router.post("/suppliers/{supplier_id}/suspend")
def suspend_supplier(
    supplier_id: int,
    payload: SupplierActionRequest | None = None,
    user: AuthenticatedUser = Depends(require_permission("suppliers.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.change_supplier_status(
        db, supplier_id, "SUSPENDED", user, reason=payload.reason if payload else ""
    )


@router.post("/suppliers/{supplier_id}/deactivate")
def deactivate_supplier(
    supplier_id: int,
    payload: SupplierActionRequest | None = None,
    user: AuthenticatedUser = Depends(require_permission("suppliers.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.change_supplier_status(
        db, supplier_id, "DEACTIVATED", user, reason=payload.reason if payload else ""
    )


@router.post("/suppliers/{supplier_id}/reactivate")
def reactivate_supplier(
    supplier_id: int,
    payload: SupplierActionRequest | None = None,
    user: AuthenticatedUser = Depends(require_permission("suppliers.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.change_supplier_status(
        db, supplier_id, "REACTIVATED", user, reason=payload.reason if payload else ""
    )


@router.delete("/suppliers/{supplier_id}")
def delete_supplier(
    supplier_id: int,
    reason: str | None = Query(default=None, max_length=200),
    user: AuthenticatedUser = Depends(require_permission("suppliers.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.delete_supplier(db, supplier_id, user, reason=reason or "")


@router.get("/suppliers/history")
def list_supplier_history(
    q: str | None = None,
    action_type: str | None = None,
    limit: int = 200,
    _: AuthenticatedUser = Depends(require_permission("suppliers.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.list_supplier_history(db, q=q, action_type=action_type, limit=limit)


@router.get("/products")
def list_products(
    include_inactive: bool = False,
    _: AuthenticatedUser = Depends(require_permission("catalog.read")),
    db: Session = Depends(get_db),
):
    return catalog_service.list_products(db, include_inactive=include_inactive)


@router.get("/products/{product_id}")
def get_product(
    product_id: int,
    _: AuthenticatedUser = Depends(require_permission("catalog.read")),
    db: Session = Depends(get_db),
):
    return catalog_service.get_product_by_id(db, product_id)


@router.post("/products", status_code=status.HTTP_201_CREATED)
def create_product(
    payload: ProductCreateRequest,
    user: AuthenticatedUser = Depends(require_permission("catalog.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.create_product(db, payload, user)


@router.post("/products/bulk-create", status_code=status.HTTP_201_CREATED)
def bulk_create_products(
    payload: BulkProductCreateRequest,
    user: AuthenticatedUser = Depends(require_permission("catalog.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.bulk_create_products(db, payload, user)


@router.patch("/products/{product_id}")
def update_product(
    product_id: int,
    payload: ProductUpdateRequest,
    user: AuthenticatedUser = Depends(require_permission("catalog.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.update_product(db, product_id, payload, user)


@router.delete("/products/{product_id}")
def delete_product(
    product_id: int,
    reason: str | None = Query(default=None, max_length=200),
    user: AuthenticatedUser = Depends(require_permission("catalog.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.delete_product(db, product_id, user, reason=reason)


@router.post("/products/bulk-prices")
def bulk_update_prices(
    payload: BulkPriceUpdateRequest,
    user: AuthenticatedUser = Depends(require_permission("catalog.prices.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.bulk_update_prices(db, payload, user)


@router.post("/products/{product_id}/codes", status_code=status.HTTP_201_CREATED)
def add_product_code(
    product_id: int,
    payload: ProductCodeInput,
    user: AuthenticatedUser = Depends(require_permission("catalog.codes.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.add_product_code(db, product_id, payload, user)


@router.delete("/products/{product_id}/codes/{code_id}")
def deactivate_product_code(
    product_id: int,
    code_id: int,
    reason: str | None = Query(default=None, max_length=200),
    user: AuthenticatedUser = Depends(require_permission("catalog.codes.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.deactivate_product_code(db, product_id, code_id, user, reason=reason)


@router.get("/deleted-codes")
def list_deleted_codes(
    q: str | None = None,
    product_id: int | None = None,
    code_type: str | None = None,
    limit: int = 200,
    _: AuthenticatedUser = Depends(require_permission("catalog.codes.write")),
    db: Session = Depends(get_db),
):
    return catalog_service.list_deleted_codes(
        db, q=q, product_id=product_id, code_type=code_type, limit=limit
    )

"""Catalog, suppliers, multi-coding (internal/barcode/supplier), and pricing/tax management."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, joinedload

from app.database import atomic_transaction
from app.models import (
    DeletedCodeLog,
    KardexMovement,
    PriceChangeLog,
    Product,
    ProductCode,
    PurchaseOrder,
    Reception,
    Supplier,
    SupplierStatusLog,
)
from app.schemas import (
    BulkPriceUpdateRequest,
    BulkProductCreateRequest,
    ProductCodeInput,
    ProductCreateRequest,
    ProductUpdateRequest,
    SupplierCreateRequest,
    SupplierUpdateRequest,
)
from app.security import AuthenticatedUser
from app.services.tax_engine import (
    calculate_purchase_line,
    calculate_sale_line_from_pvp,
    r2,
    r3,
    r4,
)


def serialize_product_breakdown(product: Product) -> dict:
    """Return product details including exact tax/cost/margin breakdown for 1 unit."""
    bd = calculate_sale_line_from_pvp(
        qty=Decimal("1.000"),
        unit_pvp=Decimal(str(product.sale_price)),
        iva_rate=Decimal(str(product.iva_rate)),
        ieps_type=product.ieps_type,
        ieps_value=Decimal(str(product.ieps_value)),
    )
    avg_cost = r4(product.avg_cost)
    unit_cost_2 = r2(avg_cost)
    margin_amount = r2(bd.subtotal - avg_cost)
    margin_pct = float(r2((margin_amount / bd.subtotal) * Decimal("100"))) if bd.subtotal > 0 else 0.0
    markup_pct = float(r2((margin_amount / avg_cost) * Decimal("100"))) if avg_cost > 0 else 0.0

    active_codes = [c for c in product.codes if c.is_active]
    inactive_codes = [c for c in product.codes if not c.is_active]

    return {
        "id": product.id,
        "sku_primary": product.sku_primary,
        "primary_barcode": product.primary_barcode,
        "description": product.description,
        "presentation": product.presentation,
        "reception_presentation": getattr(product, "reception_presentation", "") or "",
        "pack_qty": float(r3(getattr(product, "pack_qty", Decimal("1.000")) or Decimal("1.000"))),
        "category": product.category,
        "primary_supplier_id": product.primary_supplier_id,
        "primary_supplier_name": product.primary_supplier.business_name if product.primary_supplier else "",
        "primary_supplier_code": product.primary_supplier.code if product.primary_supplier else "",
        "last_unit_cost": float(r4(product.last_unit_cost)),
        "avg_cost": float(avg_cost),
        "iva_rate": float(product.iva_rate),
        "ieps_type": product.ieps_type,
        "ieps_value": float(product.ieps_value),
        "sale_price": float(r2(product.sale_price)),
        "current_stock": float(r3(product.current_stock)),
        "min_stock": float(r3(product.min_stock)),
        "is_active": product.is_active,
        "tax_breakdown": {
            "unit_pvp": float(bd.total),
            "unit_subtotal_base": float(bd.subtotal),
            "unit_ieps": float(bd.ieps),
            "unit_iva": float(bd.iva),
            "unit_avg_cost": float(unit_cost_2),
            "unit_margin_amount": float(margin_amount),
            "margin_pct_over_sale": margin_pct,
            "markup_pct_over_cost": markup_pct,
        },
        "codes": [
            {
                "id": c.id,
                "code": c.code,
                "code_type": c.code_type,
                "supplier_id": c.supplier_id,
                "supplier_name": c.supplier.business_name if c.supplier else None,
                "notes": c.notes,
                "is_primary": c.is_primary,
                "is_active": c.is_active,
                "created_at": c.created_at.isoformat() if c.created_at else None,
                "deactivated_at": c.deactivated_at.isoformat() if c.deactivated_at else None,
            }
            for c in active_codes + inactive_codes
        ],
    }


def list_suppliers(db: Session, active_only: bool = False) -> list[dict]:
    stmt = select(Supplier).order_by(Supplier.business_name.asc())
    if active_only:
        stmt = stmt.where(Supplier.is_active.is_(True))
    rows = db.scalars(stmt).all()
    return [
        {
            "id": s.id,
            "code": s.code,
            "business_name": s.business_name,
            "rfc": s.rfc,
            "contact_name": s.contact_name,
            "phone": s.phone,
            "email": s.email,
            "payment_terms_days": s.payment_terms_days,
            "is_active": s.is_active,
        }
        for s in rows
    ]


def create_supplier(db: Session, payload: SupplierCreateRequest) -> dict:
    with atomic_transaction(db):
        exists = db.scalar(select(Supplier).where(Supplier.code == payload.code.strip()))
        if exists:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Ya existe un proveedor con ese código")
        s = Supplier(
            code=payload.code.strip().upper(),
            business_name=payload.business_name.strip(),
            rfc=payload.rfc.strip().upper(),
            contact_name=payload.contact_name.strip(),
            phone=payload.phone.strip(),
            email=payload.email.strip(),
            payment_terms_days=payload.payment_terms_days,
        )
        db.add(s)
        db.flush()
    return {
        "id": s.id,
        "code": s.code,
        "business_name": s.business_name,
        "rfc": s.rfc,
        "contact_name": s.contact_name,
        "phone": s.phone,
        "email": s.email,
        "payment_terms_days": s.payment_terms_days,
        "is_active": s.is_active,
    }


def change_supplier_status(
    db: Session,
    supplier_id: int,
    action_type: str,
    user: AuthenticatedUser,
    reason: str = "",
) -> dict:
    """Suspend, deactivate, or reactivate a supplier and record the action in supplier_status_logs."""
    with atomic_transaction(db):
        s = db.get(Supplier, supplier_id)
        if not s:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor no encontrado")

        if action_type == "REACTIVATED":
            s.is_active = True
            default_reason = "Reactivado por Gerencia de Compras"
        elif action_type == "SUSPENDED":
            s.is_active = False
            default_reason = "Suspendido por Gerencia de Compras"
        else:
            s.is_active = False
            default_reason = "Dado de baja por Gerencia de Compras"

        db.add(
            SupplierStatusLog(
                supplier_id=s.id,
                supplier_code=s.code,
                business_name=s.business_name,
                rfc=s.rfc,
                action_type=action_type,
                reason=(reason or "").strip() or default_reason,
                performed_by=user.id,
                performed_by_name=user.full_name,
            )
        )
        db.flush()

    return {
        "id": s.id,
        "code": s.code,
        "business_name": s.business_name,
        "rfc": s.rfc,
        "contact_name": s.contact_name,
        "phone": s.phone,
        "email": s.email,
        "payment_terms_days": s.payment_terms_days,
        "is_active": s.is_active,
    }


def delete_supplier(
    db: Session,
    supplier_id: int,
    user: AuthenticatedUser,
    reason: str = "",
) -> dict:
    """
    Delete a supplier if it has no linked products, purchase orders, or receptions,
    and record the deletion in supplier_status_logs.
    """
    with atomic_transaction(db):
        s = db.get(Supplier, supplier_id)
        if not s:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor no encontrado")

        has_products = db.scalar(select(Product.id).where(Product.primary_supplier_id == supplier_id).limit(1))
        has_codes = db.scalar(select(ProductCode.id).where(ProductCode.supplier_id == supplier_id).limit(1))
        has_pos = db.scalar(select(PurchaseOrder.id).where(PurchaseOrder.supplier_id == supplier_id).limit(1))
        has_recs = db.scalar(select(Reception.id).where(Reception.supplier_id == supplier_id).limit(1))
        if has_products or has_codes or has_pos or has_recs:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="El proveedor tiene artículos, códigos, pedidos o recepciones asociadas; usa 'Dar de baja' o 'Suspender' para conservar la integridad.",
            )

        log_entry = SupplierStatusLog(
            supplier_id=s.id,
            supplier_code=s.code,
            business_name=s.business_name,
            rfc=s.rfc,
            action_type="DELETED",
            reason=(reason or "").strip() or "Eliminado por Gerencia de Compras",
            performed_by=user.id,
            performed_by_name=user.full_name,
        )
        db.add(log_entry)
        db.delete(s)
        db.flush()

    return {"deleted": True, "supplier_id": supplier_id, "supplier_code": log_entry.supplier_code}


def list_supplier_history(
    db: Session,
    q: str | None = None,
    action_type: str | None = None,
    limit: int = 200,
) -> list[dict]:
    """Return the audit history of supplier suspensions, deactivations, reactivations, and deletions."""
    stmt = select(SupplierStatusLog).order_by(
        SupplierStatusLog.performed_at.desc(), SupplierStatusLog.id.desc()
    )
    if action_type and action_type.strip():
        stmt = stmt.where(SupplierStatusLog.action_type == action_type.strip().upper())
    if q and q.strip():
        like_q = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                SupplierStatusLog.supplier_code.ilike(like_q),
                SupplierStatusLog.business_name.ilike(like_q),
                SupplierStatusLog.rfc.ilike(like_q),
                SupplierStatusLog.reason.ilike(like_q),
                SupplierStatusLog.performed_by_name.ilike(like_q),
            )
        )
    safe_limit = min(max(limit, 1), 1000)
    rows = db.scalars(stmt.limit(safe_limit)).all()
    return [
        {
            "id": r.id,
            "supplier_id": r.supplier_id,
            "supplier_code": r.supplier_code,
            "business_name": r.business_name,
            "rfc": r.rfc,
            "action_type": r.action_type,
            "reason": r.reason,
            "performed_by": r.performed_by,
            "performed_by_name": r.performed_by_name,
            "performed_at": r.performed_at.isoformat() if r.performed_at else None,
        }
        for r in rows
    ]


def update_supplier(db: Session, supplier_id: int, payload: SupplierUpdateRequest) -> dict:
    with atomic_transaction(db):
        s = db.get(Supplier, supplier_id)
        if not s:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor no encontrado")
        for field in ("business_name", "rfc", "contact_name", "phone", "email", "payment_terms_days", "is_active"):
            val = getattr(payload, field)
            if val is not None:
                setattr(s, field, val.strip() if isinstance(val, str) else val)
        db.flush()
    return {
        "id": s.id,
        "code": s.code,
        "business_name": s.business_name,
        "rfc": s.rfc,
        "contact_name": s.contact_name,
        "phone": s.phone,
        "email": s.email,
        "payment_terms_days": s.payment_terms_days,
        "is_active": s.is_active,
    }


def change_supplier_status(
    db: Session,
    supplier_id: int,
    action_type: str,
    user: AuthenticatedUser,
    reason: str = "",
) -> dict:
    """Suspend, deactivate, or reactivate a supplier and record the action in supplier_status_logs."""
    with atomic_transaction(db):
        s = db.get(Supplier, supplier_id)
        if not s:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor no encontrado")

        if action_type == "REACTIVATED":
            s.is_active = True
            default_reason = "Reactivado por Gerencia de Compras"
        elif action_type == "SUSPENDED":
            s.is_active = False
            default_reason = "Suspendido por Gerencia de Compras"
        else:
            s.is_active = False
            default_reason = "Dado de baja por Gerencia de Compras"

        db.add(
            SupplierStatusLog(
                supplier_id=s.id,
                supplier_code=s.code,
                business_name=s.business_name,
                rfc=s.rfc,
                action_type=action_type,
                reason=(reason or "").strip() or default_reason,
                performed_by=user.id,
                performed_by_name=user.full_name,
            )
        )
        db.flush()

    return {
        "id": s.id,
        "code": s.code,
        "business_name": s.business_name,
        "rfc": s.rfc,
        "contact_name": s.contact_name,
        "phone": s.phone,
        "email": s.email,
        "payment_terms_days": s.payment_terms_days,
        "is_active": s.is_active,
    }


def delete_supplier(
    db: Session,
    supplier_id: int,
    user: AuthenticatedUser,
    reason: str = "",
) -> dict:
    """
    Delete a supplier if it has no linked products, purchase orders, or receptions,
    and record the deletion in supplier_status_logs.
    """
    with atomic_transaction(db):
        s = db.get(Supplier, supplier_id)
        if not s:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor no encontrado")

        has_products = db.scalar(select(Product.id).where(Product.primary_supplier_id == supplier_id).limit(1))
        has_codes = db.scalar(select(ProductCode.id).where(ProductCode.supplier_id == supplier_id).limit(1))
        has_pos = db.scalar(select(PurchaseOrder.id).where(PurchaseOrder.supplier_id == supplier_id).limit(1))
        has_recs = db.scalar(select(Reception.id).where(Reception.supplier_id == supplier_id).limit(1))
        if has_products or has_codes or has_pos or has_recs:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="El proveedor tiene artículos, códigos, pedidos o recepciones asociadas; usa 'Dar de baja' o 'Suspender' para conservar la integridad.",
            )

        log_entry = SupplierStatusLog(
            supplier_id=s.id,
            supplier_code=s.code,
            business_name=s.business_name,
            rfc=s.rfc,
            action_type="DELETED",
            reason=(reason or "").strip() or "Eliminado por Gerencia de Compras",
            performed_by=user.id,
            performed_by_name=user.full_name,
        )
        db.add(log_entry)
        db.delete(s)
        db.flush()

    return {"deleted": True, "supplier_id": supplier_id, "supplier_code": log_entry.supplier_code}


def list_supplier_history(
    db: Session,
    q: str | None = None,
    action_type: str | None = None,
    limit: int = 200,
) -> list[dict]:
    """Return the audit history of supplier suspensions, deactivations, reactivations, and deletions."""
    stmt = select(SupplierStatusLog).order_by(
        SupplierStatusLog.performed_at.desc(), SupplierStatusLog.id.desc()
    )
    if action_type and action_type.strip():
        stmt = stmt.where(SupplierStatusLog.action_type == action_type.strip().upper())
    if q and q.strip():
        like_q = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                SupplierStatusLog.supplier_code.ilike(like_q),
                SupplierStatusLog.business_name.ilike(like_q),
                SupplierStatusLog.rfc.ilike(like_q),
                SupplierStatusLog.reason.ilike(like_q),
                SupplierStatusLog.performed_by_name.ilike(like_q),
            )
        )
    safe_limit = min(max(limit, 1), 1000)
    rows = db.scalars(stmt.limit(safe_limit)).all()
    return [
        {
            "id": r.id,
            "supplier_id": r.supplier_id,
            "supplier_code": r.supplier_code,
            "business_name": r.business_name,
            "rfc": r.rfc,
            "action_type": r.action_type,
            "reason": r.reason,
            "performed_by": r.performed_by,
            "performed_by_name": r.performed_by_name,
            "performed_at": r.performed_at.isoformat() if r.performed_at else None,
        }
        for r in rows
    ]


def _ensure_code_available(db: Session, code: str) -> None:
    existing = db.scalar(
        select(ProductCode).where(ProductCode.code == code, ProductCode.is_active.is_(True))
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"El código '{code}' ya está asignado activamente a otro artículo",
        )


def list_products(db: Session, include_inactive: bool = False) -> list[dict]:
    stmt = (
        select(Product)
        .options(
            joinedload(Product.primary_supplier),
            joinedload(Product.codes).joinedload(ProductCode.supplier),
        )
        .order_by(Product.description.asc())
    )
    if not include_inactive:
        stmt = stmt.where(Product.is_active.is_(True))
    products = db.scalars(stmt).unique().all()
    return [serialize_product_breakdown(p) for p in products]


def get_product_by_id(db: Session, product_id: int) -> dict:
    p = db.scalar(
        select(Product)
        .options(
            joinedload(Product.primary_supplier),
            joinedload(Product.codes).joinedload(ProductCode.supplier),
        )
        .where(Product.id == product_id)
    )
    if not p:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")
    return serialize_product_breakdown(p)


def create_product(db: Session, payload: ProductCreateRequest, user: AuthenticatedUser) -> dict:
    sku = payload.sku_primary.strip().upper()
    barcode = payload.primary_barcode.strip() if payload.primary_barcode else None

    # Validate PVP >= IEPS quota + IVA before touching DB
    calculate_sale_line_from_pvp(
        qty=Decimal("1.000"),
        unit_pvp=payload.sale_price,
        iva_rate=payload.iva_rate,
        ieps_type=payload.ieps_type,
        ieps_value=payload.ieps_value,
    )

    with atomic_transaction(db):
        sup = db.get(Supplier, payload.primary_supplier_id)
        if not sup:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor principal no encontrado")

        if db.scalar(select(Product).where(Product.sku_primary == sku)):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"El SKU '{sku}' ya existe")

        _ensure_code_available(db, sku)
        if barcode:
            _ensure_code_available(db, barcode)

        init_cost = r4(payload.last_unit_cost)
        init_stock = r3(payload.initial_stock)

        p = Product(
            sku_primary=sku,
            primary_barcode=barcode,
            description=payload.description.strip(),
            presentation=payload.presentation.strip(),
            reception_presentation=payload.reception_presentation.strip(),
            pack_qty=r3(payload.pack_qty),
            category=payload.category.strip() or "General",
            primary_supplier_id=sup.id,
            last_unit_cost=init_cost,
            avg_cost=init_cost,
            iva_rate=payload.iva_rate,
            ieps_type=payload.ieps_type,
            ieps_value=r4(payload.ieps_value),
            sale_price=r2(payload.sale_price),
            current_stock=init_stock,
            min_stock=r3(payload.min_stock),
            created_by=user.id,
        )
        db.add(p)
        db.flush()

        db.add(
            ProductCode(
                product_id=p.id,
                code=sku,
                code_type="INTERNAL",
                is_primary=True,
                notes="Código interno principal",
                created_by=user.id,
            )
        )
        if barcode and barcode != sku:
            db.add(
                ProductCode(
                    product_id=p.id,
                    code=barcode,
                    code_type="BARCODE",
                    is_primary=True,
                    notes="Código de barras principal",
                    created_by=user.id,
                )
            )
        for extra in payload.extra_codes:
            c_val = extra.code.strip()
            if c_val in (sku, barcode):
                continue
            _ensure_code_available(db, c_val)
            if extra.supplier_id is not None and not db.get(Supplier, extra.supplier_id):
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor alterno no encontrado")
            db.add(
                ProductCode(
                    product_id=p.id,
                    code=c_val,
                    code_type=extra.code_type,
                    supplier_id=extra.supplier_id,
                    notes=extra.notes.strip(),
                    is_primary=extra.is_primary,
                    created_by=user.id,
                )
            )

        if init_stock > Decimal("0.000"):
            bd = calculate_purchase_line(init_stock, init_cost, p.iva_rate, p.ieps_type, p.ieps_value)
            db.add(
                KardexMovement(
                    movement_type="ADJUSTMENT_IN",
                    reference_type="INITIAL_LOAD",
                    reference_folio=f"ALTA-{p.id:05d}",
                    product_id=p.id,
                    code_used=sku,
                    stock_before=Decimal("0.000"),
                    qty_delta=init_stock,
                    stock_after=init_stock,
                    unit_cost=init_cost,
                    avg_cost_before=Decimal("0.0000"),
                    avg_cost_after=init_cost,
                    subtotal_amount=bd.subtotal,
                    ieps_amount=bd.ieps,
                    iva_amount=bd.iva,
                    total_amount=bd.total,
                    user_id=user.id,
                    user_name=user.full_name,
                    notes="Inventario inicial en alta de artículo",
                )
            )
        db.flush()

    return get_product_by_id(db, p.id)


def bulk_create_products(
    db: Session, payload: BulkProductCreateRequest, user: AuthenticatedUser
) -> dict:
    created_ids: list[int] = []
    for item in payload.items:
        created = create_product(db, item, user)
        created_ids.append(created["id"])
    return {"created_count": len(created_ids), "product_ids": created_ids}


def delete_product(
    db: Session, product_id: int, user: AuthenticatedUser, reason: str | None = None
) -> dict:
    """Soft-delete a complete product/SKU and record all its active codes in deleted_code_logs."""
    clean_reason = (reason or "").strip() or "Artículo/SKU eliminado del catálogo"
    now = datetime.now(timezone.utc)
    with atomic_transaction(db):
        p = db.scalar(
            select(Product)
            .options(joinedload(Product.codes).joinedload(ProductCode.supplier))
            .where(Product.id == product_id)
        )
        if not p:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")
        if not p.is_active:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="El artículo ya fue eliminado")

        orig_sku = p.sku_primary
        p.is_active = False
        p.sku_primary = f"{orig_sku}__DEL_{p.id}"
        p.primary_barcode = None
        for pc in p.codes:
            if pc.is_active:
                pc.is_active = False
                pc.deactivated_by = user.id
                pc.deactivated_at = now
                db.add(
                    DeletedCodeLog(
                        product_id=p.id,
                        product_sku=orig_sku,
                        product_description=p.description,
                        product_code_id=pc.id,
                        deleted_code=pc.code,
                        code_type=pc.code_type,
                        supplier_id=pc.supplier_id,
                        supplier_name=pc.supplier.business_name if pc.supplier else "",
                        notes=pc.notes,
                        was_primary=pc.is_primary,
                        reason=clean_reason,
                        deleted_by=user.id,
                        deleted_by_name=user.full_name,
                        deleted_at=now,
                    )
                )
        db.flush()
    return {"deleted": True, "product_id": p.id, "sku_primary": orig_sku}


def update_product(
    db: Session, product_id: int, payload: ProductUpdateRequest, user: AuthenticatedUser
) -> dict:
    with atomic_transaction(db):
        p = db.get(Product, product_id)
        if not p:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")

        old_price = r2(p.sale_price)
        old_iva = p.iva_rate
        old_ieps_type = p.ieps_type
        old_ieps_val = p.ieps_value

        if payload.primary_supplier_id is not None:
            if not db.get(Supplier, payload.primary_supplier_id):
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor no encontrado")
            p.primary_supplier_id = payload.primary_supplier_id

        if payload.description is not None:
            p.description = payload.description.strip()
        if payload.presentation is not None:
            p.presentation = payload.presentation.strip()
        if payload.reception_presentation is not None:
            p.reception_presentation = payload.reception_presentation.strip()
        if payload.pack_qty is not None:
            p.pack_qty = r3(payload.pack_qty)
        if payload.category is not None:
            p.category = payload.category.strip()
        if payload.min_stock is not None:
            p.min_stock = r3(payload.min_stock)
        if payload.is_active is not None:
            p.is_active = payload.is_active

        if payload.primary_barcode is not None:
            new_bc = payload.primary_barcode.strip() or None
            if new_bc and new_bc != p.primary_barcode:
                _ensure_code_available(db, new_bc)
                db.add(
                    ProductCode(
                        product_id=p.id,
                        code=new_bc,
                        code_type="BARCODE",
                        is_primary=True,
                        notes="Actualización de código de barras principal",
                        created_by=user.id,
                    )
                )
            p.primary_barcode = new_bc

        if payload.iva_rate is not None:
            p.iva_rate = payload.iva_rate
        if payload.ieps_type is not None:
            p.ieps_type = payload.ieps_type
        if payload.ieps_value is not None:
            p.ieps_value = r4(payload.ieps_value)
        if payload.sale_price is not None:
            p.sale_price = r2(payload.sale_price)

        # Validate price vs taxes consistency
        calculate_sale_line_from_pvp(
            qty=Decimal("1.000"),
            unit_pvp=p.sale_price,
            iva_rate=p.iva_rate,
            ieps_type=p.ieps_type,
            ieps_value=p.ieps_value,
        )

        if (
            old_price != p.sale_price
            or old_iva != p.iva_rate
            or old_ieps_type != p.ieps_type
            or old_ieps_val != p.ieps_value
        ):
            db.add(
                PriceChangeLog(
                    product_id=p.id,
                    old_sale_price=old_price,
                    new_sale_price=p.sale_price,
                    old_iva_rate=old_iva,
                    new_iva_rate=p.iva_rate,
                    old_ieps_type=old_ieps_type,
                    new_ieps_type=p.ieps_type,
                    old_ieps_value=old_ieps_val,
                    new_ieps_value=p.ieps_value,
                    reason=payload.reason,
                    changed_by=user.id,
                )
            )
        db.flush()

    return get_product_by_id(db, product_id)


def bulk_update_prices(
    db: Session, payload: BulkPriceUpdateRequest, user: AuthenticatedUser
) -> dict:
    updated_ids: list[int] = []
    with atomic_transaction(db):
        for item in payload.items:
            product: Product | None = None
            if item.product_id is not None:
                product = db.get(Product, item.product_id)
            elif item.code:
                pc = db.scalar(
                    select(ProductCode).where(
                        ProductCode.code == item.code.strip(),
                        ProductCode.is_active.is_(True),
                    )
                )
                if pc:
                    product = db.get(Product, pc.product_id)
                else:
                    product = db.scalar(select(Product).where(Product.sku_primary == item.code.strip()))
            if not product:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Artículo no encontrado en carga masiva (id={item.product_id}, código={item.code})",
                )

            old_price = r2(product.sale_price)
            old_iva = product.iva_rate
            old_ieps_t = product.ieps_type
            old_ieps_v = product.ieps_value

            product.sale_price = r2(item.sale_price)
            if item.iva_rate is not None:
                product.iva_rate = item.iva_rate
            if item.ieps_type is not None:
                product.ieps_type = item.ieps_type
            if item.ieps_value is not None:
                product.ieps_value = r4(item.ieps_value)

            calculate_sale_line_from_pvp(
                qty=Decimal("1.000"),
                unit_pvp=product.sale_price,
                iva_rate=product.iva_rate,
                ieps_type=product.ieps_type,
                ieps_value=product.ieps_value,
            )

            db.add(
                PriceChangeLog(
                    product_id=product.id,
                    old_sale_price=old_price,
                    new_sale_price=product.sale_price,
                    old_iva_rate=old_iva,
                    new_iva_rate=product.iva_rate,
                    old_ieps_type=old_ieps_t,
                    new_ieps_type=product.ieps_type,
                    old_ieps_value=old_ieps_v,
                    new_ieps_value=product.ieps_value,
                    reason=payload.reason,
                    changed_by=user.id,
                )
            )
            updated_ids.append(product.id)
        db.flush()

    return {"updated_count": len(updated_ids), "product_ids": updated_ids}


def add_product_code(
    db: Session, product_id: int, payload: ProductCodeInput, user: AuthenticatedUser
) -> dict:
    code_str = payload.code.strip()
    with atomic_transaction(db):
        p = db.get(Product, product_id)
        if not p:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")
        _ensure_code_available(db, code_str)
        if payload.supplier_id is not None and not db.get(Supplier, payload.supplier_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor no encontrado")

        pc = ProductCode(
            product_id=p.id,
            code=code_str,
            code_type=payload.code_type,
            supplier_id=payload.supplier_id,
            notes=payload.notes.strip(),
            is_primary=payload.is_primary,
            is_active=True,
            created_by=user.id,
        )
        db.add(pc)
        if payload.code_type == "BARCODE" and (payload.is_primary or not p.primary_barcode):
            p.primary_barcode = code_str
        db.flush()

    return get_product_by_id(db, product_id)


def deactivate_product_code(
    db: Session,
    product_id: int,
    code_id: int,
    user: AuthenticatedUser,
    reason: str | None = None,
) -> dict:
    """
    Soft-delete an internal, barcode, or supplier code while preserving complete history
    and recording the event in the separate deleted_code_logs audit table.
    """
    with atomic_transaction(db):
        pc = db.scalar(
            select(ProductCode)
            .options(joinedload(ProductCode.supplier))
            .where(ProductCode.id == code_id, ProductCode.product_id == product_id)
        )
        if not pc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Código no encontrado para este artículo")
        if not pc.is_active:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="El código ya fue eliminado")

        p = db.get(Product, product_id)
        if not p:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")

        sku_before = p.sku_primary
        was_primary = pc.is_primary

        if pc.code_type == "INTERNAL" and pc.is_primary and pc.code == p.sku_primary:
            replacement_internal = db.scalar(
                select(ProductCode)
                .where(
                    ProductCode.product_id == product_id,
                    ProductCode.code_type == "INTERNAL",
                    ProductCode.is_active.is_(True),
                    ProductCode.id != pc.id,
                )
                .order_by(ProductCode.id.asc())
            )
            if not replacement_internal:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="No se puede eliminar el único código interno (SKU) activo del artículo; agregue otro código interno antes de eliminarlo.",
                )
            replacement_internal.is_primary = True
            p.sku_primary = replacement_internal.code

        if pc.code_type == "BARCODE" and p.primary_barcode == pc.code:
            replacement_barcode = db.scalar(
                select(ProductCode)
                .where(
                    ProductCode.product_id == product_id,
                    ProductCode.code_type == "BARCODE",
                    ProductCode.is_active.is_(True),
                    ProductCode.id != pc.id,
                )
                .order_by(ProductCode.id.asc())
            )
            if replacement_barcode:
                replacement_barcode.is_primary = True
                p.primary_barcode = replacement_barcode.code
            else:
                p.primary_barcode = None

        now = datetime.now(timezone.utc)
        pc.is_active = False
        pc.deactivated_by = user.id
        pc.deactivated_at = now

        clean_reason = (reason or "").strip() or "Eliminado por Gerencia de Compras"
        db.add(
            DeletedCodeLog(
                product_id=p.id,
                product_sku=sku_before,
                product_description=p.description,
                product_code_id=pc.id,
                deleted_code=pc.code,
                code_type=pc.code_type,
                supplier_id=pc.supplier_id,
                supplier_name=pc.supplier.business_name if pc.supplier else "",
                notes=pc.notes,
                was_primary=was_primary,
                reason=clean_reason,
                deleted_by=user.id,
                deleted_by_name=user.full_name,
                deleted_at=now,
            )
        )
        db.flush()

    return get_product_by_id(db, product_id)


def list_deleted_codes(
    db: Session,
    q: str | None = None,
    product_id: int | None = None,
    code_type: str | None = None,
    limit: int = 200,
) -> list[dict]:
    """Return the separate audit history of deleted product codes."""
    stmt = select(DeletedCodeLog).order_by(DeletedCodeLog.deleted_at.desc(), DeletedCodeLog.id.desc())
    if product_id is not None:
        stmt = stmt.where(DeletedCodeLog.product_id == product_id)
    if code_type and code_type.strip():
        stmt = stmt.where(DeletedCodeLog.code_type == code_type.strip().upper())
    if q and q.strip():
        like_q = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                DeletedCodeLog.deleted_code.ilike(like_q),
                DeletedCodeLog.product_sku.ilike(like_q),
                DeletedCodeLog.product_description.ilike(like_q),
                DeletedCodeLog.reason.ilike(like_q),
                DeletedCodeLog.deleted_by_name.ilike(like_q),
                DeletedCodeLog.notes.ilike(like_q),
            )
        )
    safe_limit = min(max(limit, 1), 1000)
    rows = db.scalars(stmt.limit(safe_limit)).all()
    return [
        {
            "id": row.id,
            "product_id": row.product_id,
            "product_sku": row.product_sku,
            "product_description": row.product_description,
            "product_code_id": row.product_code_id,
            "deleted_code": row.deleted_code,
            "code_type": row.code_type,
            "supplier_id": row.supplier_id,
            "supplier_name": row.supplier_name,
            "notes": row.notes,
            "was_primary": row.was_primary,
            "reason": row.reason,
            "deleted_by": row.deleted_by,
            "deleted_by_name": row.deleted_by_name,
            "deleted_at": row.deleted_at.isoformat() if row.deleted_at else None,
        }
        for row in rows
    ]

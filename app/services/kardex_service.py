"""Universal Kardex ledger, multi-code product search, full product report, and inventory adjustments."""

from __future__ import annotations

from datetime import date, datetime, time, timezone
from decimal import Decimal

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.database import atomic_transaction
from app.models import KardexMovement, PriceChangeLog, Product, ProductCode, User
from app.schemas import InventoryMovementCreateRequest
from app.security import AuthenticatedUser
from app.services.catalog_service import serialize_product_breakdown
from app.services.folios import next_kardex_folio
from app.services.tax_engine import (
    calculate_purchase_line,
    calculate_weighted_avg_cost,
    r2,
    r3,
    r4,
)


def serialize_kardex_row(m: KardexMovement) -> dict:
    return {
        "id": m.id,
        "created_at": m.created_at.isoformat() if m.created_at else None,
        "movement_type": m.movement_type,
        "reference_type": m.reference_type,
        "reference_folio": m.reference_folio,
        "product_id": m.product_id,
        "sku_primary": m.product.sku_primary if m.product else "",
        "description": m.product.description if m.product else "",
        "code_used": m.code_used,
        "stock_before": float(r3(m.stock_before)),
        "qty_delta": float(r3(m.qty_delta)),
        "stock_after": float(r3(m.stock_after)),
        "unit_cost": float(r4(m.unit_cost)),
        "avg_cost_before": float(r4(m.avg_cost_before)),
        "avg_cost_after": float(r4(m.avg_cost_after)),
        "subtotal_amount": float(r2(m.subtotal_amount)),
        "ieps_amount": float(r2(m.ieps_amount)),
        "iva_amount": float(r2(m.iva_amount)),
        "total_amount": float(r2(m.total_amount)),
        "user_id": m.user_id,
        "user_name": m.user_name,
        "notes": m.notes,
    }


def search_products(db: Session, query: str, include_inactive_codes: bool = True) -> list[dict]:
    """
    Search products seamlessly by:
    - Internal code (primary or alternate)
    - Barcode
    - Supplier / alternate code
    - Description
    Prioritizes exact code match first.
    """
    q = (query or "").strip()
    if not q:
        stmt = (
            select(Product)
            .options(
                joinedload(Product.primary_supplier),
                joinedload(Product.codes).joinedload(ProductCode.supplier),
            )
            .where(Product.is_active.is_(True))
            .order_by(Product.description.asc())
            .limit(50)
        )
        rows = db.scalars(stmt).unique().all()
        return [serialize_product_breakdown(p) for p in rows]

    like_q = f"%{q}%"
    code_stmt = select(ProductCode.product_id, ProductCode.code, ProductCode.is_active).where(
        ProductCode.code.ilike(like_q)
    )
    if not include_inactive_codes:
        code_stmt = code_stmt.where(ProductCode.is_active.is_(True))
    code_matches = db.execute(code_stmt).all()
    matched_ids_from_codes = {row[0] for row in code_matches}
    exact_ids = {
        row[0]
        for row in code_matches
        if row[1].lower() == q.lower() and row[2]
    }

    stmt = (
        select(Product)
        .options(
            joinedload(Product.primary_supplier),
            joinedload(Product.codes).joinedload(ProductCode.supplier),
        )
        .where(
            or_(
                Product.sku_primary.ilike(like_q),
                Product.primary_barcode.ilike(like_q),
                Product.description.ilike(like_q),
                Product.id.in_(matched_ids_from_codes) if matched_ids_from_codes else False,
            )
        )
        .order_by(Product.description.asc())
        .limit(50)
    )
    products = db.scalars(stmt).unique().all()

    # Sort exact code matches to the top
    def _rank(p: Product) -> tuple[int, str]:
        if p.sku_primary.lower() == q.lower() or (p.primary_barcode or "").lower() == q.lower() or p.id in exact_ids:
            return (0, p.description)
        return (1, p.description)

    products.sort(key=_rank)
    results = []
    for p in products:
        item = serialize_product_breakdown(p)
        matched_code = next(
            (c.code for c in p.codes if q.lower() in c.code.lower()),
            p.sku_primary,
        )
        item["matched_code"] = matched_code
        results.append(item)
    return results


def get_product_full_report(
    db: Session,
    product_id: int,
    date_from: date | None = None,
    date_to: date | None = None,
    movement_type: str | None = None,
) -> dict:
    """
    Return the Complete Product Report:
    - Product master data & Primary Supplier
    - All codes (internal, barcode, supplier — both active & historical deactivated)
    - Detailed Cost, IVA, IEPS, PVP & Margin breakdown
    - Chronological Kardex movement history filterable by date range & movement type
    - Price/tax change audit log
    """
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

    product_data = serialize_product_breakdown(p)

    k_stmt = (
        select(KardexMovement)
        .options(joinedload(KardexMovement.product))
        .where(KardexMovement.product_id == product_id)
        .order_by(KardexMovement.created_at.asc(), KardexMovement.id.asc())
    )
    if movement_type:
        k_stmt = k_stmt.where(KardexMovement.movement_type == movement_type)
    if date_from:
        k_stmt = k_stmt.where(KardexMovement.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        k_stmt = k_stmt.where(KardexMovement.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))

    movements = db.scalars(k_stmt).all()

    price_logs = db.execute(
        select(PriceChangeLog, User.full_name)
        .join(User, PriceChangeLog.changed_by == User.id)
        .where(PriceChangeLog.product_id == product_id)
        .order_by(PriceChangeLog.changed_at.desc())
        .limit(20)
    ).all()

    total_in = sum((Decimal(str(m.qty_delta)) for m in movements if m.qty_delta > 0), Decimal("0.000"))
    total_out = sum((abs(Decimal(str(m.qty_delta))) for m in movements if m.qty_delta < 0), Decimal("0.000"))

    return {
        "product": product_data,
        "supplier": {
            "id": p.primary_supplier.id,
            "code": p.primary_supplier.code,
            "business_name": p.primary_supplier.business_name,
            "rfc": p.primary_supplier.rfc,
            "contact_name": p.primary_supplier.contact_name,
            "phone": p.primary_supplier.phone,
            "email": p.primary_supplier.email,
        }
        if p.primary_supplier
        else None,
        "kardex_summary": {
            "movements_count": len(movements),
            "total_qty_in": float(r3(total_in)),
            "total_qty_out": float(r3(total_out)),
        },
        "kardex_movements": [serialize_kardex_row(m) for m in movements],
        "price_history": [
            {
                "id": log.id,
                "old_sale_price": float(r2(log.old_sale_price)),
                "new_sale_price": float(r2(log.new_sale_price)),
                "old_iva_rate": float(log.old_iva_rate),
                "new_iva_rate": float(log.new_iva_rate),
                "old_ieps_type": log.old_ieps_type,
                "new_ieps_type": log.new_ieps_type,
                "old_ieps_value": float(log.old_ieps_value),
                "new_ieps_value": float(log.new_ieps_value),
                "reason": log.reason,
                "changed_by_name": uname,
                "changed_at": log.changed_at.isoformat() if log.changed_at else None,
            }
            for log, uname in price_logs
        ],
    }


def list_kardex(
    db: Session,
    product_id: int | None = None,
    q: str | None = None,
    movement_type: str | None = None,
    folio: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = 200,
) -> list[dict]:
    stmt = (
        select(KardexMovement)
        .options(joinedload(KardexMovement.product))
        .order_by(KardexMovement.created_at.desc(), KardexMovement.id.desc())
    )
    if product_id:
        stmt = stmt.where(KardexMovement.product_id == product_id)
    if movement_type:
        stmt = stmt.where(KardexMovement.movement_type == movement_type)
    if folio:
        stmt = stmt.where(KardexMovement.reference_folio.ilike(f"%{folio.strip()}%"))
    if date_from:
        stmt = stmt.where(KardexMovement.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        stmt = stmt.where(KardexMovement.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))
    if q and q.strip():
        like_q = f"%{q.strip()}%"
        stmt = stmt.join(KardexMovement.product).where(
            or_(
                Product.sku_primary.ilike(like_q),
                Product.description.ilike(like_q),
                KardexMovement.code_used.ilike(like_q),
                KardexMovement.reference_folio.ilike(like_q),
            )
        )
    stmt = stmt.limit(limit)
    rows = db.scalars(stmt).all()
    return [serialize_kardex_row(m) for m in rows]


def create_inventory_movement(
    db: Session, payload: InventoryMovementCreateRequest, user: AuthenticatedUser
) -> dict:
    """Register adjustments, shrinkage (merma), transfers, or supplier returns atomically."""
    is_inbound = payload.movement_type in ("ADJUSTMENT_IN", "TRANSFER_IN")
    prefix_map = {
        "ADJUSTMENT_IN": "AJU",
        "ADJUSTMENT_OUT": "AJU",
        "SHRINKAGE_OUT": "MER",
        "SUPPLIER_RETURN_OUT": "DPR",
        "TRANSFER_IN": "TRA",
        "TRANSFER_OUT": "TRA",
    }

    with atomic_transaction(db):
        prod = db.get(Product, payload.product_id)
        if not prod:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")

        qty = r3(payload.qty)
        stock_before = r3(prod.current_stock)
        avg_before = r4(prod.avg_cost)
        unit_cost = r4(payload.unit_cost) if payload.unit_cost is not None else avg_before

        if is_inbound:
            qty_delta = qty
            stock_after = r3(stock_before + qty)
            avg_after = (
                calculate_weighted_avg_cost(stock_before, avg_before, qty, unit_cost)
                if payload.unit_cost is not None
                else avg_before
            )
            prod.avg_cost = avg_after
            if payload.unit_cost is not None:
                prod.last_unit_cost = unit_cost
        else:
            if qty > stock_before:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Existencia insuficiente ({stock_before}) para salida de {qty}",
                )
            qty_delta = -qty
            stock_after = r3(stock_before - qty)
            avg_after = avg_before

        prod.current_stock = stock_after
        folio = payload.reference_folio.strip() or next_kardex_folio(db, prefix_map[payload.movement_type])
        bd = calculate_purchase_line(qty, unit_cost, prod.iva_rate, prod.ieps_type, prod.ieps_value)

        mov = KardexMovement(
            movement_type=payload.movement_type,
            reference_type="INVENTORY_MOVEMENT",
            reference_folio=folio,
            product_id=prod.id,
            code_used=prod.sku_primary,
            stock_before=stock_before,
            qty_delta=qty_delta,
            stock_after=stock_after,
            unit_cost=unit_cost,
            avg_cost_before=avg_before,
            avg_cost_after=avg_after,
            subtotal_amount=bd.subtotal,
            ieps_amount=bd.ieps,
            iva_amount=bd.iva,
            total_amount=bd.total,
            user_id=user.id,
            user_name=user.full_name,
            notes=payload.notes.strip(),
        )
        db.add(mov)
        db.flush()

    mov_loaded = db.scalar(
        select(KardexMovement)
        .options(joinedload(KardexMovement.product))
        .where(KardexMovement.id == mov.id)
    )
    return serialize_kardex_row(mov_loaded)


def verify_kardex_integrity(db: Session) -> dict:
    """Audit every product to verify current_stock == SUM(kardex_movements.qty_delta)."""
    products = db.scalars(select(Product)).all()
    discrepancies = []
    for p in products:
        k_sum = db.scalar(
            select(func.coalesce(func.sum(KardexMovement.qty_delta), 0)).where(
                KardexMovement.product_id == p.id
            )
        )
        k_val = r3(k_sum or 0)
        p_val = r3(p.current_stock)
        if k_val != p_val:
            discrepancies.append(
                {
                    "product_id": p.id,
                    "sku": p.sku_primary,
                    "product_stock": float(p_val),
                    "kardex_sum": float(k_val),
                }
            )
    return {
        "products_checked": len(products),
        "is_consistent": len(discrepancies) == 0,
        "discrepancies": discrepancies,
    }

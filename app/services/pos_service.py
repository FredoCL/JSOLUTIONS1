"""POS Sales, Cost/IVA/IEPS account breakdown, and Customer Returns with ACID Kardex sync."""

from __future__ import annotations

from datetime import date, datetime, time, timezone
from decimal import Decimal

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.database import atomic_transaction
from app.models import FiscalSettings, KardexMovement, Product, Sale, SaleItem
from app.schemas import SaleCreateRequest, SaleReturnCreateRequest
from app.security import AuthenticatedUser
from app.services.folios import next_kardex_folio, next_sale_folio
from app.services.tax_engine import calculate_sale_line_from_pvp, r2, r3, r4


def serialize_sale(sale: Sale) -> dict:
    total_subtotal = r2(sale.subtotal)
    total_cost = r2(sale.total_cost)
    gross_profit = r2(total_subtotal - total_cost)
    return {
        "id": sale.id,
        "sale_folio": sale.sale_folio,
        "status": sale.status,
        "payment_method": sale.payment_method,
        "amount_tendered": float(r2(sale.amount_tendered)),
        "change_due": float(r2(sale.change_due)),
        "total_cost": float(total_cost),
        "gross_profit": float(gross_profit),
        "subtotal": float(total_subtotal),
        "ieps_total": float(r2(sale.ieps_total)),
        "iva_total": float(r2(sale.iva_total)),
        "grand_total": float(r2(sale.grand_total)),
        "customer_name": sale.customer_name,
        "notes": sale.notes,
        "cashier_name": sale.cashier.full_name if sale.cashier else "",
        "created_at": sale.created_at.isoformat() if sale.created_at else None,
        "items": [
            {
                "id": it.id,
                "product_id": it.product_id,
                "sku_primary": it.product.sku_primary if it.product else "",
                "description": it.product.description if it.product else "",
                "presentation": it.product.presentation if it.product else "",
                "code_used": it.code_used,
                "qty": float(r3(it.qty)),
                "qty_returned": float(r3(it.qty_returned)),
                "qty_returnable": float(r3(Decimal(str(it.qty)) - Decimal(str(it.qty_returned)))),
                "unit_cost_charged": float(r4(it.unit_cost_charged)),
                "unit_price_pvp": float(r2(it.unit_price_pvp)),
                "iva_rate": float(it.iva_rate),
                "ieps_type": it.ieps_type,
                "ieps_value": float(it.ieps_value),
                "line_cost_total": float(r2(it.line_cost_total)),
                "line_subtotal": float(r2(it.line_subtotal)),
                "line_ieps": float(r2(it.line_ieps)),
                "line_iva": float(r2(it.line_iva)),
                "line_total": float(r2(it.line_total)),
                "line_margin": float(r2(Decimal(str(it.line_subtotal)) - Decimal(str(it.line_cost_total)))),
            }
            for it in sale.items
        ],
    }


def create_sale(db: Session, payload: SaleCreateRequest, user: AuthenticatedUser) -> dict:
    with atomic_transaction(db):
        fiscal = db.get(FiscalSettings, 1)
        allow_negative = bool(fiscal.allow_negative_stock) if fiscal else False

        folio = next_sale_folio(db)
        customer_name = (
            "Público General"
            if user.role_code == "CASHIER"
            else (payload.customer_name.strip() or "Público General")
        )
        sale = Sale(
            sale_folio=folio,
            status="COMPLETED",
            payment_method=payload.payment_method,
            amount_tendered=r2(payload.amount_tendered),
            change_due=Decimal("0.00"),
            total_cost=Decimal("0.00"),
            subtotal=Decimal("0.00"),
            ieps_total=Decimal("0.00"),
            iva_total=Decimal("0.00"),
            grand_total=Decimal("0.00"),
            customer_name=customer_name,
            notes=payload.notes.strip(),
            cashier_id=user.id,
        )
        db.add(sale)
        db.flush()

        cost_acc = Decimal("0.00")
        sub_acc = Decimal("0.00")
        ieps_acc = Decimal("0.00")
        iva_acc = Decimal("0.00")
        tot_acc = Decimal("0.00")

        for item in payload.items:
            prod = db.get(Product, item.product_id)
            if not prod or not prod.is_active:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Artículo id={item.product_id} no encontrado o inactivo",
                )

            qty_sold = r3(item.qty)
            stock_before = r3(prod.current_stock)
            if not allow_negative and qty_sold > stock_before:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Existencia insuficiente para '{prod.description}': disponible {stock_before}, solicitado {qty_sold}",
                )

            bd = calculate_sale_line_from_pvp(
                qty=qty_sold,
                unit_pvp=Decimal(str(prod.sale_price)),
                iva_rate=Decimal(str(prod.iva_rate)),
                ieps_type=prod.ieps_type,
                ieps_value=Decimal(str(prod.ieps_value)),
            )
            avg_cost_now = r4(prod.avg_cost)
            line_cost = r2(qty_sold * avg_cost_now)
            code_used = item.code_used.strip() or prod.sku_primary

            db.add(
                SaleItem(
                    sale_id=sale.id,
                    product_id=prod.id,
                    code_used=code_used,
                    qty=qty_sold,
                    qty_returned=Decimal("0.000"),
                    unit_cost_charged=avg_cost_now,
                    unit_price_pvp=r2(prod.sale_price),
                    iva_rate=prod.iva_rate,
                    ieps_type=prod.ieps_type,
                    ieps_value=prod.ieps_value,
                    line_cost_total=line_cost,
                    line_subtotal=bd.subtotal,
                    line_ieps=bd.ieps,
                    line_iva=bd.iva,
                    line_total=bd.total,
                )
            )

            stock_after = r3(stock_before - qty_sold)
            if not allow_negative and stock_after < Decimal("0.000"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Stock negativo no permitido por integridad de Kárdex ({prod.sku_primary})",
                )
            prod.current_stock = stock_after

            db.add(
                KardexMovement(
                    movement_type="SALE_OUT",
                    reference_type="SALE",
                    reference_folio=folio,
                    product_id=prod.id,
                    code_used=code_used,
                    stock_before=stock_before,
                    qty_delta=-qty_sold,
                    stock_after=stock_after,
                    unit_cost=avg_cost_now,
                    avg_cost_before=avg_cost_now,
                    avg_cost_after=avg_cost_now,
                    subtotal_amount=bd.subtotal,
                    ieps_amount=bd.ieps,
                    iva_amount=bd.iva,
                    total_amount=bd.total,
                    user_id=user.id,
                    user_name=user.full_name,
                    notes=f"Venta POS {folio} | Cliente: {sale.customer_name}",
                )
            )

            cost_acc += line_cost
            sub_acc += bd.subtotal
            ieps_acc += bd.ieps
            iva_acc += bd.iva
            tot_acc += bd.total

        sale.total_cost = r2(cost_acc)
        sale.subtotal = r2(sub_acc)
        sale.ieps_total = r2(ieps_acc)
        sale.iva_total = r2(iva_acc)
        sale.grand_total = r2(tot_acc)

        if payload.payment_method == "CASH" and sale.amount_tendered < sale.grand_total:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"El monto recibido (${sale.amount_tendered}) es menor al total de la cuenta (${sale.grand_total})",
            )

        if sale.amount_tendered < sale.grand_total:
            sale.amount_tendered = sale.grand_total
        sale.change_due = r2(sale.amount_tendered - sale.grand_total)
        db.flush()

    return get_sale(db, sale.id)


def create_sale_return(
    db: Session, sale_id: int, payload: SaleReturnCreateRequest, user: AuthenticatedUser
) -> dict:
    with atomic_transaction(db):
        sale = db.scalar(
            select(Sale)
            .options(joinedload(Sale.items).joinedload(SaleItem.product))
            .where(Sale.id == sale_id)
        )
        if not sale:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Venta no encontrada")
        if sale.status == "RETURNED":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Esta venta ya fue devuelta en su totalidad")

        items_by_id = {it.id: it for it in sale.items}
        return_folio = next_kardex_folio(db, "DEV")

        refund_sub = Decimal("0.00")
        refund_ieps = Decimal("0.00")
        refund_iva = Decimal("0.00")
        refund_tot = Decimal("0.00")

        for req_item in payload.items:
            si = items_by_id.get(req_item.sale_item_id)
            if not si:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"La partida {req_item.sale_item_id} no pertenece a la venta {sale.sale_folio}",
                )
            qty_ret = r3(req_item.qty_return)
            returnable = r3(Decimal(str(si.qty)) - Decimal(str(si.qty_returned)))
            if qty_ret > returnable:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"No se puede devolver {qty_ret}; máximo disponible por devolver: {returnable}",
                )

            bd = calculate_sale_line_from_pvp(
                qty=qty_ret,
                unit_pvp=Decimal(str(si.unit_price_pvp)),
                iva_rate=Decimal(str(si.iva_rate)),
                ieps_type=si.ieps_type,
                ieps_value=Decimal(str(si.ieps_value)),
            )

            prod = db.get(Product, si.product_id)
            if not prod:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")

            stock_before = r3(prod.current_stock)
            stock_after = r3(stock_before + qty_ret)
            prod.current_stock = stock_after
            si.qty_returned = r3(Decimal(str(si.qty_returned)) + qty_ret)

            db.add(
                KardexMovement(
                    movement_type="CUSTOMER_RETURN_IN",
                    reference_type="CUSTOMER_RETURN",
                    reference_folio=return_folio,
                    product_id=prod.id,
                    code_used=si.code_used,
                    stock_before=stock_before,
                    qty_delta=qty_ret,
                    stock_after=stock_after,
                    unit_cost=r4(si.unit_cost_charged),
                    avg_cost_before=r4(prod.avg_cost),
                    avg_cost_after=r4(prod.avg_cost),
                    subtotal_amount=bd.subtotal,
                    ieps_amount=bd.ieps,
                    iva_amount=bd.iva,
                    total_amount=bd.total,
                    user_id=user.id,
                    user_name=user.full_name,
                    notes=f"Devolución de cliente sobre {sale.sale_folio} | Motivo: {payload.reason.strip()}",
                )
            )
            refund_sub += bd.subtotal
            refund_ieps += bd.ieps
            refund_iva += bd.iva
            refund_tot += bd.total

        all_returned = all(r3(it.qty_returned) >= r3(it.qty) for it in sale.items)
        sale.status = "RETURNED" if all_returned else "PARTIAL_RETURN"
        db.flush()

    sale_data = get_sale(db, sale.id)
    sale_data["last_return"] = {
        "return_folio": return_folio,
        "refund_subtotal": float(r2(refund_sub)),
        "refund_ieps": float(r2(refund_ieps)),
        "refund_iva": float(r2(refund_iva)),
        "refund_total": float(r2(refund_tot)),
    }
    return sale_data


def get_sale(db: Session, sale_id: int) -> dict:
    sale = db.scalar(
        select(Sale)
        .options(
            joinedload(Sale.cashier),
            joinedload(Sale.items).joinedload(SaleItem.product),
        )
        .where(Sale.id == sale_id)
    )
    if not sale:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Venta no encontrada")
    return serialize_sale(sale)


def list_sales(
    db: Session,
    folio: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
) -> list[dict]:
    stmt = (
        select(Sale)
        .options(
            joinedload(Sale.cashier),
            joinedload(Sale.items).joinedload(SaleItem.product),
        )
        .order_by(Sale.created_at.desc(), Sale.id.desc())
    )
    if folio:
        stmt = stmt.where(Sale.sale_folio.ilike(f"%{folio.strip()}%"))
    if date_from:
        stmt = stmt.where(Sale.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        stmt = stmt.where(Sale.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))

    sales = db.scalars(stmt).unique().all()
    return [serialize_sale(s) for s in sales]

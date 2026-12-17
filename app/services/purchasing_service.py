"""
Mandatory Purchasing Flow:
  1. Purchase Orders (Pedidos por Proveedor) -> OPEN / PARTIAL / RECEIVED / CANCELLED
  2. Merchandise Receptions (Recepciones) -> STRICTLY linked to an existing Purchase Order
  3. Confirmed Entries (Entradas) -> Cost recalculation (Weighted Avg), stock update, and Kardex RECEPTION_IN
"""

from __future__ import annotations

from datetime import date, datetime, time, timezone
from decimal import Decimal

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.database import atomic_transaction
from app.models import (
    KardexMovement,
    Product,
    PurchaseOrder,
    PurchaseOrderItem,
    Reception,
    ReceptionItem,
    Supplier,
)
from app.schemas import PurchaseOrderCreateRequest, ReceptionCreateRequest
from app.security import AuthenticatedUser
from app.services.folios import next_entry_folio, next_order_number, next_reception_folio
from app.services.tax_engine import (
    calculate_purchase_line,
    calculate_weighted_avg_cost,
    r2,
    r3,
    r4,
)


def serialize_purchase_order(po: PurchaseOrder) -> dict:
    return {
        "id": po.id,
        "order_number": po.order_number,
        "supplier_id": po.supplier_id,
        "supplier_name": po.supplier.business_name if po.supplier else "",
        "supplier_code": po.supplier.code if po.supplier else "",
        "status": po.status,
        "expected_date": po.expected_date.isoformat() if po.expected_date else None,
        "notes": po.notes,
        "estimated_subtotal": float(r2(po.estimated_subtotal)),
        "estimated_ieps": float(r2(po.estimated_ieps)),
        "estimated_iva": float(r2(po.estimated_iva)),
        "estimated_total": float(r2(po.estimated_total)),
        "created_by_name": po.creator.full_name if po.creator else "",
        "created_at": po.created_at.isoformat() if po.created_at else None,
        "items": [
            {
                "id": it.id,
                "product_id": it.product_id,
                "sku_primary": it.product.sku_primary if it.product else "",
                "primary_barcode": it.product.primary_barcode if it.product else None,
                "description": it.product.description if it.product else "",
                "presentation": it.product.presentation if it.product else "",
                "qty_ordered": float(r3(it.qty_ordered)),
                "qty_received": float(r3(it.qty_received)),
                "qty_pending": float(r3(Decimal(str(it.qty_ordered)) - Decimal(str(it.qty_received)))),
                "agreed_unit_cost": float(r4(it.agreed_unit_cost)),
                "iva_rate": float(it.iva_rate),
                "ieps_type": it.ieps_type,
                "ieps_value": float(it.ieps_value),
            }
            for it in po.items
        ],
    }


def serialize_reception(rec: Reception) -> dict:
    return {
        "id": rec.id,
        "reception_folio": rec.reception_folio,
        "entry_folio": rec.entry_folio,
        "status": getattr(rec, "status", "CONFIRMED"),
        "purchase_order_id": rec.purchase_order_id,
        "order_number": rec.purchase_order.order_number if rec.purchase_order else "",
        "supplier_id": rec.supplier_id,
        "supplier_name": rec.supplier.business_name if rec.supplier else "",
        "invoice_number": rec.invoice_number,
        "notes": rec.notes,
        "total_pieces": float(r3(rec.total_pieces)),
        "subtotal": float(r2(rec.subtotal)),
        "ieps_total": float(r2(rec.ieps_total)),
        "iva_total": float(r2(rec.iva_total)),
        "grand_total": float(r2(rec.grand_total)),
        "received_by_name": rec.receiver.full_name if rec.receiver else "",
        "received_at": rec.received_at.isoformat() if rec.received_at else None,
        "items": [
            {
                "id": it.id,
                "purchase_order_item_id": it.purchase_order_item_id,
                "product_id": it.product_id,
                "sku_primary": it.product.sku_primary if it.product else "",
                "description": it.product.description if it.product else "",
                "presentation": it.product.presentation if it.product else "",
                "qty_received": float(r3(it.qty_received)),
                "invoiced_unit_cost": float(r4(it.invoiced_unit_cost)),
                "iva_rate": float(it.iva_rate),
                "ieps_type": it.ieps_type,
                "ieps_value": float(it.ieps_value),
                "line_subtotal": float(r2(it.line_subtotal)),
                "line_ieps": float(r2(it.line_ieps)),
                "line_iva": float(r2(it.line_iva)),
                "line_total": float(r2(it.line_total)),
                "avg_cost_after": float(r4(it.avg_cost_after)),
            }
            for it in rec.items
        ],
    }


def create_purchase_order(
    db: Session, payload: PurchaseOrderCreateRequest, user: AuthenticatedUser
) -> dict:
    with atomic_transaction(db):
        sup = db.get(Supplier, payload.supplier_id)
        if not sup or not sup.is_active:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Proveedor no encontrado o inactivo")

        order_num = next_order_number(db)
        po = PurchaseOrder(
            order_number=order_num,
            supplier_id=sup.id,
            status="OPEN",
            expected_date=payload.expected_date,
            notes=payload.notes.strip(),
            created_by=user.id,
        )
        db.add(po)
        db.flush()

        sub_acc = Decimal("0.00")
        ieps_acc = Decimal("0.00")
        iva_acc = Decimal("0.00")
        tot_acc = Decimal("0.00")

        seen_products: set[int] = set()
        for item in payload.items:
            if item.product_id in seen_products:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="No repita el mismo artículo en líneas separadas dentro del mismo pedido",
                )
            seen_products.add(item.product_id)

            prod = db.get(Product, item.product_id)
            if not prod or not prod.is_active:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Artículo id={item.product_id} no encontrado o inactivo",
                )

            qty_ord = r3(item.qty_ordered)
            cost_ag = r4(item.agreed_unit_cost)
            bd = calculate_purchase_line(qty_ord, cost_ag, prod.iva_rate, prod.ieps_type, prod.ieps_value)
            sub_acc += bd.subtotal
            ieps_acc += bd.ieps
            iva_acc += bd.iva
            tot_acc += bd.total

            db.add(
                PurchaseOrderItem(
                    purchase_order_id=po.id,
                    product_id=prod.id,
                    qty_ordered=qty_ord,
                    qty_received=Decimal("0.000"),
                    agreed_unit_cost=cost_ag,
                    iva_rate=prod.iva_rate,
                    ieps_type=prod.ieps_type,
                    ieps_value=prod.ieps_value,
                )
            )

        po.estimated_subtotal = r2(sub_acc)
        po.estimated_ieps = r2(ieps_acc)
        po.estimated_iva = r2(iva_acc)
        po.estimated_total = r2(tot_acc)
        db.flush()

    return get_purchase_order(db, po.id)


def get_purchase_order(db: Session, po_id: int) -> dict:
    po = db.scalar(
        select(PurchaseOrder)
        .options(
            joinedload(PurchaseOrder.supplier),
            joinedload(PurchaseOrder.creator),
            joinedload(PurchaseOrder.items).joinedload(PurchaseOrderItem.product),
        )
        .where(PurchaseOrder.id == po_id)
    )
    if not po:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pedido no encontrado")
    return serialize_purchase_order(po)


def list_purchase_orders(
    db: Session,
    supplier_id: int | None = None,
    status_filter: str | None = None,
    order_number: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
) -> list[dict]:
    stmt = (
        select(PurchaseOrder)
        .options(
            joinedload(PurchaseOrder.supplier),
            joinedload(PurchaseOrder.creator),
            joinedload(PurchaseOrder.items).joinedload(PurchaseOrderItem.product),
        )
        .order_by(PurchaseOrder.created_at.desc(), PurchaseOrder.id.desc())
    )
    if supplier_id:
        stmt = stmt.where(PurchaseOrder.supplier_id == supplier_id)
    if status_filter:
        stmt = stmt.where(PurchaseOrder.status == status_filter)
    if order_number:
        stmt = stmt.where(PurchaseOrder.order_number.ilike(f"%{order_number.strip()}%"))
    if date_from:
        stmt = stmt.where(PurchaseOrder.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        stmt = stmt.where(PurchaseOrder.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))

    orders = db.scalars(stmt).unique().all()
    return [serialize_purchase_order(o) for o in orders]


def cancel_purchase_order(db: Session, po_id: int) -> dict:
    with atomic_transaction(db):
        po = db.get(PurchaseOrder, po_id)
        if not po:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pedido no encontrado")
        if po.status != "OPEN":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Solo se pueden cancelar pedidos en estatus ABIERTO (estatus actual: {po.status})",
            )
        po.status = "CANCELLED"
        db.flush()
    return get_purchase_order(db, po_id)


def create_reception(
    db: Session, payload: ReceptionCreateRequest, user: AuthenticatedUser
) -> dict:
    """
    Confirm merchandise reception strictly linked to a prior Purchase Order.
    Updates PO progress, recalculates Weighted Average Cost, updates stock,
    registers the Reception/Entry, and creates RECEPTION_IN Kardex entries atomically.
    """
    invoice_num = payload.invoice_number.strip()
    if not invoice_num:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="El Número de Factura es obligatorio para confirmar la recepción",
        )
    if payload.invoice_number_confirm is not None:
        if invoice_num.upper() != payload.invoice_number_confirm.strip().upper():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Los números de factura no coinciden. Verifica la doble captura.",
            )

    with atomic_transaction(db):
        po = db.scalar(
            select(PurchaseOrder)
            .options(joinedload(PurchaseOrder.items))
            .where(PurchaseOrder.id == payload.purchase_order_id)
        )
        if not po:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Regla obligatoria: No se permiten recepciones sin un Pedido previo válido.",
            )
        if po.status not in ("OPEN", "PARTIAL"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"El pedido {po.order_number} no admite recepciones (estatus actual: {po.status})",
            )

        dup_inv = db.scalar(
            select(Reception.id).where(
                Reception.supplier_id == po.supplier_id,
                Reception.status == "CONFIRMED",
                Reception.invoice_number.ilike(invoice_num),
            )
        )
        if dup_inv:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Ya existe una entrada confirmada con la factura '{invoice_num}' para este proveedor.",
            )

        po_items_by_id = {it.id: it for it in po.items}
        base_rec_folio = next_reception_folio(db)
        base_ent_folio = next_entry_folio(db)
        rec_folio = f"PRE-{base_rec_folio}" if payload.is_preliminary else base_rec_folio
        ent_folio = f"PRE-{base_ent_folio}" if payload.is_preliminary else base_ent_folio

        pieces_acc = Decimal("0.000")
        sub_acc = Decimal("0.00")
        ieps_acc = Decimal("0.00")
        iva_acc = Decimal("0.00")
        tot_acc = Decimal("0.00")

        prepared_lines: list[tuple] = []
        seen_po_items: set[int] = set()
        for line in payload.items:
            if line.purchase_order_item_id in seen_po_items:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Partida de pedido duplicada en la recepción",
                )
            seen_po_items.add(line.purchase_order_item_id)

            poi = po_items_by_id.get(line.purchase_order_item_id)
            if not poi:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"La partida {line.purchase_order_item_id} no pertenece al pedido {po.order_number}",
                )

            qty_in = r3(line.qty_received)
            pending = r3(Decimal(str(poi.qty_ordered)) - Decimal(str(poi.qty_received)))
            if qty_in > pending:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Cantidad a recibir ({qty_in}) excede la cantidad pendiente ({pending}) del pedido",
                )

            prod = db.get(Product, poi.product_id)
            if not prod:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")

            cost_in = r4(line.invoiced_unit_cost)
            bd = calculate_purchase_line(
                qty_in, cost_in, prod.iva_rate, prod.ieps_type, prod.ieps_value
            )

            stock_before = r3(prod.current_stock)
            avg_before = r4(prod.avg_cost)
            avg_after = calculate_weighted_avg_cost(stock_before, avg_before, qty_in, cost_in)
            stock_after = r3(stock_before + qty_in)

            if not payload.is_preliminary:
                # Update Product inventory & costs
                prod.last_unit_cost = cost_in
                prod.avg_cost = avg_after
                prod.current_stock = stock_after

                # Update PO item received qty
                poi.qty_received = r3(Decimal(str(poi.qty_received)) + qty_in)

            prepared_lines.append((poi, prod, qty_in, cost_in, bd, stock_before, stock_after, avg_before, avg_after))
            pieces_acc += qty_in
            sub_acc += bd.subtotal
            ieps_acc += bd.ieps
            iva_acc += bd.iva
            tot_acc += bd.total

        rec = Reception(
            reception_folio=rec_folio,
            entry_folio=ent_folio,
            status="PRELIMINARY" if payload.is_preliminary else "CONFIRMED",
            purchase_order_id=po.id,
            supplier_id=po.supplier_id,
            invoice_number=invoice_num,
            notes=payload.notes.strip(),
            total_pieces=r3(pieces_acc),
            subtotal=r2(sub_acc),
            ieps_total=r2(ieps_acc),
            iva_total=r2(iva_acc),
            grand_total=r2(tot_acc),
            received_by=user.id,
        )
        db.add(rec)
        db.flush()

        for poi, prod, qty_in, cost_in, bd, stock_before, stock_after, avg_before, avg_after in prepared_lines:
            db.add(
                ReceptionItem(
                    reception_id=rec.id,
                    purchase_order_item_id=poi.id,
                    product_id=prod.id,
                    qty_received=qty_in,
                    invoiced_unit_cost=cost_in,
                    iva_rate=prod.iva_rate,
                    ieps_type=prod.ieps_type,
                    ieps_value=prod.ieps_value,
                    line_subtotal=bd.subtotal,
                    line_ieps=bd.ieps,
                    line_iva=bd.iva,
                    line_total=bd.total,
                    avg_cost_after=avg_after,
                )
            )

            if not payload.is_preliminary:
                db.add(
                    KardexMovement(
                        movement_type="RECEPTION_IN",
                        reference_type="RECEPTION",
                        reference_folio=rec_folio,
                        product_id=prod.id,
                        code_used=prod.sku_primary,
                        stock_before=stock_before,
                        qty_delta=qty_in,
                        stock_after=stock_after,
                        unit_cost=cost_in,
                        avg_cost_before=avg_before,
                        avg_cost_after=avg_after,
                        subtotal_amount=bd.subtotal,
                        ieps_amount=bd.ieps,
                        iva_amount=bd.iva,
                        total_amount=bd.total,
                        user_id=user.id,
                        user_name=user.full_name,
                        notes=f"Entrada {ent_folio} | Pedido {po.order_number} | Factura {invoice_num}",
                    )
                )

        if not payload.is_preliminary:
            # Update PO status based on remaining items
            all_received = all(
                r3(it.qty_received) >= r3(it.qty_ordered) for it in po.items
            )
            po.status = "RECEIVED" if all_received else "PARTIAL"
        db.flush()

    return get_reception(db, rec.id)


def confirm_preliminary_reception(
    db: Session, reception_id: int, user: AuthenticatedUser
) -> dict:
    """Confirm a PRELIMINARY reception, assigning final entry folio, updating inventory, PO, and Kardex."""
    with atomic_transaction(db):
        rec = db.scalar(
            select(Reception)
            .options(
                joinedload(Reception.items),
                joinedload(Reception.purchase_order).joinedload(PurchaseOrder.items),
            )
            .where(Reception.id == reception_id)
        )
        if not rec:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recepción preliminar no encontrada")
        if rec.status != "PRELIMINARY":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"La recepción {rec.reception_folio} ya fue confirmada",
            )

        po = rec.purchase_order
        if not po or po.status not in ("OPEN", "PARTIAL"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"El pedido {po.order_number if po else ''} ya no admite recepciones",
            )

        dup_inv = db.scalar(
            select(Reception.id).where(
                Reception.supplier_id == rec.supplier_id,
                Reception.status == "CONFIRMED",
                Reception.invoice_number.ilike(rec.invoice_number),
                Reception.id != rec.id,
            )
        )
        if dup_inv:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Ya existe una entrada confirmada con la factura '{rec.invoice_number}' para este proveedor.",
            )

        rec_folio = next_reception_folio(db)
        ent_folio = next_entry_folio(db)
        po_items_by_id = {it.id: it for it in po.items}

        for r_item in rec.items:
            poi = po_items_by_id.get(r_item.purchase_order_item_id)
            if not poi:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Partida de pedido no encontrada")

            qty_in = r3(r_item.qty_received)
            pending = r3(Decimal(str(poi.qty_ordered)) - Decimal(str(poi.qty_received)))
            if qty_in > pending:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Cantidad a recibir ({qty_in}) excede la cantidad pendiente ({pending}) del pedido",
                )

            prod = db.get(Product, r_item.product_id)
            if not prod:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Artículo no encontrado")

            cost_in = r4(r_item.invoiced_unit_cost)
            stock_before = r3(prod.current_stock)
            avg_before = r4(prod.avg_cost)
            avg_after = calculate_weighted_avg_cost(stock_before, avg_before, qty_in, cost_in)
            stock_after = r3(stock_before + qty_in)

            prod.last_unit_cost = cost_in
            prod.avg_cost = avg_after
            prod.current_stock = stock_after
            poi.qty_received = r3(Decimal(str(poi.qty_received)) + qty_in)
            r_item.avg_cost_after = avg_after

            db.add(
                KardexMovement(
                    movement_type="RECEPTION_IN",
                    reference_type="RECEPTION",
                    reference_folio=rec_folio,
                    product_id=prod.id,
                    code_used=prod.sku_primary,
                    stock_before=stock_before,
                    qty_delta=qty_in,
                    stock_after=stock_after,
                    unit_cost=cost_in,
                    avg_cost_before=avg_before,
                    avg_cost_after=avg_after,
                    subtotal_amount=r_item.line_subtotal,
                    ieps_amount=r_item.line_ieps,
                    iva_amount=r_item.line_iva,
                    total_amount=r_item.line_total,
                    user_id=user.id,
                    user_name=user.full_name,
                    notes=f"Entrada {ent_folio} | Pedido {po.order_number} | Factura {rec.invoice_number}",
                )
            )

        rec.reception_folio = rec_folio
        rec.entry_folio = ent_folio
        rec.status = "CONFIRMED"
        rec.received_by = user.id
        rec.received_at = datetime.now(timezone.utc)

        all_received = all(r3(it.qty_received) >= r3(it.qty_ordered) for it in po.items)
        po.status = "RECEIVED" if all_received else "PARTIAL"
        db.flush()

    return get_reception(db, rec.id)


def get_reception(db: Session, reception_id: int) -> dict:
    rec = db.scalar(
        select(Reception)
        .options(
            joinedload(Reception.purchase_order),
            joinedload(Reception.supplier),
            joinedload(Reception.receiver),
            joinedload(Reception.items).joinedload(ReceptionItem.product),
        )
        .where(Reception.id == reception_id)
    )
    if not rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recepción / Entrada no encontrada")
    return serialize_reception(rec)


def list_entries(
    db: Session,
    supplier_id: int | None = None,
    order_number: str | None = None,
    invoice_number: str | None = None,
    product_query: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
) -> list[dict]:
    stmt = (
        select(Reception)
        .options(
            joinedload(Reception.purchase_order),
            joinedload(Reception.supplier),
            joinedload(Reception.receiver),
            joinedload(Reception.items).joinedload(ReceptionItem.product),
        )
        .where(Reception.status == "CONFIRMED")
        .order_by(Reception.received_at.desc(), Reception.id.desc())
    )
    if supplier_id:
        stmt = stmt.where(Reception.supplier_id == supplier_id)
    if invoice_number:
        stmt = stmt.where(Reception.invoice_number.ilike(f"%{invoice_number.strip()}%"))
    if order_number:
        stmt = stmt.join(Reception.purchase_order).where(
            PurchaseOrder.order_number.ilike(f"%{order_number.strip()}%")
        )
    if date_from:
        stmt = stmt.where(Reception.received_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        stmt = stmt.where(Reception.received_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))

    rows = db.scalars(stmt).unique().all()
    if product_query and product_query.strip():
        q = product_query.strip().lower()
        rows = [
            r
            for r in rows
            if any(
                q in (it.product.sku_primary or "").lower()
                or q in (it.product.description or "").lower()
                or q in (it.product.primary_barcode or "").lower()
                for it in r.items
                if it.product
            )
        ]
    return [serialize_reception(r) for r in rows]

"""Realistic seed data generator for immediate out-of-the-box POS + ERP testing."""

from __future__ import annotations

import json
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import atomic_transaction
from app.models import (
    FiscalSettings,
    KardexMovement,
    Product,
    ProductCode,
    PurchaseOrder,
    PurchaseOrderItem,
    Reception,
    ReceptionItem,
    Role,
    Sale,
    SaleItem,
    Supplier,
    User,
)
from app.security import ROLE_PERMISSIONS, hash_password
from app.services.tax_engine import (
    calculate_purchase_line,
    calculate_sale_line_from_pvp,
    calculate_weighted_avg_cost,
    r2,
    r3,
    r4,
)


def seed_database_if_empty(db: Session) -> None:
    """Populate realistic retail ERP + POS data if no roles exist yet."""
    existing_roles = db.scalar(select(func.count(Role.id)))
    if existing_roles and existing_roles > 0:
        return

    with atomic_transaction(db):
        # 1. Roles
        role_defs = [
            ("ADMIN", "Administrador / Sistema", "Acceso total al sistema, roles, usuarios y parámetros fiscales."),
            ("PURCHASING_MANAGER", "Gerente de Compras", "Proveedores, altas/modificaciones de artículos, códigos, precios, IVA/IEPS y pedidos."),
            ("CASHIER", "Cajero / Operador POS", "Ventas POS, devoluciones de clientes y consulta de precios/existencias."),
            ("WAREHOUSE", "Almacén / Recepción", "Consulta de pedidos, recepciones ligadas a pedido, consulta de entradas y movimientos de kárdex."),
        ]
        roles_map: dict[str, Role] = {}
        for code, name, desc in role_defs:
            role = Role(
                code=code,
                name=name,
                description=desc,
                permissions_json=json.dumps(ROLE_PERMISSIONS[code]),
            )
            db.add(role)
            db.flush()
            roles_map[code] = role

        # 2. Users (password = <role>123 or admin123 for effortless demo login)
        user_defs = [
            ("admin", "Carlos Mendoza (Admin)", "admin@nexopos.mx", "admin123", "ADMIN"),
            ("compras", "Elena Ríos (Compras)", "compras@nexopos.mx", "compras123", "PURCHASING_MANAGER"),
            ("caja1", "Sofía Navarro (Caja 1)", "caja1@nexopos.mx", "caja123", "CASHIER"),
            ("almacen", "Miguel Torres (Almacén)", "almacen@nexopos.mx", "almacen123", "WAREHOUSE"),
        ]
        users_map: dict[str, User] = {}
        for username, full_name, email, pwd, rcode in user_defs:
            u = User(
                username=username,
                full_name=full_name,
                email=email,
                password_hash=hash_password(pwd),
                role_id=roles_map[rcode].id,
                is_active=True,
            )
            db.add(u)
            db.flush()
            users_map[username] = u

        admin_u = users_map["admin"]
        compras_u = users_map["compras"]
        almacen_u = users_map["almacen"]
        caja_u = users_map["caja1"]

        # 3. Fiscal Settings
        db.add(
            FiscalSettings(
                id=1,
                company_name="Comercializadora Retail del Centro S.A. de C.V.",
                rfc="CRC210415K92",
                fiscal_address="Av. Reforma #420, Col. Juárez, CDMX",
                default_iva_rate=Decimal("0.1600"),
                currency_code="MXN",
                allow_negative_stock=False,
                updated_by=admin_u.id,
            )
        )

        # 4. Suppliers
        suppliers_data = [
            ("PROV-001", "Distribuidora Bebidas del Valle S.A.", "DBV180912AA1", "Roberto Garza", "55-4120-8810", "ventas@bebidasvalle.mx", 15),
            ("PROV-002", "Abarrotes y Granos Nacionales S.A.", "AGN150322BB8", "Lucía Paredes", "55-3910-4421", "pedidos@granosnacionales.mx", 30),
            ("PROV-003", "Botanas y Confitería Suprema S. de R.L.", "BCS191105CC4", "Fernando Cruz", "55-8821-1090", "contacto@botanassuprema.mx", 15),
            ("PROV-004", "Lácteos y Refrigerados San Miguel", "LRS200210DD7", "Patricia Vega", "55-7712-3300", "distribucion@sanmiguel.mx", 7),
        ]
        suppliers: dict[str, Supplier] = {}
        for code, bname, rfc, contact, phone, email, terms in suppliers_data:
            s = Supplier(
                code=code,
                business_name=bname,
                rfc=rfc,
                contact_name=contact,
                phone=phone,
                email=email,
                payment_terms_days=terms,
            )
            db.add(s)
            db.flush()
            suppliers[code] = s

        # 5. Products with varied IVA (0%, 16%), IEPS (NONE, RATE, QUOTA), and multiple codes
        # (sku, barcode, desc, pres, cat, sup_code, cost, iva, ieps_type, ieps_val, pvp, stock, min_stock, alt_codes)
        products_seed = [
            (
                "BEB-001", "7501055300075", "Refresco Cola Clásico 600ml", "Botella", "Bebidas",
                "PROV-001", Decimal("11.2000"), Decimal("0.1600"), "QUOTA", Decimal("0.9442"),
                Decimal("20.00"), Decimal("48.000"), Decimal("12.000"),
                [("INT-COLA600", "INTERNAL", None, "Código interno anterior"), ("BV-RC600", "SUPPLIER", "PROV-001", "Clave catálogo Bebidas del Valle")],
            ),
            (
                "BEB-002", "7501055362110", "Agua Mineral Natural 1.5L", "Botella", "Bebidas",
                "PROV-001", Decimal("9.5000"), Decimal("0.0000"), "NONE", Decimal("0.0000"),
                Decimal("16.00"), Decimal("36.000"), Decimal("10.000"),
                [("BV-AGUA15", "SUPPLIER", "PROV-001", "Clave proveedor agua")],
            ),
            (
                "BEB-003", "7501064191305", "Cerveza Artesanal Ámbar 355ml", "Lata", "Licores y Cervezas",
                "PROV-001", Decimal("22.5000"), Decimal("0.1600"), "RATE", Decimal("0.2650"),
                Decimal("45.00"), Decimal("24.000"), Decimal("12.000"),
                [("INT-CERV-AMB", "INTERNAL", None, "Código pasillo fríos"), ("BV-CA355", "SUPPLIER", "PROV-001", "SKU proveedor")],
            ),
            (
                "BOT-001", "7501011131026", "Papas Fritas Saladas 170g", "Paquete", "Botanas",
                "PROV-003", Decimal("19.0000"), Decimal("0.1600"), "RATE", Decimal("0.0800"),
                Decimal("38.00"), Decimal("30.000"), Decimal("8.000"),
                [("BCS-PF170", "SUPPLIER", "PROV-003", "Clave Botanas Suprema")],
            ),
            (
                "BOT-002", "7501000153107", "Galletas Chocolate Doble 240g", "Paquete", "Botanas",
                "PROV-003", Decimal("16.5000"), Decimal("0.0000"), "RATE", Decimal("0.0800"),
                Decimal("29.00"), Decimal("25.000"), Decimal("6.000"),
                [("INT-GAL240", "INTERNAL", None, "Clave interna mostrador"), ("BCS-GC240", "SUPPLIER", "PROV-003", "Clave proveedor")],
            ),
            (
                "ABA-001", "7501020540123", "Arroz Súper Extra 1kg", "Kilogramo", "Abarrotes",
                "PROV-002", Decimal("21.0000"), Decimal("0.0000"), "NONE", Decimal("0.0000"),
                Decimal("32.00"), Decimal("60.000"), Decimal("15.000"),
                [("AGN-ARR1K", "SUPPLIER", "PROV-002", "Clave bulto/kilo")],
            ),
            (
                "ABA-002", "7501032400215", "Aceite Vegetal Comestible 1L", "Botella", "Abarrotes",
                "PROV-002", Decimal("34.0000"), Decimal("0.0000"), "NONE", Decimal("0.0000"),
                Decimal("49.00"), Decimal("40.000"), Decimal("10.000"),
                [("AGN-ACE1L", "SUPPLIER", "PROV-002", "Clave proveedor aceite")],
            ),
            (
                "ABA-003", "7501052471105", "Café Soluble Tostado 200g", "Frasco", "Abarrotes",
                "PROV-002", Decimal("68.0000"), Decimal("0.0000"), "NONE", Decimal("0.0000"),
                Decimal("105.00"), Decimal("18.000"), Decimal("5.000"),
                [("INT-CAFE200", "INTERNAL", None, "Clave interna anaquel A"), ("AGN-CAF200", "SUPPLIER", "PROV-002", "Clave Granos Nacionales")],
            ),
            (
                "LAC-001", "7501020512342", "Leche Entera Ultrapasteurizada 1L", "Caja", "Lácteos",
                "PROV-004", Decimal("18.5000"), Decimal("0.0000"), "NONE", Decimal("0.0000"),
                Decimal("27.00"), Decimal("50.000"), Decimal("15.000"),
                [("LRS-LE1L", "SUPPLIER", "PROV-004", "Clave San Miguel")],
            ),
            (
                "HIG-001", "7501006551129", "Detergente Multiusos 1kg", "Bolsa", "Limpieza",
                "PROV-002", Decimal("24.0000"), Decimal("0.1600"), "NONE", Decimal("0.0000"),
                Decimal("42.00"), Decimal("32.000"), Decimal("8.000"),
                [("INT-DET1K", "INTERNAL", None, "Código limpieza"), ("AGN-DET1K", "SUPPLIER", "PROV-002", "Clave proveedor")],
            ),
        ]

        products_map: dict[str, Product] = {}
        for (
            sku, barcode, desc, pres, cat, sup_code, cost, iva, ieps_t, ieps_v, pvp, stock, min_s, alt_codes
        ) in products_seed:
            sup = suppliers[sup_code]
            p = Product(
                sku_primary=sku,
                primary_barcode=barcode,
                description=desc,
                presentation=pres,
                category=cat,
                primary_supplier_id=sup.id,
                last_unit_cost=cost,
                avg_cost=cost,
                iva_rate=iva,
                ieps_type=ieps_t,
                ieps_value=ieps_v,
                sale_price=pvp,
                current_stock=stock,
                min_stock=min_s,
                is_active=True,
                created_by=compras_u.id,
            )
            db.add(p)
            db.flush()
            products_map[sku] = p

            # Primary internal code + barcode
            db.add(
                ProductCode(
                    product_id=p.id,
                    code=sku,
                    code_type="INTERNAL",
                    is_primary=True,
                    notes="Código interno principal",
                    created_by=compras_u.id,
                )
            )
            if barcode:
                db.add(
                    ProductCode(
                        product_id=p.id,
                        code=barcode,
                        code_type="BARCODE",
                        is_primary=True,
                        notes="Código de barras EAN-13",
                        created_by=compras_u.id,
                    )
                )
            for acode, atype, asup, anotes in alt_codes:
                db.add(
                    ProductCode(
                        product_id=p.id,
                        code=acode,
                        code_type=atype,
                        supplier_id=suppliers[asup].id if asup else None,
                        notes=anotes,
                        is_primary=False,
                        created_by=compras_u.id,
                    )
                )

            # Initial Kardex entry backing current_stock
            bd = calculate_purchase_line(stock, cost, iva, ieps_t, ieps_v)
            db.add(
                KardexMovement(
                    movement_type="ADJUSTMENT_IN",
                    reference_type="INITIAL_LOAD",
                    reference_folio="INI-2026-0001",
                    product_id=p.id,
                    code_used=sku,
                    stock_before=Decimal("0.000"),
                    qty_delta=stock,
                    stock_after=stock,
                    unit_cost=cost,
                    avg_cost_before=Decimal("0.0000"),
                    avg_cost_after=cost,
                    subtotal_amount=bd.subtotal,
                    ieps_amount=bd.ieps,
                    iva_amount=bd.iva,
                    total_amount=bd.total,
                    user_id=admin_u.id,
                    user_name=admin_u.full_name,
                    notes="Carga inicial de inventario semilla",
                )
            )

        db.flush()

        # 6. Purchase Orders (1 OPEN ready to receive, 1 PARTIAL with a real Reception + Entry)
        # PO 1: OPEN for Distribuidora Bebidas del Valle
        po1_items_spec = [
            (products_map["BEB-001"], Decimal("24.000"), Decimal("11.5000")),
            (products_map["BEB-002"], Decimal("20.000"), Decimal("9.5000")),
            (products_map["BEB-003"], Decimal("12.000"), Decimal("23.0000")),
        ]
        po1_sub = Decimal("0.00")
        po1_ieps = Decimal("0.00")
        po1_iva = Decimal("0.00")
        po1_tot = Decimal("0.00")
        for prod, q_ord, u_cost in po1_items_spec:
            bd = calculate_purchase_line(q_ord, u_cost, prod.iva_rate, prod.ieps_type, prod.ieps_value)
            po1_sub += bd.subtotal
            po1_ieps += bd.ieps
            po1_iva += bd.iva
            po1_tot += bd.total

        po1 = PurchaseOrder(
            order_number="PED-2026-0001",
            supplier_id=suppliers["PROV-001"].id,
            status="OPEN",
            expected_date=date.today() + timedelta(days=2),
            notes="Reposición semanal de bebidas y cervezas",
            estimated_subtotal=r2(po1_sub),
            estimated_ieps=r2(po1_ieps),
            estimated_iva=r2(po1_iva),
            estimated_total=r2(po1_tot),
            created_by=compras_u.id,
        )
        db.add(po1)
        db.flush()
        for prod, q_ord, u_cost in po1_items_spec:
            db.add(
                PurchaseOrderItem(
                    purchase_order_id=po1.id,
                    product_id=prod.id,
                    qty_ordered=q_ord,
                    qty_received=Decimal("0.000"),
                    agreed_unit_cost=u_cost,
                    iva_rate=prod.iva_rate,
                    ieps_type=prod.ieps_type,
                    ieps_value=prod.ieps_value,
                )
            )

        # PO 2: PARTIAL for Abarrotes y Granos Nacionales + Reception REC-2026-0001
        po2_items_spec = [
            (products_map["ABA-001"], Decimal("30.000"), Decimal("21.0000")),
            (products_map["HIG-001"], Decimal("20.000"), Decimal("24.5000")),
        ]
        po2_sub = Decimal("0.00")
        po2_ieps = Decimal("0.00")
        po2_iva = Decimal("0.00")
        po2_tot = Decimal("0.00")
        for prod, q_ord, u_cost in po2_items_spec:
            bd = calculate_purchase_line(q_ord, u_cost, prod.iva_rate, prod.ieps_type, prod.ieps_value)
            po2_sub += bd.subtotal
            po2_ieps += bd.ieps
            po2_iva += bd.iva
            po2_tot += bd.total

        po2 = PurchaseOrder(
            order_number="PED-2026-0002",
            supplier_id=suppliers["PROV-002"].id,
            status="PARTIAL",
            expected_date=date.today(),
            notes="Pedido abarrotes y limpieza (entrega parcial recibida)",
            estimated_subtotal=r2(po2_sub),
            estimated_ieps=r2(po2_ieps),
            estimated_iva=r2(po2_iva),
            estimated_total=r2(po2_tot),
            created_by=compras_u.id,
        )
        db.add(po2)
        db.flush()

        poi2_rows: list[PurchaseOrderItem] = []
        for prod, q_ord, u_cost in po2_items_spec:
            poi = PurchaseOrderItem(
                purchase_order_id=po2.id,
                product_id=prod.id,
                qty_ordered=q_ord,
                qty_received=Decimal("15.000") if prod.sku_primary == "ABA-001" else Decimal("0.000"),
                agreed_unit_cost=u_cost,
                iva_rate=prod.iva_rate,
                ieps_type=prod.ieps_type,
                ieps_value=prod.ieps_value,
            )
            db.add(poi)
            db.flush()
            poi2_rows.append(poi)

        # Seed Reception for ABA-001 (15 kg @ 22.00)
        aba1 = products_map["ABA-001"]
        rec_qty = Decimal("15.000")
        rec_cost = Decimal("22.0000")
        rec_bd = calculate_purchase_line(rec_qty, rec_cost, aba1.iva_rate, aba1.ieps_type, aba1.ieps_value)
        s_before = aba1.current_stock
        c_before = aba1.avg_cost
        c_after = calculate_weighted_avg_cost(s_before, c_before, rec_qty, rec_cost)
        s_after = r3(s_before + rec_qty)

        rec1 = Reception(
            reception_folio="REC-2026-0001",
            entry_folio="ENT-2026-0001",
            purchase_order_id=po2.id,
            supplier_id=suppliers["PROV-002"].id,
            invoice_number="FAC-AGN-88421",
            notes="Primera entrega parcial de arroz; detergente queda pendiente.",
            total_pieces=rec_qty,
            subtotal=rec_bd.subtotal,
            ieps_total=rec_bd.ieps,
            iva_total=rec_bd.iva,
            grand_total=rec_bd.total,
            received_by=almacen_u.id,
        )
        db.add(rec1)
        db.flush()
        db.add(
            ReceptionItem(
                reception_id=rec1.id,
                purchase_order_item_id=poi2_rows[0].id,
                product_id=aba1.id,
                qty_received=rec_qty,
                invoiced_unit_cost=rec_cost,
                iva_rate=aba1.iva_rate,
                ieps_type=aba1.ieps_type,
                ieps_value=aba1.ieps_value,
                line_subtotal=rec_bd.subtotal,
                line_ieps=rec_bd.ieps,
                line_iva=rec_bd.iva,
                line_total=rec_bd.total,
                avg_cost_after=c_after,
            )
        )
        aba1.last_unit_cost = rec_cost
        aba1.avg_cost = c_after
        aba1.current_stock = s_after
        db.add(
            KardexMovement(
                movement_type="RECEPTION_IN",
                reference_type="RECEPTION",
                reference_folio=rec1.reception_folio,
                product_id=aba1.id,
                code_used=aba1.sku_primary,
                stock_before=s_before,
                qty_delta=rec_qty,
                stock_after=s_after,
                unit_cost=rec_cost,
                avg_cost_before=c_before,
                avg_cost_after=c_after,
                subtotal_amount=rec_bd.subtotal,
                ieps_amount=rec_bd.ieps,
                iva_amount=rec_bd.iva,
                total_amount=rec_bd.total,
                user_id=almacen_u.id,
                user_name=almacen_u.full_name,
                notes=f"Entrada {rec1.entry_folio} | Pedido {po2.order_number} | Factura {rec1.invoice_number}",
            )
        )

        # 7. Seed 1 Completed POS Sale (VTA-2026-0001)
        sale_lines = [
            (products_map["BEB-001"], "7501055300075", Decimal("2.000")),
            (products_map["BOT-001"], "7501011131026", Decimal("1.000")),
            (products_map["LAC-001"], "LAC-001", Decimal("2.000")),
        ]
        s_cost_tot = Decimal("0.00")
        s_sub = Decimal("0.00")
        s_ieps = Decimal("0.00")
        s_iva = Decimal("0.00")
        s_tot = Decimal("0.00")

        sale = Sale(
            sale_folio="VTA-2026-0001",
            status="COMPLETED",
            payment_method="CASH",
            amount_tendered=Decimal("200.00"),
            change_due=Decimal("0.00"),
            total_cost=Decimal("0.00"),
            subtotal=Decimal("0.00"),
            ieps_total=Decimal("0.00"),
            iva_total=Decimal("0.00"),
            grand_total=Decimal("0.00"),
            customer_name="Público General",
            notes="Venta mostrador turno matutino",
            cashier_id=caja_u.id,
        )
        db.add(sale)
        db.flush()

        for prod, code_used, qty in sale_lines:
            bd = calculate_sale_line_from_pvp(qty, prod.sale_price, prod.iva_rate, prod.ieps_type, prod.ieps_value)
            line_cost = r2(qty * prod.avg_cost)
            db.add(
                SaleItem(
                    sale_id=sale.id,
                    product_id=prod.id,
                    code_used=code_used,
                    qty=qty,
                    qty_returned=Decimal("0.000"),
                    unit_cost_charged=r4(prod.avg_cost),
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
            st_before = prod.current_stock
            st_after = r3(st_before - qty)
            prod.current_stock = st_after

            db.add(
                KardexMovement(
                    movement_type="SALE_OUT",
                    reference_type="SALE",
                    reference_folio=sale.sale_folio,
                    product_id=prod.id,
                    code_used=code_used,
                    stock_before=st_before,
                    qty_delta=-qty,
                    stock_after=st_after,
                    unit_cost=r4(prod.avg_cost),
                    avg_cost_before=r4(prod.avg_cost),
                    avg_cost_after=r4(prod.avg_cost),
                    subtotal_amount=bd.subtotal,
                    ieps_amount=bd.ieps,
                    iva_amount=bd.iva,
                    total_amount=bd.total,
                    user_id=caja_u.id,
                    user_name=caja_u.full_name,
                    notes=f"Venta POS {sale.sale_folio}",
                )
            )
            s_cost_tot += line_cost
            s_sub += bd.subtotal
            s_ieps += bd.ieps
            s_iva += bd.iva
            s_tot += bd.total

        sale.total_cost = r2(s_cost_tot)
        sale.subtotal = r2(s_sub)
        sale.ieps_total = r2(s_ieps)
        sale.iva_total = r2(s_iva)
        sale.grand_total = r2(s_tot)
        sale.change_due = r2(Decimal("200.00") - sale.grand_total)

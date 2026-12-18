"""End-to-end tests for ACID transactions, RBAC, Tax Engine, Purchasing Flow, POS, and Kardex."""

from __future__ import annotations

import os
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_erp_pos.db"
    monkeypatch.setenv("ERP_DATABASE_URL", f"sqlite:///{db_file.as_posix()}")

    # Reload modules so engine points to isolated temp DB
    import importlib
    import app.config as cfg
    import app.database as db_mod
    import app.main as main_mod

    importlib.reload(cfg)
    importlib.reload(db_mod)
    import app.models
    importlib.reload(app.models)
    import app.seed
    importlib.reload(app.seed)
    importlib.reload(main_mod)

    with TestClient(main_mod.app) as tc:
        yield tc


def _login(client: TestClient, username: str, password: str) -> dict[str, str]:
    res = client.post("/api/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200, res.text
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_tax_engine_exact_math():
    from app.services.tax_engine import (
        calculate_purchase_line,
        calculate_sale_line_from_pvp,
        calculate_weighted_avg_cost,
    )

    # IEPS RATE (8%) + IVA (16%) on base + IEPS
    p_bd = calculate_purchase_line(
        qty=Decimal("10"),
        unit_cost_net=Decimal("100.0000"),
        iva_rate=Decimal("0.1600"),
        ieps_type="RATE",
        ieps_value=Decimal("0.0800"),
    )
    assert p_bd.subtotal == Decimal("1000.00")
    assert p_bd.ieps == Decimal("80.00")
    assert p_bd.iva == Decimal("172.80")  # (1000 + 80) * 0.16
    assert p_bd.total == Decimal("1252.80")

    # Inverse decomposition from PVP must sum exactly to Total
    s_bd = calculate_sale_line_from_pvp(
        qty=Decimal("3"),
        unit_pvp=Decimal("20.00"),
        iva_rate=Decimal("0.1600"),
        ieps_type="QUOTA",
        ieps_value=Decimal("0.9442"),
    )
    assert s_bd.subtotal + s_bd.ieps + s_bd.iva == s_bd.total
    assert s_bd.total == Decimal("60.00")

    # Weighted average cost: (48 * 11.20 + 24 * 12.10) / 72 = 11.5000
    avg = calculate_weighted_avg_cost(
        prev_stock=Decimal("48"),
        prev_avg_cost=Decimal("11.2000"),
        qty_in=Decimal("24"),
        unit_cost_in=Decimal("12.1000"),
    )
    assert avg == Decimal("11.5000")


def test_rbac_permissions(client: TestClient):
    cashier_hdr = _login(client, "caja1", "caja123")
    warehouse_hdr = _login(client, "almacen", "almacen123")
    purch_hdr = _login(client, "compras", "compras123")

    # Cashier cannot create products or purchase orders or receptions
    r1 = client.post(
        "/api/purchase-orders",
        headers=cashier_hdr,
        json={"supplier_id": 1, "items": [{"product_id": 1, "qty_ordered": 5, "agreed_unit_cost": 10}]},
    )
    assert r1.status_code == 403

    r2 = client.post(
        "/api/receptions",
        headers=cashier_hdr,
        json={"purchase_order_id": 1, "invoice_number": "F-1", "items": [{"purchase_order_item_id": 1, "qty_received": 1, "invoiced_unit_cost": 10}]},
    )
    assert r2.status_code == 403

    # Warehouse cannot sell in POS or manage users
    r3 = client.post(
        "/api/sales",
        headers=warehouse_hdr,
        json={"payment_method": "CASH", "amount_tendered": 100, "items": [{"product_id": 1, "qty": 1}]},
    )
    assert r3.status_code == 403

    r4 = client.get("/api/admin/users", headers=purch_hdr)
    assert r4.status_code == 403


def test_mandatory_purchasing_flow_and_weighted_avg_cost(client: TestClient):
    compras_hdr = _login(client, "compras", "compras123")
    almacen_hdr = _login(client, "almacen", "almacen123")

    # 1. Rule check: block orphan reception without valid PO
    orphan = client.post(
        "/api/receptions",
        headers=almacen_hdr,
        json={
            "purchase_order_id": 99999,
            "invoice_number": "FAC-ORPHAN",
            "notes": "Intento sin pedido",
            "items": [{"purchase_order_item_id": 1, "qty_received": 1, "invoiced_unit_cost": 10}],
        },
    )
    assert orphan.status_code == 400
    assert "Pedido previo" in orphan.json()["detail"]

    # 2. Fetch product BEB-002 (current_stock=36, avg_cost=9.50)
    prods = client.get("/api/kardex/search-products?q=BEB-002", headers=compras_hdr).json()
    beb2 = prods[0]
    assert beb2["current_stock"] == 36.0
    assert beb2["avg_cost"] == 9.5

    # 3. Create Purchase Order
    po_res = client.post(
        "/api/purchase-orders",
        headers=compras_hdr,
        json={
            "supplier_id": beb2["primary_supplier_id"],
            "notes": "Pedido prueba flujo",
            "items": [{"product_id": beb2["id"], "qty_ordered": 24, "agreed_unit_cost": 10.5}],
        },
    )
    assert po_res.status_code == 201, po_res.text
    po = po_res.json()
    assert po["status"] == "OPEN"
    po_item_id = po["items"][0]["id"]

    # 4. Partial Reception (12 of 24 @ 11.50) -> new avg cost = (36*9.5 + 12*11.5)/48 = 10.0
    rec1_res = client.post(
        "/api/receptions",
        headers=almacen_hdr,
        json={
            "purchase_order_id": po["id"],
            "invoice_number": "FAC-TEST-01",
            "notes": "Entrega parcial 1",
            "items": [{"purchase_order_item_id": po_item_id, "qty_received": 12, "invoiced_unit_cost": 11.5}],
        },
    )
    assert rec1_res.status_code == 201, rec1_res.text
    rec1 = rec1_res.json()
    assert rec1["total_pieces"] == 12.0
    assert rec1["items"][0]["avg_cost_after"] == 10.0

    po_after1 = client.get(f"/api/purchase-orders/{po['id']}", headers=almacen_hdr).json()
    assert po_after1["status"] == "PARTIAL"

    # 5. Exceeding pending qty (13 > 12 remaining) must fail atomically
    over = client.post(
        "/api/receptions",
        headers=almacen_hdr,
        json={
            "purchase_order_id": po["id"],
            "invoice_number": "FAC-TEST-02",
            "items": [{"purchase_order_item_id": po_item_id, "qty_received": 13, "invoiced_unit_cost": 11.5}],
        },
    )
    assert over.status_code == 400

    # 6. Complete remaining 12 -> PO becomes RECEIVED
    rec2_res = client.post(
        "/api/receptions",
        headers=almacen_hdr,
        json={
            "purchase_order_id": po["id"],
            "invoice_number": "FAC-TEST-02",
            "notes": "Entrega final",
            "items": [{"purchase_order_item_id": po_item_id, "qty_received": 12, "invoiced_unit_cost": 10.0}],
        },
    )
    assert rec2_res.status_code == 201
    po_after2 = client.get(f"/api/purchase-orders/{po['id']}", headers=almacen_hdr).json()
    assert po_after2["status"] == "RECEIVED"

    # 7. Entries queryable by invoice_number
    entries = client.get("/api/entries?invoice_number=FAC-TEST-01", headers=almacen_hdr).json()
    assert len(entries) == 1
    assert entries[0]["order_number"] == po["order_number"]


def test_multicode_search_soft_delete_and_pos_sale_return(client: TestClient):
    compras_hdr = _login(client, "compras", "compras123")
    caja_hdr = _login(client, "caja1", "caja123")

    # Search by alternate supplier code BV-RC600
    found = client.get("/api/kardex/search-products?q=BV-RC600", headers=caja_hdr).json()
    assert len(found) == 1
    prod = found[0]
    assert prod["sku_primary"] == "BEB-001"
    stock_initial = prod["current_stock"]

    # Add & soft-remove an internal code without losing history
    added = client.post(
        f"/api/products/{prod['id']}/codes",
        headers=compras_hdr,
        json={"code": "INT-TEMP-99", "code_type": "INTERNAL", "notes": "Código temporal"},
    )
    assert added.status_code == 201
    temp_code = next(c for c in added.json()["codes"] if c["code"] == "INT-TEMP-99")
    assert temp_code["is_active"] is True

    # Sell 2 units using that code in POS
    sale_res = client.post(
        "/api/sales",
        headers=caja_hdr,
        json={
            "payment_method": "CASH",
            "amount_tendered": 100.0,
            "items": [{"product_id": prod["id"], "code_used": "INT-TEMP-99", "qty": 2}],
        },
    )
    assert sale_res.status_code == 201, sale_res.text
    sale = sale_res.json()
    assert sale["grand_total"] == 40.0
    assert round(sale["subtotal"] + sale["ieps_total"] + sale["iva_total"], 2) == 40.0
    assert sale["ieps_total"] > 0
    assert sale["iva_total"] > 0
    assert sale["total_cost"] > 0

    # Deactivate internal code -> still visible as inactive in product report, Kardex keeps code_used
    deact = client.delete(
        f"/api/products/{prod['id']}/codes/{temp_code['id']}",
        headers=compras_hdr,
    )
    assert deact.status_code == 200
    assert any(c["code"] == "INT-TEMP-99" and not c["is_active"] for c in deact.json()["codes"])

    # Attempt overselling (stock rollback test)
    oversell = client.post(
        "/api/sales",
        headers=caja_hdr,
        json={
            "payment_method": "CASH",
            "amount_tendered": 99999.0,
            "items": [{"product_id": prod["id"], "code_used": "BEB-001", "qty": 9999}],
        },
    )
    assert oversell.status_code == 400

    # Cashier cannot perform returns (403); Manager/Admin performs return 1 of 2
    assert client.post(
        f"/api/sales/{sale['id']}/return",
        headers=caja_hdr,
        json={"reason": "Intento cajero", "items": [{"sale_item_id": sale["items"][0]["id"], "qty_return": 1}]},
    ).status_code == 403

    admin_hdr = _login(client, "admin", "admin123")
    ret_res = client.post(
        f"/api/sales/{sale['id']}/return",
        headers=admin_hdr,
        json={
            "reason": "Cliente cambió de sabor",
            "items": [{"sale_item_id": sale["items"][0]["id"], "qty_return": 1}],
        },
    )
    assert ret_res.status_code == 200, ret_res.text
    assert ret_res.json()["status"] == "PARTIAL_RETURN"

    # Full product report & Kardex integrity check (Cashier blocked from Kardex)
    assert client.get(f"/api/kardex/products/{prod['id']}/report", headers=caja_hdr).status_code == 403
    report = client.get(f"/api/kardex/products/{prod['id']}/report", headers=compras_hdr).json()
    assert report["product"]["current_stock"] == stock_initial - 1
    assert any(m["movement_type"] == "SALE_OUT" and m["code_used"] == "INT-TEMP-99" for m in report["kardex_movements"])
    assert any(m["movement_type"] == "CUSTOMER_RETURN_IN" for m in report["kardex_movements"])

    integrity = client.get("/api/kardex/integrity", headers=compras_hdr).json()
    assert integrity["is_consistent"] is True
    assert integrity["discrepancies"] == []


def test_purchasing_manager_delete_code_and_separate_history(client: TestClient):
    compras_hdr = _login(client, "compras", "compras123")
    caja_hdr = _login(client, "caja1", "caja123")
    almacen_hdr = _login(client, "almacen", "almacen123")

    # Fetch BEB-001
    prod = client.get("/api/kardex/search-products?q=BEB-001", headers=compras_hdr).json()[0]
    alt_code = next(c for c in prod["codes"] if c["code"] == "INT-COLA600")

    # Cashier & Warehouse cannot delete codes or view deleted-codes history
    assert client.delete(f"/api/products/{prod['id']}/codes/{alt_code['id']}", headers=caja_hdr).status_code == 403
    assert client.delete(f"/api/products/{prod['id']}/codes/{alt_code['id']}", headers=almacen_hdr).status_code == 403
    assert client.get("/api/deleted-codes", headers=caja_hdr).status_code == 403

    # Purchasing Manager deletes alternate internal code with explicit reason
    del_res = client.delete(
        f"/api/products/{prod['id']}/codes/{alt_code['id']}",
        headers=compras_hdr,
        params={"reason": "Código interno obsoleto"},
    )
    assert del_res.status_code == 200, del_res.text
    assert any(c["code"] == "INT-COLA600" and not c["is_active"] for c in del_res.json()["codes"])

    # Verify entry appears in separate deleted-codes history
    hist = client.get("/api/deleted-codes", headers=compras_hdr, params={"q": "INT-COLA600"}).json()
    assert len(hist) == 1
    entry = hist[0]
    assert entry["deleted_code"] == "INT-COLA600"
    assert entry["code_type"] == "INTERNAL"
    assert entry["product_sku"] == "BEB-001"
    assert entry["reason"] == "Código interno obsoleto"
    assert "Elena Ríos" in entry["deleted_by_name"]

    # Deleting primary SKU is blocked when it is the sole active INTERNAL code
    primary_internal = next(
        c for c in del_res.json()["codes"] if c["code"] == "BEB-001" and c["is_active"]
    )
    blocked = client.delete(f"/api/products/{prod['id']}/codes/{primary_internal['id']}", headers=compras_hdr)
    assert blocked.status_code == 400

    # Adding another INTERNAL code allows deleting the previous primary SKU (auto-promoting the new one)
    added = client.post(
        f"/api/products/{prod['id']}/codes",
        headers=compras_hdr,
        json={"code": "BEB-001-NEW", "code_type": "INTERNAL", "notes": "Nuevo SKU interno"},
    )
    assert added.status_code == 201
    del_primary = client.delete(
        f"/api/products/{prod['id']}/codes/{primary_internal['id']}",
        headers=compras_hdr,
        params={"reason": "Reemplazo de SKU principal"},
    )
    assert del_primary.status_code == 200, del_primary.text
    assert del_primary.json()["sku_primary"] == "BEB-001-NEW"

    hist_all = client.get("/api/deleted-codes", headers=compras_hdr, params={"code_type": "INTERNAL"}).json()
    assert len(hist_all) == 2
    assert hist_all[0]["deleted_code"] == "BEB-001"
    assert hist_all[0]["was_primary"] is True


def test_supplier_suspend_deactivate_delete_and_history(client: TestClient):
    compras_hdr = _login(client, "compras", "compras123")
    caja_hdr = _login(client, "caja1", "caja123")

    # Cashier cannot suspend/delete suppliers or view supplier history
    assert client.post("/api/suppliers/1/suspend", headers=caja_hdr, json={"reason": "test"}).status_code == 403
    assert client.delete("/api/suppliers/1", headers=caja_hdr).status_code == 403
    assert client.get("/api/suppliers/history", headers=caja_hdr).status_code == 403

    # Suspend supplier 1 (has linked products) -> is_active False + logged
    susp = client.post(
        "/api/suppliers/1/suspend",
        headers=compras_hdr,
        json={"reason": "Retraso en entregas"},
    )
    assert susp.status_code == 200, susp.text
    assert susp.json()["is_active"] is False

    # Hard delete of supplier 1 is blocked due to linked products/POs
    blocked_del = client.delete("/api/suppliers/1", headers=compras_hdr)
    assert blocked_del.status_code == 409

    # Reactivate supplier 1 -> is_active True + logged
    react = client.post(
        "/api/suppliers/1/reactivate",
        headers=compras_hdr,
        json={"reason": "Acuerdo restablecido"},
    )
    assert react.status_code == 200
    assert react.json()["is_active"] is True

    # Create a standalone supplier with no linked records, deactivate, then hard delete
    created = client.post(
        "/api/suppliers",
        headers=compras_hdr,
        json={"code": "PROV-TEMP", "business_name": "Proveedor Temporal S.A."},
    )
    assert created.status_code == 201
    temp_id = created.json()["id"]

    deact = client.post(
        f"/api/suppliers/{temp_id}/deactivate",
        headers=compras_hdr,
        json={"reason": "Fin de contrato"},
    )
    assert deact.status_code == 200
    assert deact.json()["is_active"] is False

    deleted = client.delete(
        f"/api/suppliers/{temp_id}",
        headers=compras_hdr,
        params={"reason": "Proveedor duplicado"},
    )
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True

    # Verify all 4 events are in /api/suppliers/history
    hist = client.get("/api/suppliers/history", headers=compras_hdr).json()
    actions = [h["action_type"] for h in hist]
    assert actions[:4] == ["DELETED", "DEACTIVATED", "REACTIVATED", "SUSPENDED"]
    assert hist[0]["supplier_code"] == "PROV-TEMP"
    assert hist[0]["reason"] == "Proveedor duplicado"


def test_cashier_publico_general_preliminary_reception_and_branches(client: TestClient):
    compras_hdr = _login(client, "compras", "compras123")
    almacen_hdr = _login(client, "almacen", "almacen123")
    caja_hdr = _login(client, "caja1", "caja123")

    # 1. Branches seeded with SUC-01
    branches = client.get("/api/branches", headers=compras_hdr).json()
    assert any(b["code"] == "SUC-01" for b in branches)

    # 2. Cashier sale always forces "Público General"
    prod = client.get("/api/kardex/search-products?q=BEB-001", headers=caja_hdr).json()[0]
    sale_res = client.post(
        "/api/sales",
        headers=caja_hdr,
        json={
            "payment_method": "CASH",
            "amount_tendered": 50.0,
            "customer_name": "Cliente Especial",
            "items": [{"product_id": prod["id"], "code_used": "BEB-001", "qty": 1}],
        },
    )
    assert sale_res.status_code == 201, sale_res.text
    assert sale_res.json()["customer_name"] == "Público General"

    # 3. Create PO and test double-invoice mismatch + preliminary reception -> confirm
    po = client.post(
        "/api/purchase-orders",
        headers=compras_hdr,
        json={
            "supplier_id": prod["primary_supplier_id"],
            "items": [{"product_id": prod["id"], "qty_ordered": 5, "agreed_unit_cost": 11.2}],
        },
    ).json()
    poi_id = po["items"][0]["id"]
    stock_before = client.get(f"/api/products/{prod['id']}", headers=almacen_hdr).json()["current_stock"]

    mismatch = client.post(
        "/api/receptions",
        headers=almacen_hdr,
        json={
            "purchase_order_id": po["id"],
            "invoice_number": "FAC-PRE-100",
            "invoice_number_confirm": "FAC-OTRA",
            "is_preliminary": True,
            "items": [{"purchase_order_item_id": poi_id, "qty_received": 5, "invoiced_unit_cost": 11.2}],
        },
    )
    assert mismatch.status_code == 400

    prelim = client.post(
        "/api/receptions",
        headers=almacen_hdr,
        json={
            "purchase_order_id": po["id"],
            "invoice_number": "FAC-PRE-100",
            "invoice_number_confirm": "FAC-PRE-100",
            "is_preliminary": True,
            "items": [{"purchase_order_item_id": poi_id, "qty_received": 5, "invoiced_unit_cost": 11.2}],
        },
    )
    assert prelim.status_code == 201, prelim.text
    assert prelim.json()["status"] == "PRELIMINARY"
    # Stock must NOT change while preliminary
    assert client.get(f"/api/products/{prod['id']}", headers=almacen_hdr).json()["current_stock"] == stock_before

    confirmed = client.post(f"/api/receptions/{prelim.json()['id']}/confirm", headers=almacen_hdr)
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "CONFIRMED"
    assert client.get(f"/api/products/{prod['id']}", headers=almacen_hdr).json()["current_stock"] == stock_before + 5


def test_expiry_and_shrinkage_tracking(client: TestClient):
    almacen_hdr = _login(client, "almacen", "almacen123")
    prod = client.get("/api/kardex/search-products?q=BEB-001", headers=almacen_hdr).json()[0]

    # PROXIMO without expiration_date must fail 422
    bad = client.post(
        "/api/expiry-shrinkage",
        headers=almacen_hdr,
        json={"branch_id": 1, "product_id": prod["id"], "status": "PROXIMO", "qty": 4},
    )
    assert bad.status_code == 422

    # Valid PROXIMO + MERMA
    res_p = client.post(
        "/api/expiry-shrinkage",
        headers=almacen_hdr,
        json={
            "branch_id": 1,
            "product_id": prod["id"],
            "status": "PROXIMO",
            "qty": 6,
            "expiration_date": "2027-01-15",
            "reason": "Próximo a caducar en anaquel",
        },
    )
    assert res_p.status_code == 201, res_p.text
    assert res_p.json()["branch_code"] == "SUC-01"
    assert res_p.json()["sku_primary"] == "BEB-001"
    assert res_p.json()["total_amount"] > 0

    res_m = client.post(
        "/api/expiry-shrinkage",
        headers=almacen_hdr,
        json={"branch_id": 1, "product_id": prod["id"], "status": "MERMA", "qty": 2, "reason": "Botella dañada"},
    )
    assert res_m.status_code == 201

    all_rows = client.get("/api/expiry-shrinkage", headers=almacen_hdr, params={"branch_id": 1}).json()
    assert len(all_rows) == 2
    assert {r["status"] for r in all_rows} == {"PROXIMO", "MERMA"}

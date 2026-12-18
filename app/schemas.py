"""Pydantic v2 request and response schemas."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field


# --- Auth & Admin ---
class LoginRequest(BaseModel):
    username: str = Field(min_length=2, max_length=50)
    password: str = Field(min_length=3, max_length=128)


class UserCreateRequest(BaseModel):
    username: str = Field(min_length=3, max_length=50)
    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=4, max_length=128)
    role_code: str = Field(min_length=2, max_length=32)


class UserUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    email: str | None = Field(default=None, min_length=5, max_length=120)
    role_code: str | None = Field(default=None, min_length=2, max_length=32)
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=4, max_length=128)


class BranchCreateRequest(BaseModel):
    code: str = Field(min_length=2, max_length=20)
    name: str = Field(min_length=2, max_length=100)
    address: str = ""


class BranchAssignmentRequest(BaseModel):
    user_id: int = Field(gt=0)
    branch_id: int = Field(gt=0)
    is_managerial: bool = False


class ZoneAssignmentRequest(BaseModel):
    zone_manager_id: int = Field(gt=0)
    supervisor_id: int = Field(gt=0)


class FiscalSettingsUpdateRequest(BaseModel):
    company_name: str = Field(min_length=2, max_length=150)
    rfc: str = Field(min_length=10, max_length=20)
    fiscal_address: str = ""
    contact_info: str = ""
    default_iva_rate: Decimal = Field(ge=0, le=1)
    currency_code: str = Field(default="MXN", min_length=3, max_length=10)
    allow_negative_stock: bool = False


# --- Suppliers ---
class SupplierCreateRequest(BaseModel):
    code: str = Field(min_length=2, max_length=32)
    business_name: str = Field(min_length=2, max_length=150)
    rfc: str = ""
    contact_name: str = ""
    phone: str = ""
    email: str = ""
    payment_terms_days: int = Field(default=0, ge=0)


class SupplierUpdateRequest(BaseModel):
    business_name: str | None = Field(default=None, min_length=2, max_length=150)
    rfc: str | None = None
    contact_name: str | None = None
    phone: str | None = None
    email: str | None = None
    payment_terms_days: int | None = Field(default=None, ge=0)
    is_active: bool | None = None


class SupplierActionRequest(BaseModel):
    reason: str = Field(default="", max_length=200)


# --- Catalog & Multi-code ---
class ProductCodeInput(BaseModel):
    code: str = Field(min_length=1, max_length=80)
    code_type: Literal["INTERNAL", "BARCODE", "SUPPLIER"]
    supplier_id: int | None = None
    notes: str = ""
    is_primary: bool = False


class ProductCreateRequest(BaseModel):
    sku_primary: str = Field(min_length=1, max_length=64)
    primary_barcode: str | None = Field(default=None, max_length=64)
    description: str = Field(min_length=2, max_length=255)
    presentation: str = Field(min_length=1, max_length=60)
    reception_presentation: str = Field(default="", max_length=60)
    pack_qty: Decimal = Field(default=Decimal("1.000"), gt=0)
    category: str = "General"
    primary_supplier_id: int
    last_unit_cost: Decimal = Field(default=Decimal("0.0000"), ge=0)
    iva_rate: Decimal = Field(default=Decimal("0.1600"), ge=0, le=1)
    ieps_type: Literal["NONE", "RATE", "QUOTA"] = "NONE"
    ieps_value: Decimal = Field(default=Decimal("0.0000"), ge=0)
    sale_price: Decimal = Field(ge=0)
    min_stock: Decimal = Field(default=Decimal("0.000"), ge=0)
    initial_stock: Decimal = Field(default=Decimal("0.000"), ge=0)
    extra_codes: list[ProductCodeInput] = Field(default_factory=list)


class ProductUpdateRequest(BaseModel):
    description: str | None = Field(default=None, min_length=2, max_length=255)
    presentation: str | None = Field(default=None, min_length=1, max_length=60)
    reception_presentation: str | None = Field(default=None, max_length=60)
    pack_qty: Decimal | None = Field(default=None, gt=0)
    category: str | None = None
    primary_supplier_id: int | None = None
    primary_barcode: str | None = None
    iva_rate: Decimal | None = Field(default=None, ge=0, le=1)
    ieps_type: Literal["NONE", "RATE", "QUOTA"] | None = None
    ieps_value: Decimal | None = Field(default=None, ge=0)
    sale_price: Decimal | None = Field(default=None, ge=0)
    min_stock: Decimal | None = Field(default=None, ge=0)
    is_active: bool | None = None
    reason: str = "Actualización desde Gerencia de Compras"


class BulkPriceItem(BaseModel):
    product_id: int | None = None
    code: str | None = None
    sale_price: Decimal = Field(ge=0)
    iva_rate: Decimal | None = Field(default=None, ge=0, le=1)
    ieps_type: Literal["NONE", "RATE", "QUOTA"] | None = None
    ieps_value: Decimal | None = Field(default=None, ge=0)


class BulkPriceUpdateRequest(BaseModel):
    reason: str = "Carga masiva de precios actualizados"
    items: list[BulkPriceItem] = Field(min_length=1)


class BulkProductCreateRequest(BaseModel):
    items: list[ProductCreateRequest] = Field(min_length=1)


# --- Purchasing: Orders -> Receptions -> Entries ---
class PurchaseOrderItemInput(BaseModel):
    product_id: int
    qty_ordered: Decimal = Field(gt=0)
    agreed_unit_cost: Decimal = Field(ge=0)


class PurchaseOrderCreateRequest(BaseModel):
    supplier_id: int
    expected_date: date | None = None
    notes: str = ""
    items: list[PurchaseOrderItemInput] = Field(min_length=1)


class ReceptionItemInput(BaseModel):
    purchase_order_item_id: int
    qty_received: Decimal = Field(gt=0)
    invoiced_unit_cost: Decimal = Field(ge=0)


class ReceptionCreateRequest(BaseModel):
    purchase_order_id: int = Field(gt=0)
    invoice_number: str = Field(min_length=1, max_length=80)
    invoice_number_confirm: str | None = Field(default=None, max_length=80)
    is_preliminary: bool = False
    notes: str = ""
    items: list[ReceptionItemInput] = Field(min_length=1)


# --- POS Sales & Returns ---
class SaleItemInput(BaseModel):
    product_id: int
    code_used: str = ""
    qty: Decimal = Field(gt=0)


class SaleCreateRequest(BaseModel):
    payment_method: Literal["CASH", "CARD", "TRANSFER", "RECHARGE", "VOUCHER", "MIXED"] = "CASH"
    amount_tendered: Decimal = Field(ge=0)
    customer_name: str = "Público General"
    notes: str = ""
    items: list[SaleItemInput] = Field(min_length=1)


class SaleReturnItemInput(BaseModel):
    sale_item_id: int
    qty_return: Decimal = Field(gt=0)


class SaleReturnCreateRequest(BaseModel):
    reason: str = Field(min_length=2, max_length=250)
    items: list[SaleReturnItemInput] = Field(min_length=1)


# --- Kardex Inventory Movements (Adjustments, Shrinkage, Transfers, Supplier Returns) ---
class InventoryMovementCreateRequest(BaseModel):
    product_id: int
    movement_type: Literal[
        "ADJUSTMENT_IN",
        "ADJUSTMENT_OUT",
        "SHRINKAGE_OUT",
        "SUPPLIER_RETURN_OUT",
        "TRANSFER_IN",
        "TRANSFER_OUT",
    ]
    qty: Decimal = Field(gt=0)
    unit_cost: Decimal | None = Field(default=None, ge=0)
    reference_folio: str = ""
    notes: str = Field(min_length=2, max_length=300)


class ExpiryShrinkageCreateRequest(BaseModel):
    branch_id: int = Field(default=1, ge=1)
    product_id: int = Field(gt=0)
    status: Literal["PROXIMO", "MERMA"]
    qty: Decimal = Field(gt=0)
    expiration_date: date | None = None
    unit_cost: Decimal | None = Field(default=None, ge=0)
    reason: str = Field(default="", max_length=160)


class ShiftOpenRequest(BaseModel):
    opening_cash: Decimal = Field(ge=0)
    manager_username: str = Field(min_length=2, max_length=50)
    manager_password: str = Field(min_length=3, max_length=128)


class ShiftCloseRequest(BaseModel):
    notes: str = Field(default="", max_length=300)

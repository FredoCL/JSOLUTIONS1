"""Relational SQLAlchemy ORM models for POS + ERP Retail & Inventory."""

from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Branch(Base):
    __tablename__ = "sucursales"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    address: Mapped[str] = mapped_column(Text, nullable=False, default="")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class Role(Base):
    __tablename__ = "roles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    permissions_json: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    users: Mapped[list["User"]] = relationship(back_populates="role")


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(50), unique=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role_id: Mapped[int] = mapped_column(ForeignKey("roles.id"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)

    role: Mapped["Role"] = relationship(back_populates="users")


class FiscalSettings(Base):
    __tablename__ = "fiscal_settings"
    __table_args__ = (CheckConstraint("id = 1", name="ck_fiscal_singleton"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    company_name: Mapped[str] = mapped_column(String(150), nullable=False)
    rfc: Mapped[str] = mapped_column(String(20), nullable=False)
    fiscal_address: Mapped[str] = mapped_column(Text, nullable=False, default="")
    contact_info: Mapped[str] = mapped_column(String(150), nullable=False, default="")
    default_iva_rate: Mapped[Decimal] = mapped_column(Numeric(6, 4), nullable=False, default=Decimal("0.1600"))
    currency_code: Mapped[str] = mapped_column(String(10), nullable=False, default="MXN")
    allow_negative_stock: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)


class Supplier(Base):
    __tablename__ = "suppliers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    business_name: Mapped[str] = mapped_column(String(150), nullable=False)
    rfc: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    contact_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    phone: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    email: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    payment_terms_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    products: Mapped[list["Product"]] = relationship(back_populates="primary_supplier")


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint("last_unit_cost >= 0", name="ck_product_last_cost"),
        CheckConstraint("avg_cost >= 0", name="ck_product_avg_cost"),
        CheckConstraint("iva_rate >= 0", name="ck_product_iva_rate"),
        CheckConstraint("ieps_type IN ('NONE', 'RATE', 'QUOTA')", name="ck_product_ieps_type"),
        CheckConstraint("ieps_value >= 0", name="ck_product_ieps_value"),
        CheckConstraint("sale_price >= 0", name="ck_product_sale_price"),
        CheckConstraint("min_stock >= 0", name="ck_product_min_stock"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sku_primary: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    primary_barcode: Mapped[str | None] = mapped_column(String(64), nullable=True)
    description: Mapped[str] = mapped_column(String(255), nullable=False)
    presentation: Mapped[str] = mapped_column(String(60), nullable=False)
    reception_presentation: Mapped[str] = mapped_column(String(60), nullable=False, default="")
    pack_qty: Mapped[Decimal] = mapped_column(Numeric(10, 3), nullable=False, default=Decimal("1.000"))
    category: Mapped[str] = mapped_column(String(80), nullable=False, default="General")
    primary_supplier_id: Mapped[int] = mapped_column(ForeignKey("suppliers.id"), nullable=False)

    last_unit_cost: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False, default=Decimal("0.0000"))
    avg_cost: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False, default=Decimal("0.0000"))
    iva_rate: Mapped[Decimal] = mapped_column(Numeric(6, 4), nullable=False, default=Decimal("0.1600"))
    ieps_type: Mapped[str] = mapped_column(String(16), nullable=False, default="NONE")
    ieps_value: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False, default=Decimal("0.0000"))
    sale_price: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))

    current_stock: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False, default=Decimal("0.000"))
    min_stock: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False, default=Decimal("0.000"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)

    primary_supplier: Mapped["Supplier"] = relationship(back_populates="products")
    codes: Mapped[list["ProductCode"]] = relationship(back_populates="product", cascade="all, delete-orphan")


class ProductCode(Base):
    __tablename__ = "product_codes"
    __table_args__ = (
        CheckConstraint("code_type IN ('INTERNAL', 'BARCODE', 'SUPPLIER')", name="ck_product_code_type"),
        Index(
            "uq_active_product_code",
            "code",
            unique=True,
            sqlite_where=text("is_active = 1"),
            postgresql_where=text("is_active = TRUE"),
        ),
        Index("idx_product_codes_lookup", "product_id", "code_type", "is_active"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    code: Mapped[str] = mapped_column(String(80), nullable=False)
    code_type: Mapped[str] = mapped_column(String(24), nullable=False)
    supplier_id: Mapped[int | None] = mapped_column(ForeignKey("suppliers.id"), nullable=True)
    notes: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    is_primary: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    deactivated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    deactivated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    product: Mapped["Product"] = relationship(back_populates="codes")
    supplier: Mapped["Supplier | None"] = relationship()


class DeletedCodeLog(Base):
    __tablename__ = "deleted_code_logs"
    __table_args__ = (
        Index("idx_deleted_codes_date", "deleted_at"),
        Index("idx_deleted_codes_code", "deleted_code"),
        Index("idx_deleted_codes_product", "product_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    product_sku: Mapped[str] = mapped_column(String(64), nullable=False)
    product_description: Mapped[str] = mapped_column(String(255), nullable=False)
    product_code_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    deleted_code: Mapped[str] = mapped_column(String(80), nullable=False)
    code_type: Mapped[str] = mapped_column(String(24), nullable=False)
    supplier_id: Mapped[int | None] = mapped_column(ForeignKey("suppliers.id"), nullable=True)
    supplier_name: Mapped[str] = mapped_column(String(150), nullable=False, default="")
    notes: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    was_primary: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    reason: Mapped[str] = mapped_column(String(200), nullable=False, default="Eliminado por Gerencia de Compras")
    deleted_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    deleted_by_name: Mapped[str] = mapped_column(String(120), nullable=False)
    deleted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    product: Mapped["Product"] = relationship()
    supplier: Mapped["Supplier | None"] = relationship()
    user: Mapped["User"] = relationship()


class SupplierStatusLog(Base):
    __tablename__ = "supplier_status_logs"
    __table_args__ = (
        CheckConstraint(
            "action_type IN ('SUSPENDED', 'DEACTIVATED', 'DELETED', 'REACTIVATED')",
            name="ck_supplier_log_action",
        ),
        Index("idx_supplier_logs_date", "performed_at"),
        Index("idx_supplier_logs_code", "supplier_code"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    supplier_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    supplier_code: Mapped[str] = mapped_column(String(32), nullable=False)
    business_name: Mapped[str] = mapped_column(String(150), nullable=False)
    rfc: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    action_type: Mapped[str] = mapped_column(String(24), nullable=False)
    reason: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    performed_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    performed_by_name: Mapped[str] = mapped_column(String(120), nullable=False)
    performed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    user: Mapped["User"] = relationship()


class PriceChangeLog(Base):
    __tablename__ = "price_change_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    old_sale_price: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    new_sale_price: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    old_iva_rate: Mapped[Decimal] = mapped_column(Numeric(6, 4), nullable=False)
    new_iva_rate: Mapped[Decimal] = mapped_column(Numeric(6, 4), nullable=False)
    old_ieps_type: Mapped[str] = mapped_column(String(16), nullable=False)
    new_ieps_type: Mapped[str] = mapped_column(String(16), nullable=False)
    old_ieps_value: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    new_ieps_value: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    reason: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    changed_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"
    __table_args__ = (
        CheckConstraint("status IN ('OPEN', 'PARTIAL', 'RECEIVED', 'CANCELLED')", name="ck_po_status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    order_number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("sucursales.id"), nullable=True, default=1)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("suppliers.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="OPEN")
    expected_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    estimated_subtotal: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    estimated_ieps: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    estimated_iva: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    estimated_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)

    supplier: Mapped["Supplier"] = relationship()
    creator: Mapped["User"] = relationship()
    items: Mapped[list["PurchaseOrderItem"]] = relationship(back_populates="purchase_order", cascade="all, delete-orphan")
    receptions: Mapped[list["Reception"]] = relationship(back_populates="purchase_order")


class PurchaseOrderItem(Base):
    __tablename__ = "purchase_order_items"
    __table_args__ = (
        CheckConstraint("qty_ordered > 0", name="ck_poi_qty_ordered"),
        CheckConstraint("qty_received >= 0", name="ck_poi_qty_received"),
        CheckConstraint("qty_received <= qty_ordered", name="ck_poi_qty_not_exceeded"),
        CheckConstraint("agreed_unit_cost >= 0", name="ck_poi_agreed_cost"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    purchase_order_id: Mapped[int] = mapped_column(ForeignKey("purchase_orders.id", ondelete="CASCADE"), nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    qty_ordered: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    qty_received: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False, default=Decimal("0.000"))
    agreed_unit_cost: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    iva_rate: Mapped[Decimal] = mapped_column(Numeric(6, 4), nullable=False)
    ieps_type: Mapped[str] = mapped_column(String(16), nullable=False)
    ieps_value: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)

    purchase_order: Mapped["PurchaseOrder"] = relationship(back_populates="items")
    product: Mapped["Product"] = relationship()


class Reception(Base):
    __tablename__ = "receptions"
    __table_args__ = (CheckConstraint("total_pieces > 0", name="ck_reception_pieces"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    reception_folio: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    entry_folio: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="CONFIRMED")
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("sucursales.id"), nullable=True, default=1)
    purchase_order_id: Mapped[int] = mapped_column(ForeignKey("purchase_orders.id"), nullable=False)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("suppliers.id"), nullable=False)
    invoice_number: Mapped[str] = mapped_column(String(80), nullable=False)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    total_pieces: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    ieps_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    iva_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    grand_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    received_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    purchase_order: Mapped["PurchaseOrder"] = relationship(back_populates="receptions")
    supplier: Mapped["Supplier"] = relationship()
    receiver: Mapped["User"] = relationship()
    items: Mapped[list["ReceptionItem"]] = relationship(back_populates="reception", cascade="all, delete-orphan")


class ReceptionItem(Base):
    __tablename__ = "reception_items"
    __table_args__ = (
        CheckConstraint("qty_received > 0", name="ck_rec_item_qty"),
        CheckConstraint("invoiced_unit_cost >= 0", name="ck_rec_item_cost"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    reception_id: Mapped[int] = mapped_column(ForeignKey("receptions.id", ondelete="CASCADE"), nullable=False)
    purchase_order_item_id: Mapped[int] = mapped_column(ForeignKey("purchase_order_items.id"), nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    qty_received: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    invoiced_unit_cost: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    iva_rate: Mapped[Decimal] = mapped_column(Numeric(6, 4), nullable=False)
    ieps_type: Mapped[str] = mapped_column(String(16), nullable=False)
    ieps_value: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    line_subtotal: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    line_ieps: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    line_iva: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    line_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    avg_cost_after: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)

    reception: Mapped["Reception"] = relationship(back_populates="items")
    product: Mapped["Product"] = relationship()


class Sale(Base):
    __tablename__ = "sales"
    __table_args__ = (
        CheckConstraint("status IN ('COMPLETED', 'PARTIAL_RETURN', 'RETURNED')", name="ck_sale_status"),
        CheckConstraint("payment_method IN ('CASH', 'CARD', 'TRANSFER', 'RECHARGE', 'VOUCHER', 'MIXED')", name="ck_sale_payment_method"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sale_folio: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="COMPLETED")
    payment_method: Mapped[str] = mapped_column(String(24), nullable=False)
    amount_tendered: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    change_due: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    total_cost: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    ieps_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    iva_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    grand_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    customer_name: Mapped[str] = mapped_column(String(120), nullable=False, default="Público General")
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    cashier_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    cashier: Mapped["User"] = relationship()
    items: Mapped[list["SaleItem"]] = relationship(back_populates="sale", cascade="all, delete-orphan")


class SaleItem(Base):
    __tablename__ = "sale_items"
    __table_args__ = (
        CheckConstraint("qty > 0", name="ck_sale_item_qty"),
        CheckConstraint("qty_returned >= 0", name="ck_sale_item_returned"),
        CheckConstraint("qty_returned <= qty", name="ck_sale_item_returned_cap"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id", ondelete="CASCADE"), nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    code_used: Mapped[str] = mapped_column(String(80), nullable=False)
    qty: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    qty_returned: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False, default=Decimal("0.000"))
    unit_cost_charged: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    unit_price_pvp: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    iva_rate: Mapped[Decimal] = mapped_column(Numeric(6, 4), nullable=False)
    ieps_type: Mapped[str] = mapped_column(String(16), nullable=False)
    ieps_value: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    line_cost_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    line_subtotal: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    line_ieps: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    line_iva: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    line_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)

    sale: Mapped["Sale"] = relationship(back_populates="items")
    product: Mapped["Product"] = relationship()


class KardexMovement(Base):
    __tablename__ = "kardex_movements"
    __table_args__ = (
        CheckConstraint(
            "movement_type IN ('RECEPTION_IN', 'SALE_OUT', 'CUSTOMER_RETURN_IN', "
            "'SUPPLIER_RETURN_OUT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', "
            "'SHRINKAGE_OUT', 'TRANSFER_IN', 'TRANSFER_OUT')",
            name="ck_kardex_movement_type",
        ),
        CheckConstraint("qty_delta <> 0", name="ck_kardex_qty_nonzero"),
        Index("idx_kardex_prod_date", "product_id", "created_at", "id"),
        Index("idx_kardex_type_date", "movement_type", "created_at"),
        Index("idx_kardex_folio", "reference_folio"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    movement_type: Mapped[str] = mapped_column(String(32), nullable=False)
    reference_type: Mapped[str] = mapped_column(String(32), nullable=False)
    reference_folio: Mapped[str] = mapped_column(String(40), nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    code_used: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    stock_before: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    qty_delta: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    stock_after: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    unit_cost: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    avg_cost_before: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    avg_cost_after: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    subtotal_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    ieps_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    iva_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    total_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    user_name: Mapped[str] = mapped_column(String(120), nullable=False)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")

    product: Mapped["Product"] = relationship()
    user: Mapped["User"] = relationship()


class ExpiryShrinkageLog(Base):
    __tablename__ = "movimientos_caducidad_merma"
    __table_args__ = (
        CheckConstraint("status IN ('PROXIMO', 'MERMA')", name="ck_exp_shrink_status"),
        CheckConstraint("qty > 0", name="ck_exp_shrink_qty"),
        Index("idx_exp_shrink_branch_date", "branch_id", "created_at"),
        Index("idx_exp_shrink_status", "status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    folio: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    branch_id: Mapped[int] = mapped_column(ForeignKey("sucursales.id"), nullable=False, default=1)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    user_name: Mapped[str] = mapped_column(String(120), nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    qty: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    expiration_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    days_remaining: Mapped[int | None] = mapped_column(Integer, nullable=True)
    unit_cost: Mapped[Decimal] = mapped_column(Numeric(14, 4), nullable=False)
    total_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    reason: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    branch: Mapped["Branch"] = relationship()
    product: Mapped["Product"] = relationship()
    user: Mapped["User"] = relationship()


class UserBranchAssignment(Base):
    __tablename__ = "asignacion_usuario_sucursal"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    branch_id: Mapped[int] = mapped_column(ForeignKey("sucursales.id", ondelete="CASCADE"), nullable=False)
    is_managerial: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    user: Mapped["User"] = relationship()
    branch: Mapped["Branch"] = relationship()


class ZoneSupervisorAssignment(Base):
    __tablename__ = "jerarquia_zona_supervisor"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    zone_manager_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    supervisor_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class CashierShift(Base):
    __tablename__ = "turnos_caja"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    cashier_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    cashier_name: Mapped[str] = mapped_column(String(120), nullable=False)
    authorized_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    authorized_by_name: Mapped[str] = mapped_column(String(120), nullable=False)
    opening_cash: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    base_liquidated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="OPEN")
    cash_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    card_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    transfer_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    recharge_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    voucher_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    mixed_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    grand_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0.00"))
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

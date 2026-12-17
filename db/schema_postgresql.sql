-- ============================================================================
-- Esquema Relacional POS + ERP Retail & Inventarios (Referencia PostgreSQL 16+)
-- Garantiza integridad referencial, trazabilidad histórica y transacciones ACID
-- ============================================================================

CREATE TABLE roles (
    id              SERIAL PRIMARY KEY,
    code            VARCHAR(32) NOT NULL UNIQUE, -- ADMIN, PURCHASING_MANAGER, CASHIER, WAREHOUSE
    name            VARCHAR(80) NOT NULL,
    description     TEXT NOT NULL DEFAULT '',
    permissions_json TEXT NOT NULL,              -- Matriz granular de permisos
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
    id              SERIAL PRIMARY KEY,
    username        VARCHAR(50) NOT NULL UNIQUE,
    full_name       VARCHAR(120) NOT NULL,
    email           VARCHAR(120) NOT NULL UNIQUE,
    password_hash   VARCHAR(255) NOT NULL,
    role_id         INTEGER NOT NULL REFERENCES roles(id),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE fiscal_settings (
    id                  INTEGER PRIMARY KEY CHECK (id = 1),
    company_name        VARCHAR(150) NOT NULL,
    rfc                 VARCHAR(20) NOT NULL,
    fiscal_address      TEXT NOT NULL DEFAULT '',
    default_iva_rate    NUMERIC(6,4) NOT NULL DEFAULT 0.1600,
    currency_code       VARCHAR(10) NOT NULL DEFAULT 'MXN',
    allow_negative_stock BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by          INTEGER REFERENCES users(id),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE suppliers (
    id              SERIAL PRIMARY KEY,
    code            VARCHAR(32) NOT NULL UNIQUE,
    business_name   VARCHAR(150) NOT NULL,
    rfc             VARCHAR(20) NOT NULL DEFAULT '',
    contact_name    VARCHAR(120) NOT NULL DEFAULT '',
    phone           VARCHAR(40) NOT NULL DEFAULT '',
    email           VARCHAR(120) NOT NULL DEFAULT '',
    payment_terms_days INTEGER NOT NULL DEFAULT 0,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE products (
    id                  SERIAL PRIMARY KEY,
    sku_primary         VARCHAR(64) NOT NULL UNIQUE,
    primary_barcode     VARCHAR(64),
    description         VARCHAR(255) NOT NULL,
    presentation        VARCHAR(60) NOT NULL, -- Pieza, Caja, Paquete, Kilogramo, Litro
    category            VARCHAR(80) NOT NULL DEFAULT 'General',
    primary_supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
    last_unit_cost      NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (last_unit_cost >= 0),
    avg_cost            NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (avg_cost >= 0),
    iva_rate            NUMERIC(6,4) NOT NULL DEFAULT 0.1600 CHECK (iva_rate >= 0),
    ieps_type           VARCHAR(16) NOT NULL DEFAULT 'NONE' CHECK (ieps_type IN ('NONE', 'RATE', 'QUOTA')),
    ieps_value          NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (ieps_value >= 0),
    sale_price          NUMERIC(14,2) NOT NULL CHECK (sale_price >= 0), -- PVP con impuestos
    current_stock       NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (current_stock >= 0),
    min_stock           NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_by          INTEGER REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Múltiples códigos internos, códigos de barras y códigos alternos / de proveedor
-- Soft-delete con is_active=FALSE para conservar historial sin perder trazabilidad
CREATE TABLE product_codes (
    id              SERIAL PRIMARY KEY,
    product_id      INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    code            VARCHAR(80) NOT NULL,
    code_type       VARCHAR(24) NOT NULL CHECK (code_type IN ('INTERNAL', 'BARCODE', 'SUPPLIER')),
    supplier_id     INTEGER REFERENCES suppliers(id),
    notes           VARCHAR(160) NOT NULL DEFAULT '',
    is_primary      BOOLEAN NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_by      INTEGER REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deactivated_by  INTEGER REFERENCES users(id),
    deactivated_at  TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_active_product_code
    ON product_codes (code)
    WHERE is_active = TRUE;

CREATE INDEX idx_product_codes_product ON product_codes(product_id, code_type, is_active);

-- Historial aparte de códigos eliminados (auditoría gerencia de compras)
CREATE TABLE deleted_code_logs (
    id                  SERIAL PRIMARY KEY,
    product_id          INTEGER NOT NULL REFERENCES products(id),
    product_sku         VARCHAR(64) NOT NULL,
    product_description VARCHAR(255) NOT NULL,
    product_code_id     INTEGER,
    deleted_code        VARCHAR(80) NOT NULL,
    code_type           VARCHAR(24) NOT NULL,
    supplier_id         INTEGER REFERENCES suppliers(id),
    supplier_name       VARCHAR(150) NOT NULL DEFAULT '',
    notes               VARCHAR(160) NOT NULL DEFAULT '',
    was_primary         BOOLEAN NOT NULL DEFAULT FALSE,
    reason              VARCHAR(200) NOT NULL DEFAULT 'Eliminado por Gerencia de Compras',
    deleted_by          INTEGER NOT NULL REFERENCES users(id),
    deleted_by_name     VARCHAR(120) NOT NULL,
    deleted_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_deleted_codes_date ON deleted_code_logs(deleted_at DESC);
CREATE INDEX idx_deleted_codes_code ON deleted_code_logs(deleted_code);
CREATE INDEX idx_deleted_codes_product ON deleted_code_logs(product_id);

-- Historial de bajas, suspensiones y eliminaciones de proveedores
CREATE TABLE supplier_status_logs (
    id                SERIAL PRIMARY KEY,
    supplier_id       INTEGER,
    supplier_code     VARCHAR(32) NOT NULL,
    business_name     VARCHAR(150) NOT NULL,
    rfc               VARCHAR(20) NOT NULL DEFAULT '',
    action_type       VARCHAR(24) NOT NULL CHECK (action_type IN ('SUSPENDED', 'DEACTIVATED', 'DELETED', 'REACTIVATED')),
    reason            VARCHAR(200) NOT NULL DEFAULT '',
    performed_by      INTEGER NOT NULL REFERENCES users(id),
    performed_by_name VARCHAR(120) NOT NULL,
    performed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_supplier_logs_date ON supplier_status_logs(performed_at DESC);
CREATE INDEX idx_supplier_logs_code ON supplier_status_logs(supplier_code);

-- Historial de cambios de precios/impuestos (auditoría gerencia de compras)
CREATE TABLE price_change_logs (
    id              SERIAL PRIMARY KEY,
    product_id      INTEGER NOT NULL REFERENCES products(id),
    old_sale_price  NUMERIC(14,2) NOT NULL,
    new_sale_price  NUMERIC(14,2) NOT NULL,
    old_iva_rate    NUMERIC(6,4) NOT NULL,
    new_iva_rate    NUMERIC(6,4) NOT NULL,
    old_ieps_type   VARCHAR(16) NOT NULL,
    new_ieps_type   VARCHAR(16) NOT NULL,
    old_ieps_value  NUMERIC(14,4) NOT NULL,
    new_ieps_value  NUMERIC(14,4) NOT NULL,
    reason          VARCHAR(200) NOT NULL DEFAULT '',
    changed_by      INTEGER NOT NULL REFERENCES users(id),
    changed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Pedidos a Proveedor
CREATE TABLE purchase_orders (
    id              SERIAL PRIMARY KEY,
    order_number    VARCHAR(40) NOT NULL UNIQUE, -- Ej: PED-2026-0001
    supplier_id     INTEGER NOT NULL REFERENCES suppliers(id),
    status          VARCHAR(20) NOT NULL DEFAULT 'OPEN'
                    CHECK (status IN ('OPEN', 'PARTIAL', 'RECEIVED', 'CANCELLED')),
    expected_date   DATE,
    notes           TEXT NOT NULL DEFAULT '',
    estimated_subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
    estimated_ieps     NUMERIC(14,2) NOT NULL DEFAULT 0,
    estimated_iva      NUMERIC(14,2) NOT NULL DEFAULT 0,
    estimated_total    NUMERIC(14,2) NOT NULL DEFAULT 0,
    created_by      INTEGER NOT NULL REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE purchase_order_items (
    id                SERIAL PRIMARY KEY,
    purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id        INTEGER NOT NULL REFERENCES products(id),
    qty_ordered       NUMERIC(14,3) NOT NULL CHECK (qty_ordered > 0),
    qty_received      NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
    agreed_unit_cost  NUMERIC(14,4) NOT NULL CHECK (agreed_unit_cost >= 0),
    iva_rate          NUMERIC(6,4) NOT NULL,
    ieps_type         VARCHAR(16) NOT NULL,
    ieps_value        NUMERIC(14,4) NOT NULL,
    CHECK (qty_received <= qty_ordered)
);

-- 2 y 3. Recepciones y Entradas (obligatoriamente ligadas a un Pedido previo)
CREATE TABLE receptions (
    id                SERIAL PRIMARY KEY,
    reception_folio   VARCHAR(40) NOT NULL UNIQUE, -- Ej: REC-2026-0001
    entry_folio       VARCHAR(40) NOT NULL UNIQUE, -- Ej: ENT-2026-0001
    purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id), -- REGLA OBLIGATORIA
    supplier_id       INTEGER NOT NULL REFERENCES suppliers(id),
    invoice_number    VARCHAR(80) NOT NULL,
    notes             TEXT NOT NULL DEFAULT '',
    total_pieces      NUMERIC(14,3) NOT NULL CHECK (total_pieces > 0),
    subtotal          NUMERIC(14,2) NOT NULL,
    ieps_total        NUMERIC(14,2) NOT NULL,
    iva_total         NUMERIC(14,2) NOT NULL,
    grand_total       NUMERIC(14,2) NOT NULL,
    received_by       INTEGER NOT NULL REFERENCES users(id),
    received_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE reception_items (
    id                      SERIAL PRIMARY KEY,
    reception_id            INTEGER NOT NULL REFERENCES receptions(id) ON DELETE CASCADE,
    purchase_order_item_id  INTEGER NOT NULL REFERENCES purchase_order_items(id),
    product_id              INTEGER NOT NULL REFERENCES products(id),
    qty_received            NUMERIC(14,3) NOT NULL CHECK (qty_received > 0),
    invoiced_unit_cost      NUMERIC(14,4) NOT NULL CHECK (invoiced_unit_cost >= 0),
    iva_rate                NUMERIC(6,4) NOT NULL,
    ieps_type               VARCHAR(16) NOT NULL,
    ieps_value              NUMERIC(14,4) NOT NULL,
    line_subtotal           NUMERIC(14,2) NOT NULL,
    line_ieps               NUMERIC(14,2) NOT NULL,
    line_iva                NUMERIC(14,2) NOT NULL,
    line_total              NUMERIC(14,2) NOT NULL,
    avg_cost_after          NUMERIC(14,4) NOT NULL
);

-- Ventas POS
CREATE TABLE sales (
    id              SERIAL PRIMARY KEY,
    sale_folio      VARCHAR(40) NOT NULL UNIQUE, -- Ej: VTA-2026-0001
    status          VARCHAR(24) NOT NULL DEFAULT 'COMPLETED'
                    CHECK (status IN ('COMPLETED', 'PARTIAL_RETURN', 'RETURNED')),
    payment_method  VARCHAR(24) NOT NULL CHECK (payment_method IN ('CASH', 'CARD', 'TRANSFER', 'MIXED')),
    amount_tendered NUMERIC(14,2) NOT NULL,
    change_due      NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_cost      NUMERIC(14,2) NOT NULL, -- Costo total cargado en la cuenta
    subtotal        NUMERIC(14,2) NOT NULL,
    ieps_total      NUMERIC(14,2) NOT NULL,
    iva_total       NUMERIC(14,2) NOT NULL,
    grand_total     NUMERIC(14,2) NOT NULL,
    customer_name   VARCHAR(120) NOT NULL DEFAULT 'Público General',
    notes           TEXT NOT NULL DEFAULT '',
    cashier_id      INTEGER NOT NULL REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE sale_items (
    id                  SERIAL PRIMARY KEY,
    sale_id             INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    product_id          INTEGER NOT NULL REFERENCES products(id),
    code_used           VARCHAR(80) NOT NULL,
    qty                 NUMERIC(14,3) NOT NULL CHECK (qty > 0),
    qty_returned        NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (qty_returned >= 0),
    unit_cost_charged   NUMERIC(14,4) NOT NULL, -- avg_cost en el momento de la venta
    unit_price_pvp      NUMERIC(14,2) NOT NULL,
    iva_rate            NUMERIC(6,4) NOT NULL,
    ieps_type           VARCHAR(16) NOT NULL,
    ieps_value          NUMERIC(14,4) NOT NULL,
    line_cost_total     NUMERIC(14,2) NOT NULL,
    line_subtotal       NUMERIC(14,2) NOT NULL,
    line_ieps           NUMERIC(14,2) NOT NULL,
    line_iva            NUMERIC(14,2) NOT NULL,
    line_total          NUMERIC(14,2) NOT NULL,
    CHECK (qty_returned <= qty)
);

-- Kárdex Universal Inmutable (Append-Only)
CREATE TABLE kardex_movements (
    id              SERIAL PRIMARY KEY,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    movement_type   VARCHAR(32) NOT NULL CHECK (movement_type IN (
        'RECEPTION_IN', 'SALE_OUT', 'CUSTOMER_RETURN_IN',
        'SUPPLIER_RETURN_OUT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT',
        'SHRINKAGE_OUT', 'TRANSFER_IN', 'TRANSFER_OUT'
    )),
    reference_type  VARCHAR(32) NOT NULL, -- RECEPTION, SALE, RETURN, ADJUSTMENT
    reference_folio VARCHAR(40) NOT NULL,
    product_id      INTEGER NOT NULL REFERENCES products(id),
    code_used       VARCHAR(80) NOT NULL DEFAULT '',
    stock_before    NUMERIC(14,3) NOT NULL,
    qty_delta       NUMERIC(14,3) NOT NULL CHECK (qty_delta <> 0),
    stock_after     NUMERIC(14,3) NOT NULL CHECK (stock_after >= 0),
    unit_cost       NUMERIC(14,4) NOT NULL,
    avg_cost_before NUMERIC(14,4) NOT NULL,
    avg_cost_after  NUMERIC(14,4) NOT NULL,
    subtotal_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ieps_amount     NUMERIC(14,2) NOT NULL DEFAULT 0,
    iva_amount      NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_amount    NUMERIC(14,2) NOT NULL DEFAULT 0,
    user_id         INTEGER NOT NULL REFERENCES users(id),
    user_name       VARCHAR(120) NOT NULL,
    notes           TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_kardex_product_date ON kardex_movements(product_id, created_at DESC, id DESC);
CREATE INDEX idx_kardex_type_date ON kardex_movements(movement_type, created_at DESC);
CREATE INDEX idx_kardex_folio ON kardex_movements(reference_folio);

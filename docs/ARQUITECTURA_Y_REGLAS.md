# Arquitectura Integral POS + ERP Retail & Inventarios

## 1. Stack Tecnológico y Arquitectura del Proyecto

### Stack Seleccionado
- **Backend / API REST**: Python 3.13 + **FastAPI** + **SQLAlchemy 2.0** + **Pydantic v2**.
- **Base de Datos Relacional**:
  - **SQLite 3** (modo `WAL`, `PRAGMA foreign_keys = ON`, aislamiento `BEGIN IMMEDIATE` para transacciones ACID serializadas sin bloqueos fantasma) listo para ejecución inmediata sin servicios externos.
  - **Esquema 100% compatible con PostgreSQL 16+** (`db/schema_postgresql.sql` incluido y tipos `NUMERIC(14,4)` / `Decimal` en Python para precisión contable exacta sin errores de punto flotante).
- **Frontend SPA Integrado**: HTML5 + CSS3 (Sistema de Diseño Empresarial) + JavaScript ES6 Modular servido desde FastAPI (`/static`), sin dependencia de compilación externa ni desincronización de contratos.
- **Seguridad y RBAC**: Hash de contraseñas `PBKDF2-HMAC-SHA256` con salt aleatorio por usuario + Tokens firmados `HMAC-SHA256` + matriz granular de permisos verificada en cada endpoint del backend.

### Estructura de Carpetas
```text
.
├── app/
│   ├── __init__.py
│   ├── main.py                  # Punto de entrada FastAPI, montaje estático y lifespan
│   ├── config.py                # Configuración (DB URL, secreto HMAC, parámetros)
│   ├── database.py              # Engine SQLAlchemy, sesiones y helper atomic_transaction()
│   ├── models.py                # Modelos relacionales ORM + índices y constraints
│   ├── schemas.py               # Contratos Pydantic v2 (entrada/salida)
│   ├── security.py              # PBKDF2, tokens HMAC, RBAC dependencies
│   ├── seed.py                  # Datos semilla realistas (roles, usuarios, proveedores, artículos, pedidos, recepciones, ventas)
│   ├── services/
│   │   ├── __init__.py
│   │   ├── tax_engine.py        # Motor exacto de cálculo: Subtotal, IEPS (tasa/cuota), IVA, Costo Promedio
│   │   ├── catalog_service.py   # Catálogo, codificación múltiple, historial de códigos, actualización de precios
│   │   ├── purchasing_service.py# Flujo estricto: Pedidos -> Recepciones -> Entradas + Kárdex
│   │   ├── pos_service.py       # Ventas POS, desglose de costo/impuestos, devoluciones de clientes
│   │   └── kardex_service.py    # Buscador universal, reporte completo de producto, ajustes/mermas/traspasos
│   └── routers/
│       ├── __init__.py
│       ├── auth.py              # Login, sesión actual, gestión de usuarios/roles y parámetros fiscales
│       ├── catalog.py           # Proveedores, artículos, códigos múltiples, precios masivos/individuales
│       ├── purchasing.py        # Pedidos, recepciones ligadas a pedido, consulta de entradas
│       ├── pos.py               # Ventas, tickets/cuentas, devoluciones
│       └── kardex.py            # Kárdex universal, buscador multi-código, reporte completo, movimientos inventario
├── db/
│   └── schema_postgresql.sql    # DDL relacional completo (PostgreSQL / referencia estándar)
├── docs/
│   └── ARQUITECTURA_Y_REGLAS.md # Este documento de arquitectura, esquema y reglas fiscales/contables
├── frontend/
│   ├── index.html               # Shell SPA principal con barra de navegación por rol
│   ├── styles/
│   │   └── app.css              # Diseño moderno de alto contraste para POS + ERP
│   └── js/
│       ├── api.js               # Cliente HTTP con manejo de token y errores
│       ├── format.js            # Formateadores MXN, fechas, etiquetas de estatus
│       ├── pos.js               # Pantalla POS / Cuenta / Ticket / Devoluciones
│       ├── catalog.js           # Pantalla Catálogo, Códigos Múltiples y Gerencia de Compras
│       ├── purchases.js         # Pantalla Pedidos -> Recepciones -> Consulta de Entradas
│       ├── kardex.js            # Pantalla Buscador Avanzado, Reporte Completo y Kárdex Universal
│       ├── admin.js             # Pantalla Usuarios, Roles, Parámetros Fiscales y Auditoría
│       └── app.js               # Router SPA, login/cambio de rol y estado global
├── tests/
│   └── test_erp_pos.py          # Pruebas automatizadas ACID, RBAC, flujo compras, impuestos y Kárdex
├── requirements.txt
└── run.py                       # Script lanzador local (inicializa DB, seed y servidor Uvicorn)
```

---

## 2. Reglas de Negocio Clave (Fórmulas Exactas y Sin Ambigüedad)

### A. Precisión Numérica
Todos los cálculos monetarios, de costos y cantidades utilizan `Decimal` con redondeo financiero estándar `ROUND_HALF_UP`:
- Costos unitarios y promedio ponderado: **4 decimales** (`NUMERIC(14,4)`).
- Cantidades de inventario (soporte piezas y fraccionables como kg/litros): **3 decimales** (`NUMERIC(14,3)`).
- Importes de línea y totales de documento (Subtotal, IEPS, IVA, Total): **2 decimales** (`NUMERIC(14,2)`).

### B. Cálculo de Impuestos (IVA e IEPS) — Compras y Ventas
En apego a la mecánica fiscal retail/México (LIVA / LIEPS), el **IVA se calcula sobre la base gravable más el IEPS** cuando el artículo causa ambos impuestos:

#### 1) En Compras / Recepciones (a partir del Costo Unitario Neto facturado $C_u$)
Sea $Q$ la cantidad recibida, $C_u$ el costo unitario neto sin impuestos, $t_{\text{IEPS}}$ la tasa de IEPS (ej. `0.08`, `0.265`), $q_{\text{IEPS}}$ la cuota fija de IEPS por unidad (ej. `$1.5737`), y $t_{\text{IVA}}$ la tasa de IVA (ej. `0.00`, `0.08`, `0.16`):
- $\text{Subtotal} = \text{round}_2(Q \times C_u)$
- $\text{IEPS}$:
  - Si `ieps_type = 'NONE'`: $\text{IEPS} = 0.00$
  - Si `ieps_type = 'RATE'`: $\text{IEPS} = \text{round}_2(\text{Subtotal} \times t_{\text{IEPS}})$
  - Si `ieps_type = 'QUOTA'`: $\text{IEPS} = \text{round}_2(Q \times q_{\text{IEPS}})$
- $\text{IVA} = \text{round}_2((\text{Subtotal} + \text{IEPS}) \times t_{\text{IVA}})$
- $\text{Total} = \text{Subtotal} + \text{IEPS} + \text{IVA}$

#### 2) En Ventas POS / Precio al Público (a partir del PVP con impuestos incluidos $P_{\text{PVP}}$)
Dado el precio de venta al público por unidad $P_{\text{PVP}}$:
- **Total de línea**: $\text{Total} = \text{round}_2(Q \times P_{\text{PVP}})$
- **Desglose inverso exacto**:
  - Si `ieps_type = 'NONE'`:
    - $\text{Subtotal} = \text{round}_2\left(\frac{\text{Total}}{1 + t_{\text{IVA}}}\right)$
    - $\text{IEPS} = 0.00$
    - $\text{IVA} = \text{Total} - \text{Subtotal}$
  - Si `ieps_type = 'RATE'`:
    - $\text{Subtotal} = \text{round}_2\left(\frac{\text{Total}}{(1 + t_{\text{IEPS}})(1 + t_{\text{IVA}})}\right)$
    - $\text{IEPS} = \text{round}_2(\text{Subtotal} \times t_{\text{IEPS}})$
    - $\text{IVA} = \text{Total} - \text{Subtotal} - \text{IEPS}$
  - Si `ieps_type = 'QUOTA'`:
    - $\text{BaseConIEPS} = \text{round}_2\left(\frac{\text{Total}}{1 + t_{\text{IVA}}}\right)$
    - $\text{IEPS} = \text{round}_2(Q \times q_{\text{IEPS}})$
    - $\text{Subtotal} = \text{BaseConIEPS} - \text{IEPS}$
    - $\text{IVA} = \text{Total} - \text{Subtotal} - \text{IEPS}$

*(Al calcular el IVA como residuo exacto $\text{Total} - \text{Subtotal} - \text{IEPS}$, se garantiza contablemente que $\text{Subtotal} + \text{IEPS} + \text{IVA} \equiv \text{Total}$ al centavo en cada partida y en el ticket).*

#### 3) Costo Cargado al Artículo en la Cuenta / Venta
En cada venta se registra de forma inmutable:
- `unit_cost_charged` = `products.avg_cost` vigente en el instante de la transacción ACID.
- `line_cost_total` = $\text{round}_2(Q \times \text{unit\_cost\_charged})$.
- `gross_profit` = $\text{Subtotal sin impuestos} - \text{line\_cost\_total}$.
- De este modo, en todo momento se distingue cuánto corresponde a **Costo de Mercancía**, **Margen Comercial**, **IEPS** e **IVA**.

---

### C. Costo Promedio Ponderado (en Recepciones / Entradas)
Cuando ingresa mercancía con cantidad $Q_{\text{in}} > 0$ a un costo unitario neto $C_{\text{in}}$:
Sea $S_{\text{ant}}$ la existencia previa y $\bar{C}_{\text{ant}}$ el costo promedio anterior:
- Si $S_{\text{ant}} \le 0$:
  $$\bar{C}_{\text{nuevo}} = C_{\text{in}}$$
- Si $S_{\text{ant}} > 0$:
  $$\bar{C}_{\text{nuevo}} = \text{round}_4\left(\frac{(S_{\text{ant}} \times \bar{C}_{\text{ant}}) + (Q_{\text{in}} \times C_{\text{in}})}{S_{\text{ant}} + Q_{\text{in}}}\right)$$

*(Nota: Las ventas, devoluciones de clientes o mermas salen valuadas al costo promedio vigente y no alteran el costo promedio unitario).*

---

### D. Flujo Obligatorio de Compras: Pedidos $\rightarrow$ Recepciones $\rightarrow$ Entradas
1. Toda recepción **exige** un `purchase_order_id` existente en estatus `OPEN` o `PARTIAL`. El backend bloquea con `HTTP 400/422` cualquier intento de recepción huérfana o sobre un pedido `CANCELLED` o `RECEIVED`.
2. Ninguna línea recibida puede exceder la cantidad pendiente del pedido (`qty_ordered - qty_received`).
3. Al confirmar la recepción dentro de una transacción ACID (`atomic_transaction`):
   - Se exige `invoice_number` (Número de Factura) y se registran `notes` (Observaciones).
   - Se verifica el cuadre de totales de la recepción (Piezas, Subtotal, IEPS, IVA, Total).
   - Se actualiza `qty_received` en cada partida del pedido y se transiciona el pedido a `PARTIAL` o `RECEIVED`.
   - Se actualiza `last_unit_cost`, `avg_cost` y `current_stock` en `products`.
   - Se genera el registro de **Entrada** (`goods_entries` / `receptions`) y los movimientos `RECEPTION_IN` en `kardex_movements`.

---

### E. Kárdex Universal e Integridad de Códigos
- La tabla `kardex_movements` es **append-only** (solo inserción; nunca se editan ni eliminan movimientos históricos).
- Invariante auditable: para todo artículo $p$,
  $$\text{products.current\_stock} \equiv \sum_{m \in \text{kardex}(p)} m.\text{qty\_delta}$$
- Los códigos internos, de barras y alternos/de proveedor viven en `product_codes`. Al dar de baja un código interno, se marca `is_active = false` con `deactivated_at` y `deactivated_by` (soft-delete), preservando su trazabilidad histórica sin bloquear futuras altas.

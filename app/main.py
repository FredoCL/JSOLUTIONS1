"""FastAPI main application entrypoint with automatic DB schema & seed initialization."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import FRONTEND_DIR
from app.database import Base, SessionLocal, engine
from app.routers import auth, catalog, expiry, kardex, pos, purchasing
from app.seed import seed_database_if_empty


def init_db_and_seed() -> None:
    Base.metadata.create_all(bind=engine)
    # Safe lightweight migration for existing SQLite or PostgreSQL DBs
    import re
    if engine.dialect.name == "sqlite":
        with engine.begin() as conn:
            for tbl, col, ddl in [
                ("receptions", "status", "ALTER TABLE receptions ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'CONFIRMED'"),
                ("receptions", "branch_id", "ALTER TABLE receptions ADD COLUMN branch_id INTEGER DEFAULT 1"),
                ("purchase_orders", "branch_id", "ALTER TABLE purchase_orders ADD COLUMN branch_id INTEGER DEFAULT 1"),
                ("products", "reception_presentation", "ALTER TABLE products ADD COLUMN reception_presentation VARCHAR(60) NOT NULL DEFAULT ''"),
                ("products", "pack_qty", "ALTER TABLE products ADD COLUMN pack_qty NUMERIC(10,3) NOT NULL DEFAULT 1.000"),
                ("fiscal_settings", "contact_info", "ALTER TABLE fiscal_settings ADD COLUMN contact_info VARCHAR(150) NOT NULL DEFAULT ''"),
            ]:
                cols = [r[1] for r in conn.exec_driver_sql(f"PRAGMA table_info({tbl})").fetchall()]
                if cols and col not in cols:
                    conn.exec_driver_sql(ddl)
            # Ensure negative stock CHECK constraints are removed if present from older DBs
            for tbl in ("products", "kardex_movements"):
                row = conn.exec_driver_sql("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (tbl,)).fetchone()
                if row and row[0] and "nonneg" in row[0]:
                    new_sql = re.sub(r",\s*CONSTRAINT\s+ck_(product_stock|kardex_stock)_nonneg\s+CHECK\s*\([^)]+\)", "", row[0])
                    conn.exec_driver_sql("PRAGMA writable_schema=ON")
                    conn.exec_driver_sql("UPDATE sqlite_master SET sql=? WHERE type='table' AND name=?", (new_sql, tbl))
                    conn.exec_driver_sql("PRAGMA writable_schema=OFF")
    elif engine.dialect.name == "postgresql":
        with engine.begin() as conn:
            for ddl in [
                "ALTER TABLE receptions ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'CONFIRMED'",
                "ALTER TABLE receptions ADD COLUMN IF NOT EXISTS branch_id INTEGER DEFAULT 1",
                "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS branch_id INTEGER DEFAULT 1",
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS reception_presentation VARCHAR(60) NOT NULL DEFAULT ''",
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS pack_qty NUMERIC(10,3) NOT NULL DEFAULT 1.000",
                "ALTER TABLE fiscal_settings ADD COLUMN IF NOT EXISTS contact_info VARCHAR(150) NOT NULL DEFAULT ''",
            ]:
                conn.exec_driver_sql(ddl)
    with SessionLocal() as db:
        from app.models import Branch
        from sqlalchemy import select
        if not db.scalar(select(Branch.id).limit(1)):
            db.add(Branch(code="SUC-01", name="Sucursal Matriz", address="Av. Reforma #420, Col. Juárez, CDMX"))
            db.commit()
        seed_database_if_empty(db)
        import json
        from app.models import Role
        from app.security import ROLE_PERMISSIONS
        extra_roles = [
            ("GERENTE_TIENDA", "Gerente de Tienda", "Operación diaria de sucursal, recibo, mermas, pedidos y supervisión."),
            ("SUBGERENTE_TIENDA", "Subgerente de Tienda", "Respaldo gerencial y control operativo de piso/bodega."),
            ("GERENTE_ZONA", "Gerente de Zona", "Supervisa asesores comerciales/supervisores y tiendas de su zona."),
            ("ASESOR_COMERCIAL", "Asesor Comercial", "Planeación comercial, surtido y seguimiento de ventas en tiendas asignadas."),
            ("SUPERVISOR_OPERATIVO", "Supervisor Operativo", "Recorridos de cumplimiento operativo y estándares en sucursales."),
            ("AUDITOR_INTERNO", "Auditoría Interna", "Arqueos, inventarios, revisión de mermas, caducidades y procesos."),
            ("PREVENCION_PERDIDAS", "Prevención de Pérdidas", "Control de merma desconocida, seguridad y procesos de recibo."),
            ("ANALISTA_VENTAS", "Analista de Ventas / Merchandising", "Pronósticos, rotación, precios y análisis multi-sucursal."),
            ("ADMINISTRATIVO", "Administrativo / Contabilidad / CxP", "Facturación, conciliación de recepciones y reportes financieros."),
        ]
        existing_codes = {r for r in db.scalars(select(Role.code)).all()}
        added_role = False
        for code, name, desc in extra_roles:
            if code not in existing_codes:
                db.add(Role(code=code, name=name, description=desc, permissions_json=json.dumps(ROLE_PERMISSIONS[code])))
                added_role = True
        if added_role:
            db.commit()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db_and_seed()
    yield


app = FastAPI(
    title="NexoPOS + ERP Retail & Inventarios",
    version="1.0.0",
    description="Sistema integral POS + ERP sincronizado con transacciones ACID, RBAC, Kárdex Universal y flujo Pedidos -> Recepciones -> Entradas.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def global_exception_handler(_request: Request, exc: Exception):
    return JSONResponse(status_code=500, content={"detail": f"Error interno: {exc}"})

app.include_router(auth.router)
app.include_router(catalog.router)
app.include_router(purchasing.router)
app.include_router(pos.router)
app.include_router(kardex.router)
app.include_router(expiry.router)


@app.get("/api/health")
def health():
    return {"status": "ok", "system": "J Solutions POS + ERP", "database": engine.dialect.name}


if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")
    for sub in ("styles", "js", "assets"):
        sub_dir = FRONTEND_DIR / sub
        if sub_dir.exists():
            app.mount(f"/{sub}", StaticFiles(directory=str(sub_dir)), name=sub)


@app.get("/")
def serve_spa():
    index_path = FRONTEND_DIR / "index.html"
    return FileResponse(str(index_path))

"""Authentication, RBAC users/roles management, fiscal parameters, and executive KPIs."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.database import atomic_transaction, get_db
from app.models import (
    Branch,
    FiscalSettings,
    Product,
    PurchaseOrder,
    Reception,
    Role,
    Sale,
    User,
    UserBranchAssignment,
    ZoneSupervisorAssignment,
)
from app.schemas import (
    BranchAssignmentRequest,
    BranchCreateRequest,
    FiscalSettingsUpdateRequest,
    LoginRequest,
    UserCreateRequest,
    UserUpdateRequest,
    ZoneAssignmentRequest,
)
from app.security import (
    AuthenticatedUser,
    create_access_token,
    get_current_user,
    hash_password,
    require_permission,
    verify_password,
)
from app.services.kardex_service import verify_kardex_integrity
from app.services.tax_engine import r2

router = APIRouter(prefix="/api", tags=["Auth & Admin"])


@router.post("/auth/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.scalar(
        select(User)
        .options(joinedload(User.role))
        .where(User.username == payload.username.strip().lower())
    )
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuario o contraseña incorrectos")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Usuario deshabilitado")

    token = create_access_token(user.id, user.username, user.role.code)
    assigned_branch_id = db.scalar(
        select(UserBranchAssignment.branch_id).where(UserBranchAssignment.user_id == user.id).limit(1)
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": user.full_name,
            "email": user.email,
            "role_code": user.role.code,
            "role_name": user.role.name,
            "permissions": json.loads(user.role.permissions_json),
            "assigned_branch_id": assigned_branch_id,
        },
    }


@router.get("/auth/me")
def get_me(current_user: AuthenticatedUser = Depends(get_current_user), db: Session = Depends(get_db)):
    assigned_branch_id = db.scalar(
        select(UserBranchAssignment.branch_id).where(UserBranchAssignment.user_id == current_user.id).limit(1)
    )
    return {
        "id": current_user.id,
        "username": current_user.username,
        "full_name": current_user.full_name,
        "email": current_user.email,
        "role_code": current_user.role_code,
        "role_name": current_user.role_name,
        "permissions": current_user.permissions,
        "assigned_branch_id": assigned_branch_id,
    }


@router.get("/admin/roles")
def list_roles(
    _: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    roles = db.scalars(select(Role).order_by(Role.id.asc())).all()
    return [
        {
            "id": r.id,
            "code": r.code,
            "name": r.name,
            "description": r.description,
            "permissions": json.loads(r.permissions_json),
        }
        for r in roles
    ]


@router.get("/admin/users")
def list_users(
    _: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    users = db.scalars(select(User).options(joinedload(User.role)).order_by(User.id.asc())).all()
    return [
        {
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name,
            "email": u.email,
            "role_code": u.role.code,
            "role_name": u.role.name,
            "is_active": u.is_active,
            "created_at": u.created_at.isoformat() if u.created_at else None,
        }
        for u in users
    ]


@router.post("/admin/users", status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreateRequest,
    _: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    uname = payload.username.strip().lower()
    with atomic_transaction(db):
        if db.scalar(select(User).where(User.username == uname)):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="El nombre de usuario ya existe")
        if db.scalar(select(User).where(User.email == payload.email.strip().lower())):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="El correo electrónico ya está registrado")
        role = db.scalar(select(Role).where(Role.code == payload.role_code))
        if not role:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rol no encontrado")
        u = User(
            username=uname,
            full_name=payload.full_name.strip(),
            email=payload.email.strip().lower(),
            password_hash=hash_password(payload.password),
            role_id=role.id,
            is_active=True,
        )
        db.add(u)
        db.flush()

    return {
        "id": u.id,
        "username": u.username,
        "full_name": u.full_name,
        "email": u.email,
        "role_code": role.code,
        "role_name": role.name,
        "is_active": u.is_active,
    }


@router.patch("/admin/users/{user_id}")
def update_user(
    user_id: int,
    payload: UserUpdateRequest,
    current_user: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    with atomic_transaction(db):
        u = db.scalar(select(User).options(joinedload(User.role)).where(User.id == user_id))
        if not u:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
        if u.id == current_user.id and payload.is_active is False:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No puedes desactivar tu propio usuario")
        if payload.full_name is not None:
            u.full_name = payload.full_name.strip()
        if payload.email is not None:
            u.email = payload.email.strip().lower()
        if payload.is_active is not None:
            u.is_active = payload.is_active
        if payload.password:
            u.password_hash = hash_password(payload.password)
        if payload.role_code is not None:
            role = db.scalar(select(Role).where(Role.code == payload.role_code))
            if not role:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rol no encontrado")
            u.role_id = role.id
            u.role = role
        db.flush()

    return {
        "id": u.id,
        "username": u.username,
        "full_name": u.full_name,
        "email": u.email,
        "role_code": u.role.code,
        "role_name": u.role.name,
        "is_active": u.is_active,
    }


@router.get("/admin/fiscal-settings")
def get_fiscal_settings(
    _: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    fs = db.get(FiscalSettings, 1)
    if not fs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parámetros fiscales no configurados")
    return {
        "company_name": fs.company_name,
        "rfc": fs.rfc,
        "fiscal_address": fs.fiscal_address,
        "contact_info": getattr(fs, "contact_info", "") or "",
        "default_iva_rate": float(fs.default_iva_rate),
        "currency_code": fs.currency_code,
        "allow_negative_stock": fs.allow_negative_stock,
        "updated_at": fs.updated_at.isoformat() if fs.updated_at else None,
    }


@router.put("/admin/fiscal-settings")
def update_fiscal_settings(
    payload: FiscalSettingsUpdateRequest,
    current_user: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    with atomic_transaction(db):
        fs = db.get(FiscalSettings, 1)
        if not fs:
            fs = FiscalSettings(id=1, company_name=payload.company_name, rfc=payload.rfc)
            db.add(fs)
        fs.company_name = payload.company_name.strip()
        fs.rfc = payload.rfc.strip().upper()
        fs.fiscal_address = payload.fiscal_address.strip()
        fs.contact_info = payload.contact_info.strip()
        fs.default_iva_rate = payload.default_iva_rate
        fs.currency_code = payload.currency_code.strip().upper()
        fs.allow_negative_stock = payload.allow_negative_stock
        fs.updated_by = current_user.id
        fs.updated_at = datetime.now(timezone.utc)
        db.flush()

    return {
        "company_name": fs.company_name,
        "rfc": fs.rfc,
        "fiscal_address": fs.fiscal_address,
        "contact_info": getattr(fs, "contact_info", "") or "",
        "default_iva_rate": float(fs.default_iva_rate),
        "currency_code": fs.currency_code,
        "allow_negative_stock": fs.allow_negative_stock,
    }


@router.get("/admin/dashboard")
def get_dashboard_summary(
    _: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    products = db.scalars(select(Product).where(Product.is_active.is_(True))).all()
    inventory_value = sum(
        (Decimal(str(p.current_stock)) * Decimal(str(p.avg_cost)) for p in products),
        Decimal("0.00"),
    )
    low_stock = [
        {"id": p.id, "sku": p.sku_primary, "description": p.description, "stock": float(p.current_stock), "min_stock": float(p.min_stock)}
        for p in products
        if p.current_stock <= p.min_stock
    ]
    open_pos = db.scalar(
        select(func.count(PurchaseOrder.id)).where(PurchaseOrder.status.in_(["OPEN", "PARTIAL"]))
    ) or 0
    total_receptions = db.scalar(select(func.count(Reception.id))) or 0
    sales_total = db.scalar(select(func.coalesce(func.sum(Sale.grand_total), 0))) or 0
    sales_count = db.scalar(select(func.count(Sale.id))) or 0
    integrity = verify_kardex_integrity(db)

    return {
        "active_products": len(products),
        "inventory_valuation_avg_cost": float(r2(inventory_value)),
        "low_stock_count": len(low_stock),
        "low_stock_items": low_stock,
        "open_or_partial_orders": int(open_pos),
        "total_receptions": int(total_receptions),
        "sales_count": int(sales_count),
        "sales_grand_total": float(r2(sales_total)),
        "kardex_integrity": integrity,
    }


@router.post("/admin/branches", status_code=status.HTTP_201_CREATED)
def create_branch(
    payload: BranchCreateRequest,
    _: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    code = payload.code.strip().upper()
    with atomic_transaction(db):
        if db.scalar(select(Branch).where(Branch.code == code)):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"La sucursal {code} ya existe")
        b = Branch(code=code, name=payload.name.strip(), address=payload.address.strip(), is_active=True)
        db.add(b)
        db.flush()
    return {"id": b.id, "code": b.code, "name": b.name, "address": b.address, "is_active": b.is_active}


@router.get("/admin/assignments")
def list_assignments(
    _: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    branch_rows = db.scalars(
        select(UserBranchAssignment)
        .options(joinedload(UserBranchAssignment.user).joinedload(User.role), joinedload(UserBranchAssignment.branch))
        .order_by(UserBranchAssignment.branch_id.asc(), UserBranchAssignment.id.asc())
    ).all()
    zone_rows = db.scalars(select(ZoneSupervisorAssignment).order_by(ZoneSupervisorAssignment.id.asc())).all()
    users_by_id = {
        u.id: u
        for u in db.scalars(select(User).options(joinedload(User.role))).all()
    }
    return {
        "branch_assignments": [
            {
                "id": a.id,
                "user_id": a.user_id,
                "username": a.user.username if a.user else "",
                "full_name": a.user.full_name if a.user else "",
                "role_code": a.user.role.code if a.user and a.user.role else "",
                "role_name": a.user.role.name if a.user and a.user.role else "",
                "branch_id": a.branch_id,
                "branch_code": a.branch.code if a.branch else "",
                "branch_name": a.branch.name if a.branch else "",
                "is_managerial": a.is_managerial,
            }
            for a in branch_rows
        ],
        "zone_assignments": [
            {
                "id": z.id,
                "zone_manager_id": z.zone_manager_id,
                "zone_manager_name": users_by_id[z.zone_manager_id].full_name if z.zone_manager_id in users_by_id else "",
                "supervisor_id": z.supervisor_id,
                "supervisor_name": users_by_id[z.supervisor_id].full_name if z.supervisor_id in users_by_id else "",
                "supervisor_role": users_by_id[z.supervisor_id].role.name if z.supervisor_id in users_by_id and users_by_id[z.supervisor_id].role else "",
            }
            for z in zone_rows
        ],
    }


@router.post("/admin/assignments/branch", status_code=status.HTTP_201_CREATED)
def assign_user_to_branch(
    payload: BranchAssignmentRequest,
    _: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    with atomic_transaction(db):
        if not db.get(User, payload.user_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
        if not db.get(Branch, payload.branch_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sucursal no encontrada")
        existing = db.scalar(
            select(UserBranchAssignment).where(
                UserBranchAssignment.user_id == payload.user_id,
                UserBranchAssignment.branch_id == payload.branch_id,
            )
        )
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="El usuario ya está asignado a esta sucursal")

        total_in_branch = db.scalar(
            select(func.count(UserBranchAssignment.id)).where(UserBranchAssignment.branch_id == payload.branch_id)
        ) or 0
        if total_in_branch >= 20:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cupo máximo alcanzado: una sucursal solo puede tener hasta 20 usuarios.",
            )

        if payload.is_managerial:
            mgr_count = db.scalar(
                select(func.count(UserBranchAssignment.id)).where(
                    UserBranchAssignment.branch_id == payload.branch_id,
                    UserBranchAssignment.is_managerial.is_(True),
                )
            ) or 0
            if mgr_count >= 2:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cupo gerencial alcanzado: solo se permiten máximo 2 perfiles gerenciales por sucursal.",
                )

        a = UserBranchAssignment(
            user_id=payload.user_id,
            branch_id=payload.branch_id,
            is_managerial=payload.is_managerial,
        )
        db.add(a)
        db.flush()
    return {"id": a.id, "user_id": a.user_id, "branch_id": a.branch_id, "is_managerial": a.is_managerial}


@router.delete("/admin/assignments/branch/{assignment_id}")
def remove_branch_assignment(
    assignment_id: int,
    _: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    with atomic_transaction(db):
        a = db.get(UserBranchAssignment, assignment_id)
        if not a:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asignación no encontrada")
        db.delete(a)
        db.flush()
    return {"deleted": True}


@router.post("/admin/assignments/zone", status_code=status.HTTP_201_CREATED)
def assign_supervisor_to_zone(
    payload: ZoneAssignmentRequest,
    _: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    with atomic_transaction(db):
        if payload.zone_manager_id == payload.supervisor_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Un usuario no puede asignarse a sí mismo")
        if not db.get(User, payload.zone_manager_id) or not db.get(User, payload.supervisor_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
        dup = db.scalar(
            select(ZoneSupervisorAssignment).where(
                ZoneSupervisorAssignment.zone_manager_id == payload.zone_manager_id,
                ZoneSupervisorAssignment.supervisor_id == payload.supervisor_id,
            )
        )
        if dup:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Esa asignación de zona ya existe")
        z = ZoneSupervisorAssignment(
            zone_manager_id=payload.zone_manager_id,
            supervisor_id=payload.supervisor_id,
        )
        db.add(z)
        db.flush()
    return {"id": z.id, "zone_manager_id": z.zone_manager_id, "supervisor_id": z.supervisor_id}


@router.delete("/admin/assignments/zone/{assignment_id}")
def remove_zone_assignment(
    assignment_id: int,
    _: AuthenticatedUser = Depends(require_permission("*")),
    db: Session = Depends(get_db),
):
    with atomic_transaction(db):
        z = db.get(ZoneSupervisorAssignment, assignment_id)
        if not z:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asignación de zona no encontrada")
        db.delete(z)
        db.flush()
    return {"deleted": True}

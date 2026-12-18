"""Password hashing (PBKDF2), signed HMAC tokens, and granular RBAC enforcement."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from dataclasses import dataclass
from typing import Callable

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.config import AUTH_SECRET, TOKEN_TTL_SECONDS
from app.database import get_db
from app.models import User


ROLE_PERMISSIONS: dict[str, list[str]] = {
    "ADMIN": ["*"],
    "PURCHASING_MANAGER": [
        "suppliers.read",
        "suppliers.write",
        "catalog.read",
        "catalog.write",
        "catalog.codes.write",
        "catalog.prices.write",
        "catalog.taxes.write",
        "purchase_orders.read",
        "purchase_orders.write",
        "purchase_orders.cancel",
        "receptions.read",
        "entries.read",
        "kardex.read",
        "reports.read",
        "pos.read_prices",
    ],
    "CASHIER": [
        "catalog.read",
        "pos.read_prices",
        "pos.sell",
        "pos.sales.read",
        "reports.read",
    ],
    "WAREHOUSE": [
        "catalog.read",
        "suppliers.read",
        "purchase_orders.read",
        "receptions.read",
        "receptions.write",
        "entries.read",
        "kardex.read",
        "kardex.adjust",
        "reports.read",
    ],
    "GERENTE_TIENDA": [
        "catalog.read", "suppliers.read", "purchase_orders.read", "purchase_orders.write",
        "receptions.read", "receptions.write", "entries.read", "kardex.read", "kardex.adjust",
        "pos.read_prices", "pos.sales.read", "pos.return", "reports.read",
    ],
    "SUBGERENTE_TIENDA": [
        "catalog.read", "suppliers.read", "purchase_orders.read", "receptions.read",
        "entries.read", "kardex.read", "kardex.adjust", "pos.read_prices", "pos.return", "reports.read",
    ],
    "GERENTE_ZONA": [
        "catalog.read", "suppliers.read", "purchase_orders.read", "entries.read",
        "kardex.read", "pos.sales.read", "reports.read",
    ],
    "ASESOR_COMERCIAL": [
        "catalog.read", "suppliers.read", "purchase_orders.read", "entries.read",
        "kardex.read", "pos.read_prices", "reports.read",
    ],
    "SUPERVISOR_OPERATIVO": [
        "catalog.read", "purchase_orders.read", "entries.read", "kardex.read", "reports.read",
    ],
    "AUDITOR_INTERNO": [
        "catalog.read", "suppliers.read", "purchase_orders.read", "entries.read",
        "kardex.read", "pos.sales.read", "reports.read",
    ],
    "PREVENCION_PERDIDAS": [
        "catalog.read", "entries.read", "kardex.read", "pos.sales.read", "reports.read",
    ],
    "ANALISTA_VENTAS": [
        "catalog.read", "pos.read_prices", "pos.sales.read", "kardex.read", "reports.read",
    ],
    "ADMINISTRATIVO": [
        "catalog.read", "suppliers.read", "purchase_orders.read", "entries.read",
        "pos.sales.read", "reports.read",
    ],
}


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256$120000${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, iter_str, salt, expected_hex = stored_hash.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), int(iter_str))
        return hmac.compare_digest(dk.hex(), expected_hex)
    except Exception:
        return False


def create_access_token(user_id: int, username: str, role_code: str) -> str:
    payload = {
        "sub": user_id,
        "username": username,
        "role": role_code,
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64_payload = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(AUTH_SECRET.encode("utf-8"), b64_payload.encode("ascii"), hashlib.sha256).digest()
    b64_sig = base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")
    return f"{b64_payload}.{b64_sig}"


def decode_access_token(token: str) -> dict:
    try:
        b64_payload, b64_sig = token.split(".", 1)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token malformado") from exc

    expected_sig = hmac.new(AUTH_SECRET.encode("utf-8"), b64_payload.encode("ascii"), hashlib.sha256).digest()
    expected_b64 = base64.urlsafe_b64encode(expected_sig).decode("ascii").rstrip("=")
    if not hmac.compare_digest(b64_sig, expected_b64):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Firma de token inválida")

    padding = "=" * (-len(b64_payload) % 4)
    try:
        payload = json.loads(base64.urlsafe_b64decode(b64_payload + padding))
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Payload de token inválido") from exc

    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sesión expirada")
    return payload


@dataclass
class AuthenticatedUser:
    id: int
    username: str
    full_name: str
    email: str
    role_code: str
    role_name: str
    permissions: list[str]

    def has_permission(self, permission: str) -> bool:
        return "*" in self.permissions or permission in self.permissions


bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthenticatedUser:
    if credentials is None or not credentials.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Autenticación requerida")

    payload = decode_access_token(credentials.credentials)
    user = db.scalar(
        select(User).options(joinedload(User.role)).where(User.id == int(payload["sub"]))
    )
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuario inactivo o inexistente")

    try:
        perms = json.loads(user.role.permissions_json)
    except Exception:
        perms = ROLE_PERMISSIONS.get(user.role.code, [])

    return AuthenticatedUser(
        id=user.id,
        username=user.username,
        full_name=user.full_name,
        email=user.email,
        role_code=user.role.code,
        role_name=user.role.name,
        permissions=perms,
    )


def require_permission(permission: str) -> Callable[[AuthenticatedUser], AuthenticatedUser]:
    def _checker(current_user: AuthenticatedUser = Depends(get_current_user)) -> AuthenticatedUser:
        if not current_user.has_permission(permission):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permiso denegado ({permission}) para el rol {current_user.role_name}",
            )
        return current_user

    return _checker

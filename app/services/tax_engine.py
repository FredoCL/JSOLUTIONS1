"""
Exact financial & fiscal math engine for POS + ERP.

Rules:
- Monetary line totals: 2 decimal places (ROUND_HALF_UP)
- Unit / average costs: 4 decimal places (ROUND_HALF_UP)
- Stock quantities: 3 decimal places (ROUND_HALF_UP)
- Tax precedence (LIVA/LIEPS): IVA is applied on (base_subtotal + IEPS).
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP


Q2 = Decimal("0.01")
Q3 = Decimal("0.001")
Q4 = Decimal("0.0001")
ZERO = Decimal("0")
ONE = Decimal("1")


def r2(val: Decimal | int | float | str) -> Decimal:
    return Decimal(str(val)).quantize(Q2, rounding=ROUND_HALF_UP)


def r3(val: Decimal | int | float | str) -> Decimal:
    return Decimal(str(val)).quantize(Q3, rounding=ROUND_HALF_UP)


def r4(val: Decimal | int | float | str) -> Decimal:
    return Decimal(str(val)).quantize(Q4, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class TaxBreakdown:
    subtotal: Decimal
    ieps: Decimal
    iva: Decimal
    total: Decimal


def calculate_purchase_line(
    qty: Decimal,
    unit_cost_net: Decimal,
    iva_rate: Decimal,
    ieps_type: str,
    ieps_value: Decimal,
) -> TaxBreakdown:
    """Calculate Subtotal, IEPS, IVA, and Total from net unit cost in a purchase/reception."""
    qty_d = r3(qty)
    cost_d = r4(unit_cost_net)
    iva_d = Decimal(str(iva_rate))
    ieps_v = Decimal(str(ieps_value))

    subtotal = r2(qty_d * cost_d)
    if ieps_type == "NONE":
        ieps = Decimal("0.00")
    elif ieps_type == "RATE":
        ieps = r2(subtotal * ieps_v)
    elif ieps_type == "QUOTA":
        ieps = r2(qty_d * ieps_v)
    else:
        raise ValueError(f"Tipo de IEPS no soportado: {ieps_type}")

    iva = r2((subtotal + ieps) * iva_d)
    total = r2(subtotal + ieps + iva)
    return TaxBreakdown(subtotal=subtotal, ieps=ieps, iva=iva, total=total)


def calculate_sale_line_from_pvp(
    qty: Decimal,
    unit_pvp: Decimal,
    iva_rate: Decimal,
    ieps_type: str,
    ieps_value: Decimal,
) -> TaxBreakdown:
    """
    Decompose a tax-inclusive retail PVP line into exact Subtotal, IEPS, and IVA
    such that subtotal + ieps + iva == total exactly.
    """
    qty_d = r3(qty)
    pvp_d = r2(unit_pvp)
    iva_d = Decimal(str(iva_rate))
    ieps_v = Decimal(str(ieps_value))

    total = r2(qty_d * pvp_d)
    if total == Decimal("0.00"):
        return TaxBreakdown(
            subtotal=Decimal("0.00"),
            ieps=Decimal("0.00"),
            iva=Decimal("0.00"),
            total=Decimal("0.00"),
        )

    if ieps_type == "NONE":
        subtotal = r2(total / (ONE + iva_d))
        ieps = Decimal("0.00")
        iva = r2(total - subtotal)
    elif ieps_type == "RATE":
        factor = (ONE + ieps_v) * (ONE + iva_d)
        subtotal = r2(total / factor)
        ieps = r2(subtotal * ieps_v)
        iva = r2(total - subtotal - ieps)
    elif ieps_type == "QUOTA":
        base_plus_ieps = r2(total / (ONE + iva_d))
        ieps = r2(qty_d * ieps_v)
        subtotal = r2(base_plus_ieps - ieps)
        if subtotal < Decimal("0.00"):
            raise ValueError(
                f"El precio de venta ({pvp_d}) es menor que la cuota fija de IEPS ({ieps_v}) + IVA"
            )
        iva = r2(total - subtotal - ieps)
    else:
        raise ValueError(f"Tipo de IEPS no soportado: {ieps_type}")

    return TaxBreakdown(subtotal=subtotal, ieps=ieps, iva=iva, total=total)


def compute_pvp_from_net_base(
    net_base_price: Decimal,
    iva_rate: Decimal,
    ieps_type: str,
    ieps_value: Decimal,
) -> Decimal:
    """Helper for Purchasing Manager when pricing from net base price."""
    bd = calculate_purchase_line(
        qty=Decimal("1.000"),
        unit_cost_net=net_base_price,
        iva_rate=iva_rate,
        ieps_type=ieps_type,
        ieps_value=ieps_value,
    )
    return bd.total


def calculate_weighted_avg_cost(
    prev_stock: Decimal,
    prev_avg_cost: Decimal,
    qty_in: Decimal,
    unit_cost_in: Decimal,
) -> Decimal:
    """
    Calculate new weighted average cost on inventory entry.
    If previous stock <= 0, the incoming cost becomes the new average cost.
    """
    s_prev = r3(prev_stock)
    c_prev = r4(prev_avg_cost)
    q_in = r3(qty_in)
    c_in = r4(unit_cost_in)

    if q_in <= ZERO:
        raise ValueError("La cantidad de entrada debe ser mayor a cero")
    if s_prev <= ZERO:
        return c_in

    total_qty = s_prev + q_in
    weighted = ((s_prev * c_prev) + (q_in * c_in)) / total_qty
    return r4(weighted)

export function money(val, decimals = 2) {
  const n = Number(val || 0);
  return new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);
}

export function num(val, decimals = 3) {
  return Number(val || 0).toLocaleString("es-MX", {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

export function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString("es-MX", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function iepsLabel(type, val) {
  if (type === "RATE") return `Tasa ${(Number(val) * 100).toFixed(2)}%`;
  if (type === "QUOTA") return `Cuota $${Number(val).toFixed(4)}/u`;
  return "Sin IEPS";
}

export function poStatusBadge(status) {
  const map = {
    OPEN: ["Abierto", "badge-blue"],
    PARTIAL: ["Parcialmente recibido", "badge-amber"],
    RECEIVED: ["Recibido completo", "badge-green"],
    CANCELLED: ["Cancelado", "badge-red"],
  };
  const [label, cls] = map[status] || [status, "badge-slate"];
  return `<span class="badge ${cls}">${label}</span>`;
}

export function movementBadge(type) {
  const map = {
    RECEPTION_IN: ["Entrada Recepción", "badge-green"],
    SALE_OUT: ["Salida Venta POS", "badge-blue"],
    CUSTOMER_RETURN_IN: ["Devolución Cliente", "badge-amber"],
    SUPPLIER_RETURN_OUT: ["Devolución Proveedor", "badge-red"],
    ADJUSTMENT_IN: ["Ajuste Entrada", "badge-green"],
    ADJUSTMENT_OUT: ["Ajuste Salida", "badge-red"],
    SHRINKAGE_OUT: ["Merma", "badge-red"],
    TRANSFER_IN: ["Traspaso Entrada", "badge-green"],
    TRANSFER_OUT: ["Traspaso Salida", "badge-amber"],
  };
  const [label, cls] = map[type] || [type, "badge-slate"];
  return `<span class="badge ${cls}">${label}</span>`;
}

// Client-side exact preview mirror of server tax engine (LIVA/LIEPS)
export function previewPurchaseTax(qty, unitCost, ivaRate, iepsType, iepsValue) {
  const q = Number(qty || 0);
  const c = Number(unitCost || 0);
  const ivaR = Number(ivaRate || 0);
  const iepsV = Number(iepsValue || 0);
  const subtotal = Math.round(q * c * 100) / 100;
  let ieps = 0;
  if (iepsType === "RATE") ieps = Math.round(subtotal * iepsV * 100) / 100;
  else if (iepsType === "QUOTA") ieps = Math.round(q * iepsV * 100) / 100;
  const iva = Math.round((subtotal + ieps) * ivaR * 100) / 100;
  const total = Math.round((subtotal + ieps + iva) * 100) / 100;
  return { subtotal, ieps, iva, total };
}

export function previewSaleFromPvp(qty, unitPvp, ivaRate, iepsType, iepsValue) {
  const q = Number(qty || 0);
  const p = Number(unitPvp || 0);
  const ivaR = Number(ivaRate || 0);
  const iepsV = Number(iepsValue || 0);
  const total = Math.round(q * p * 100) / 100;
  if (total === 0) return { subtotal: 0, ieps: 0, iva: 0, total: 0 };

  let subtotal = 0;
  let ieps = 0;
  if (iepsType === "NONE") {
    subtotal = Math.round((total / (1 + ivaR)) * 100) / 100;
  } else if (iepsType === "RATE") {
    subtotal = Math.round((total / ((1 + iepsV) * (1 + ivaR))) * 100) / 100;
    ieps = Math.round(subtotal * iepsV * 100) / 100;
  } else if (iepsType === "QUOTA") {
    const basePlusIeps = Math.round((total / (1 + ivaR)) * 100) / 100;
    ieps = Math.round(q * iepsV * 100) / 100;
    subtotal = Math.round((basePlusIeps - ieps) * 100) / 100;
  }
  const iva = Math.round((total - subtotal - ieps) * 100) / 100;
  return { subtotal, ieps, iva, total };
}

export function docHeaderHtml(docTitle = "", subtitle = "", printOnly = false) {
  const fs = window.__FISCAL__ || {};
  const company = fs.company_name ? `${esc(fs.company_name)}${fs.rfc ? ` · RFC: ${esc(fs.rfc)}` : ""}` : "";
  const addr = fs.fiscal_address ? esc(fs.fiscal_address) : "";
  const contact = fs.contact_info ? `Contacto: ${esc(fs.contact_info)}` : "";
  return `
    <div class="doc-header${printOnly ? " print-only" : ""}">
      <div class="doc-header-left">
        <img src="./assets/logo.png" alt="J SOLUTIONS" class="doc-header-logo" />
        <div>
          <div class="doc-header-brand">J SOLUTIONS</div>
          ${company ? `<div class="doc-header-meta"><strong>${company}</strong></div>` : ""}
          ${addr ? `<div class="doc-header-meta">${addr}</div>` : ""}
          ${contact ? `<div class="doc-header-meta">${contact}</div>` : ""}
        </div>
      </div>
      <div class="doc-header-right">
        ${docTitle ? `<div style="font-weight:700; font-size:13px;">${esc(docTitle)}</div>` : ""}
        ${subtitle ? `<div class="mono" style="font-weight:600;">${esc(subtitle)}</div>` : ""}
        <div class="muted" style="font-size:11px;">Emisión: ${fmtDate(new Date().toISOString())}</div>
      </div>
    </div>
  `;
}

import { api, getToken, setToken, showToast } from "./api.js";
import { esc } from "./format.js";
import { renderPOS } from "./pos.js";
import { renderCatalog } from "./catalog.js";
import { renderPurchases } from "./purchases.js";
import { renderKardex } from "./kardex.js";
import { renderExpiry } from "./expiry.js";
import { renderSalesReport } from "./sales_report.js";
import { renderAdmin } from "./admin.js";

const appEl = document.getElementById("app");
let currentUser = null;
let currentRoute = "pos";

const ROUTES = [
  { id: "pos", label: "POS / Cuenta", perm: "pos.read_prices", render: renderPOS },
  { id: "catalog", label: "Catálogo & Precios", perm: "catalog.read", render: renderCatalog },
  { id: "purchases", label: "Pedidos -> Recepciones -> Entradas", perm: "purchase_orders.read", render: renderPurchases },
  { id: "kardex", label: "Buscador & Kárdex Universal", perm: "kardex.read", render: renderKardex },
  { id: "expiry", label: "Caducidades & Mermas", perm: "kardex.adjust", render: renderExpiry },
  { id: "sales-report", label: "Ventas", perm: "pos.sales.read", render: renderSalesReport },
  { id: "admin", label: "Administración & RBAC", perm: null, render: renderAdmin },
];

function hasPerm(perm) {
  if (!perm) return true;
  if (!currentUser) return false;
  return currentUser.permissions.includes("*") || currentUser.permissions.includes(perm);
}

function defaultRouteForUser() {
  if (hasPerm("pos.sell")) return "pos";
  if (hasPerm("receptions.write")) return "purchases";
  if (hasPerm("catalog.write")) return "catalog";
  return "admin";
}

function renderLogin() {
  appEl.innerHTML = `
    <div class="login-shell">
      <div class="login-card">
        <div class="badge badge-blue" style="margin-bottom:8px;">POS + ERP Retail Integral (ACID + RBAC)</div>
        <h1>NexoPOS + ERP</h1>
        <p class="muted" style="margin-top:0;">Inicia sesión para operar caja, compras, almacén, kárdex y administración.</p>

        <form id="login-form">
          <div class="field" style="margin-bottom:10px;">
            <label>Usuario</label>
            <input class="input" id="login-user" value="admin" required />
          </div>
          <div class="field" style="margin-bottom:14px;">
            <label>Contraseña</label>
            <input class="input" id="login-pass" type="password" value="admin123" required />
          </div>
          <button class="btn btn-primary" type="submit" style="width:100%; padding:10px;">Ingresar al Sistema</button>
        </form>

        <div style="margin-top:18px; border-top:1px solid var(--border); padding-top:14px;">
          <div style="font-size:12px; font-weight:700; color:var(--text-muted); text-transform:uppercase;">Acceso Rápido por Rol (Datos Semilla)</div>
          <div class="demo-grid">
            <button class="demo-btn" data-u="admin" data-p="admin123">
              <strong>Administrador</strong>
              <span>admin / admin123 · Acceso total</span>
            </button>
            <button class="demo-btn" data-u="compras" data-p="compras123">
              <strong>Gerente de Compras</strong>
              <span>compras / compras123 · Catálogo, IVA/IEPS, Pedidos</span>
            </button>
            <button class="demo-btn" data-u="caja1" data-p="caja123">
              <strong>Cajero / POS</strong>
              <span>caja1 / caja123 · Ventas y Devoluciones</span>
            </button>
            <button class="demo-btn" data-u="almacen" data-p="almacen123">
              <strong>Almacén / Recepción</strong>
              <span>almacen / almacen123 · Recepciones, Entradas, Kárdex</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  async function doLogin(username, password) {
    try {
      const res = await api("/api/auth/login", {
        method: "POST",
        body: { username, password },
      });
      setToken(res.access_token);
      currentUser = res.user;
      currentRoute = defaultRouteForUser();
      await renderShell();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  document.getElementById("login-form").onsubmit = (e) => {
    e.preventDefault();
    doLogin(document.getElementById("login-user").value, document.getElementById("login-pass").value);
  };

  appEl.querySelectorAll(".demo-btn").forEach((btn) => {
    btn.onclick = () => doLogin(btn.dataset.u, btn.dataset.p);
  });
}

async function renderShell() {
  const visibleRoutes = ROUTES.filter(
    (r) =>
      hasPerm(r.perm) &&
      !(r.id === "admin" && ["CASHIER", "WAREHOUSE"].includes(currentUser?.role_code)) &&
      !(r.id === "sales-report" && currentUser?.role_code === "CASHIER")
  );
  if (!visibleRoutes.some((r) => r.id === currentRoute)) {
    currentRoute = visibleRoutes[0]?.id || "admin";
  }
  const activeRouteObj = visibleRoutes.find((r) => r.id === currentRoute) || visibleRoutes[0];

  appEl.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="brand" style="display:flex; justify-content:center; padding:8px;">
          <img src="./assets/logo.png" alt="J Solutions" style="max-width:100%; max-height:68px; object-fit:contain;" />
        </div>
        <nav class="nav-list">
          ${visibleRoutes
            .map(
              (r) => `
            <button class="nav-item ${r.id === currentRoute ? "active" : ""}" data-route="${r.id}">
              <span>${esc(r.label)}</span>
            </button>`
            )
            .join("")}
        </nav>
        <div class="user-box">
          <div class="user-name">${esc(currentUser.full_name)}</div>
          <div class="user-role">${esc(currentUser.role_name)}</div>
          <div style="margin-top:10px;">
            <button class="btn btn-secondary btn-sm" id="logout-btn" style="width:100%;">Cambiar Usuario / Salir</button>
          </div>
        </div>
      </aside>
      <div class="main-area">
        <header class="topbar">
          <h2>${esc(activeRouteObj.label)}</h2>
          <div class="flex-gap">
            <span class="badge badge-green">Sincronización ERP en tiempo real</span>
            <span class="badge badge-slate mono">@${esc(currentUser.username)}</span>
          </div>
        </header>
        <main class="content" id="view-content">Cargando...</main>
      </div>
    </div>
  `;

  appEl.querySelectorAll(".nav-item").forEach((btn) => {
    btn.onclick = async () => {
      currentRoute = btn.dataset.route;
      await renderShell();
    };
  });

  document.getElementById("logout-btn").onclick = () => {
    setToken(null);
    currentUser = null;
    renderLogin();
  };

  const viewContainer = document.getElementById("view-content");
  try {
    await activeRouteObj.render(viewContainer, { user: currentUser, hasPerm });
  } catch (err) {
    viewContainer.innerHTML = `<div class="alert alert-warn">Error cargando vista: ${esc(err.message)}</div>`;
  }
}

window.addEventListener("auth-expired", () => {
  currentUser = null;
  renderLogin();
});

async function bootstrap() {
  const token = getToken();
  if (!token) {
    renderLogin();
    return;
  }
  try {
    currentUser = await api("/api/auth/me");
    currentRoute = defaultRouteForUser();
    await renderShell();
  } catch {
    setToken(null);
    renderLogin();
  }
}

bootstrap();

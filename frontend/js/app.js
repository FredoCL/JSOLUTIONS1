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
        <div style="text-align:center; margin-bottom:14px;">
          <img src="./assets/logo.png" alt="J Solutions" style="max-height:80px; object-fit:contain;" />
        </div>

        <form id="login-form">
          <div class="field" style="margin-bottom:10px;">
            <label>Usuario</label>
            <input class="input" id="login-user" placeholder="Ingresa tu usuario" required />
          </div>
          <div class="field" style="margin-bottom:14px;">
            <label>Contraseña</label>
            <input class="input" id="login-pass" type="password" placeholder="Ingresa tu contraseña" required />
          </div>
          <button class="btn btn-primary" type="submit" style="width:100%; padding:10px;">Ingresar al Sistema</button>
        </form>
        <div class="muted" style="text-align:center; margin-top:12px; font-size:12.5px;">
          ¿Olvidaste la contraseña? Contactar a soporte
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
    <div class="layout" id="app-layout">
      <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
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
          <div class="flex-gap">
            <button class="btn btn-secondary btn-sm" id="sidebar-toggle-btn" title="Mostrar / Ocultar menú">☰</button>
            <h2>${esc(activeRouteObj.label)}</h2>
          </div>
          <div class="flex-gap">
            <span class="badge badge-green">Sincronización ERP en tiempo real</span>
            <span class="badge badge-slate mono">@${esc(currentUser.username)}</span>
          </div>
        </header>
        <main class="content" id="view-content">Cargando...</main>
      </div>
    </div>
  `;

  const layoutEl = document.getElementById("app-layout");
  const toggleSidebar = () => {
    if (window.innerWidth <= 900) {
      layoutEl.classList.toggle("sidebar-open");
    } else {
      layoutEl.classList.toggle("sidebar-collapsed");
    }
  };
  document.getElementById("sidebar-toggle-btn").onclick = toggleSidebar;
  document.getElementById("sidebar-backdrop").onclick = () => layoutEl.classList.remove("sidebar-open");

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
  const needsBranch = ["CASHIER", "GERENTE_TIENDA", "SUBGERENTE_TIENDA"].includes(currentUser?.role_code);
  if (needsBranch && !currentUser?.assigned_branch_id) {
    viewContainer.innerHTML = `
      <div class="card" style="max-width:520px; margin:40px auto; text-align:center;">
        <div class="alert alert-warn" style="font-size:15px; font-weight:700;">
          FALTA ASIGNAR SUCURSAL, CONTACTE CON SOPORTE
        </div>
      </div>
    `;
    return;
  }
  try {
    if (!window.__FISCAL__) {
      window.__FISCAL__ = await api("/api/admin/fiscal-settings").catch(() => ({}));
    }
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

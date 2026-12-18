import { api, showToast } from "./api.js";
import { esc, money, num } from "./format.js";

export async function renderAdmin(container, ctx) {
  const isAdmin = ctx.hasPerm("*");
  let activeTab = "general";
  let selectedBranchId = null;

  const [dashboard, roles, fiscal, users, branches, assignments] = await Promise.all([
    api("/api/admin/dashboard"),
    api("/api/admin/roles"),
    api("/api/admin/fiscal-settings"),
    isAdmin ? api("/api/admin/users") : Promise.resolve([]),
    isAdmin ? api("/api/branches").catch(() => []) : Promise.resolve([]),
    isAdmin ? api("/api/admin/assignments").catch(() => ({ branch_assignments: [], zone_assignments: [] })) : Promise.resolve({ branch_assignments: [], zone_assignments: [] }),
  ]);
  if (!selectedBranchId && branches.length > 0) selectedBranchId = branches[0].id;

  container.innerHTML = `
    ${
      isAdmin
        ? `
      <div class="tabs" style="margin-bottom:16px;">
        <button class="tab-btn active" data-admtab="general">Usuarios &amp; Parámetros</button>
        <button class="tab-btn" data-admtab="sucursales">Sucursales &amp; Cupo</button>
        <button class="tab-btn" data-admtab="jerarquia">Jerarquía de Zona</button>
        <button class="tab-btn" data-admtab="roles">Roles Retail</button>
      </div>
      <div id="adm-tab-general">
      <div class="grid-4" style="margin-bottom:16px;">
        <div class="kpi-card">
          <div class="kpi-label">Valuación Inventario</div>
          <div class="kpi-value">${money(dashboard.inventory_valuation_avg_cost)}</div>
          <div class="kpi-sub">${dashboard.active_products} artículos activos</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Ventas POS</div>
          <div class="kpi-value">${money(dashboard.sales_grand_total)}</div>
          <div class="kpi-sub">${dashboard.sales_count} ticket(s)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Pedidos Pendientes</div>
          <div class="kpi-value">${dashboard.open_or_partial_orders}</div>
          <div class="kpi-sub">${dashboard.total_receptions} recepciones</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Integridad Kárdex</div>
          <div class="kpi-value" style="color:${dashboard.kardex_integrity.is_consistent ? "var(--success)" : "var(--danger)"}">
            ${dashboard.kardex_integrity.is_consistent ? "100% Íntegro" : "Alerta"}
          </div>
          <div class="kpi-sub">${dashboard.low_stock_count} stock bajo</div>
        </div>
      </div>
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Parámetros Fiscales y Operativos</h3>
          </div>
          <div class="form-row">
            <div class="field"><label>Razón Social</label><input class="input" id="f-comp" value="${esc(fiscal.company_name)}" /></div>
            <div class="field"><label>RFC</label><input class="input" id="f-rfc" value="${esc(fiscal.rfc)}" /></div>
          </div>
          <div class="field" style="margin-bottom:10px;"><label>Domicilio Fiscal</label><input class="input" id="f-addr" value="${esc(fiscal.fiscal_address)}" /></div>
          <div class="field" style="margin-bottom:10px;"><label>Contacto (Teléfono / Correo)</label><input class="input" id="f-contact" value="${esc(fiscal.contact_info || "")}" placeholder="Ej. Tel: 55-0000-0000 · contacto@jsolutions.mx" /></div>
          <div class="form-row">
            <div class="field">
              <label>IVA Predeterminado</label>
              <select class="input" id="f-iva">
                <option value="0.16" ${fiscal.default_iva_rate === 0.16 ? "selected" : ""}>16%</option>
                <option value="0.08" ${fiscal.default_iva_rate === 0.08 ? "selected" : ""}>8%</option>
                <option value="0" ${fiscal.default_iva_rate === 0 ? "selected" : ""}>0%</option>
              </select>
            </div>
            <div class="field">
              <label>Stock Negativo</label>
              <select class="input" id="f-neg">
                <option value="false" ${!fiscal.allow_negative_stock ? "selected" : ""}>Bloqueado (Recomendado ACID)</option>
                <option value="true" ${fiscal.allow_negative_stock ? "selected" : ""}>Permitido</option>
              </select>
            </div>
          </div>
          <button class="btn btn-primary" id="save-fiscal-btn">Guardar Parámetros Fiscales</button>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Alta Rápida de Usuario (RBAC)</h3>
          </div>
          <div class="form-row">
            <div class="field"><label>Usuario *</label><input class="input" id="u-user" placeholder="ej. caja2" /></div>
            <div class="field"><label>Nombre Completo *</label><input class="input" id="u-name" /></div>
          </div>
          <div class="form-row">
            <div class="field"><label>Email *</label><input class="input" id="u-mail" placeholder="caja2@nexopos.mx" /></div>
            <div class="field"><label>Contraseña *</label><input class="input" id="u-pwd" type="password" value="demo123" /></div>
            <div class="field">
              <label>Rol *</label>
              <select class="input" id="u-role">
                ${roles.map((r) => `<option value="${r.code}">${esc(r.name)}</option>`).join("")}
              </select>
            </div>
          </div>
          <button class="btn btn-primary" id="create-user-btn">Crear Usuario</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Usuarios Registrados y Control de Acceso</h3>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Nombre Completo</th>
                <th>Correo</th>
                <th>Rol</th>
                <th>Estatus</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              ${users
                .map(
                  (u) => `
                <tr>
                  <td class="mono"><strong>${esc(u.username)}</strong></td>
                  <td>${esc(u.full_name)}</td>
                  <td>${esc(u.email)}</td>
                  <td><span class="badge badge-blue">${esc(u.role_name)}</span></td>
                  <td>${u.is_active ? `<span class="badge badge-green">Activo</span>` : `<span class="badge badge-red">Inactivo</span>`}</td>
                  <td>
                    <div class="flex-gap">
                      <button class="btn btn-secondary btn-sm toggle-user-btn" data-id="${u.id}" data-active="${u.is_active}">
                        ${u.is_active ? "Desactivar" : "Activar"}
                      </button>
                      <button class="btn btn-secondary btn-sm reset-pwd-btn" data-id="${u.id}" data-user="${esc(u.username)}">Contraseña</button>
                    </div>
                  </td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `
        : `<div class="alert alert-info">Tu rol actual permite visualizar KPIs y matriz de roles, pero solo el <strong>Administrador / Sistema</strong> puede editar usuarios o parámetros fiscales.</div>`
    }

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">Matriz de Roles y Permisos (RBAC)</h3>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Rol</th>
              <th>Descripción</th>
              <th>Permisos Granulares</th>
            </tr>
          </thead>
          <tbody>
            ${roles
              .map(
                (r) => `
              <tr>
                <td><strong>${esc(r.name)}</strong><div class="mono muted" style="font-size:11px;">${esc(r.code)}</div></td>
                <td>${esc(r.description)}</td>
                <td>${r.permissions.map((perm) => `<span class="code-chip">${esc(perm)}</span>`).join("")}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
      </div>

      <div id="adm-tab-sucursales" style="display:none;">
        <div class="grid-2">
          <div class="card">
            <div class="card-header"><h3 class="card-title">Nueva Sucursal</h3></div>
            <div class="form-row">
              <div class="field"><label>Código *</label><input class="input" id="br-code" placeholder="SUC-02" /></div>
              <div class="field"><label>Nombre *</label><input class="input" id="br-name" placeholder="Sucursal Norte" /></div>
            </div>
            <div class="field" style="margin-bottom:10px;"><label>Dirección</label><input class="input" id="br-addr" placeholder="Av. Principal #100" /></div>
            <button class="btn btn-primary" id="br-create-btn">Crear Sucursal</button>
          </div>
          <div class="card">
            <div class="card-header"><h3 class="card-title">Asignar Personal a Sucursal</h3></div>
            <div class="form-row">
              <div class="field">
                <label>Sucursal *</label>
                <select class="input" id="ba-branch">
                  ${branches.map((b) => `<option value="${b.id}" ${b.id === selectedBranchId ? "selected" : ""}>${esc(b.code)} — ${esc(b.name)}</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label>Usuario *</label>
                <select class="input" id="ba-user">
                  ${users.map((u) => `<option value="${u.id}">${esc(u.full_name)} (${esc(u.role_name)})</option>`).join("")}
                </select>
              </div>
            </div>
            <div class="field" style="margin-bottom:10px;">
              <label><input type="checkbox" id="ba-mgr" /> Perfil Gerencial (Máx. 2 por sucursal)</label>
            </div>
            <button class="btn btn-primary" id="ba-assign-btn">Asignar a Sucursal</button>
          </div>
        </div>
        <div class="card" id="ba-list-card"></div>
      </div>

      <div id="adm-tab-jerarquia" style="display:none;">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Asignar Supervisores / Asesores a Gerente de Zona</h3></div>
          <div class="form-row">
            <div class="field">
              <label>Gerente de Zona *</label>
              <select class="input" id="za-mgr">
                ${users.map((u) => `<option value="${u.id}">${esc(u.full_name)} (${esc(u.role_name)})</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label>Supervisor / Asesor Comercial *</label>
              <select class="input" id="za-sup">
                ${users.map((u) => `<option value="${u.id}">${esc(u.full_name)} (${esc(u.role_name)})</option>`).join("")}
              </select>
            </div>
            <div class="field" style="display:flex; align-items:flex-end;">
              <button class="btn btn-primary" id="za-assign-btn" style="width:100%;">Asignar a Zona</button>
            </div>
          </div>
          <div class="table-wrap" style="margin-top:12px;">
            <table>
              <thead>
                <tr>
                  <th>Gerente de Zona</th>
                  <th>Supervisor / Asesor Asignado</th>
                  <th>Rol</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                ${
                  assignments.zone_assignments.length
                    ? assignments.zone_assignments
                        .map(
                          (z) => `
                  <tr>
                    <td><strong>${esc(z.zone_manager_name)}</strong></td>
                    <td>${esc(z.supervisor_name)}</td>
                    <td><span class="badge badge-blue">${esc(z.supervisor_role)}</span></td>
                    <td><button class="btn btn-danger btn-sm za-del-btn" data-id="${z.id}">Quitar</button></td>
                  </tr>`
                        )
                        .join("")
                    : `<tr><td colspan="4" class="muted" style="text-align:center;">Sin asignaciones de zona registradas.</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div id="adm-tab-roles" style="display:none;"></div>
  `;

  if (isAdmin) {
    const rolesCard = container.querySelector("#adm-tab-general > .card:last-child");
    if (rolesCard) {
      document.getElementById("adm-tab-roles").appendChild(rolesCard);
    }

    const renderBranchQuota = () => {
      const bId = Number(document.getElementById("ba-branch").value);
      const b = branches.find((x) => x.id === bId);
      const rows = assignments.branch_assignments.filter((a) => a.branch_id === bId);
      const mgrCount = rows.filter((a) => a.is_managerial).length;
      document.getElementById("ba-list-card").innerHTML = `
        <div class="card-header">
          <h3 class="card-title">Personal en ${esc(b?.code || "")} ${esc(b?.name || "")}</h3>
          <div class="flex-gap">
            <span class="badge ${mgrCount >= 2 ? "badge-red" : "badge-blue"}">Gerenciales: ${mgrCount} / 2</span>
            <span class="badge ${rows.length >= 20 ? "badge-red" : "badge-green"}">Total Personal: ${rows.length} / 20</span>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Perfil</th><th>Acción</th></tr></thead>
            <tbody>
              ${
                rows.length
                  ? rows
                      .map(
                        (a) => `
                <tr>
                  <td class="mono">${esc(a.username)}</td>
                  <td>${esc(a.full_name)}</td>
                  <td>${esc(a.role_name)}</td>
                  <td>${a.is_managerial ? `<span class="badge badge-blue">Gerencial</span>` : `<span class="badge badge-slate">Operativo / Cajero</span>`}</td>
                  <td><button class="btn btn-danger btn-sm ba-del-btn" data-id="${a.id}">Quitar</button></td>
                </tr>`
                      )
                      .join("")
                  : `<tr><td colspan="5" class="muted" style="text-align:center;">Sin personal asignado a esta sucursal.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      `;
      document.querySelectorAll(".ba-del-btn").forEach((btn) => {
        btn.onclick = async () => {
          await api(`/api/admin/assignments/branch/${btn.dataset.id}`, { method: "DELETE" });
          showToast("Asignación eliminada", "info");
          await renderAdmin(container, ctx);
        };
      });
    };

    container.querySelectorAll("[data-admtab]").forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.admtab;
        container.querySelectorAll("[data-admtab]").forEach((b) => b.classList.toggle("active", b === btn));
        ["general", "sucursales", "jerarquia", "roles"].forEach((t) => {
          const el = document.getElementById(`adm-tab-${t}`);
          if (el) el.style.display = t === activeTab ? "" : "none";
        });
      };
    });

    if (branches.length > 0) {
      document.getElementById("ba-branch").onchange = renderBranchQuota;
      renderBranchQuota();
    }

    document.getElementById("br-create-btn").onclick = async () => {
      try {
        await api("/api/admin/branches", {
          method: "POST",
          body: {
            code: document.getElementById("br-code").value.trim(),
            name: document.getElementById("br-name").value.trim(),
            address: document.getElementById("br-addr").value.trim(),
          },
        });
        showToast("Sucursal creada", "success");
        await renderAdmin(container, ctx);
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    document.getElementById("ba-assign-btn").onclick = async () => {
      try {
        await api("/api/admin/assignments/branch", {
          method: "POST",
          body: {
            branch_id: Number(document.getElementById("ba-branch").value),
            user_id: Number(document.getElementById("ba-user").value),
            is_managerial: document.getElementById("ba-mgr").checked,
          },
        });
        showToast("Usuario asignado a sucursal", "success");
        await renderAdmin(container, ctx);
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    document.getElementById("za-assign-btn").onclick = async () => {
      try {
        await api("/api/admin/assignments/zone", {
          method: "POST",
          body: {
            zone_manager_id: Number(document.getElementById("za-mgr").value),
            supervisor_id: Number(document.getElementById("za-sup").value),
          },
        });
        showToast("Supervisor asignado a Gerente de Zona", "success");
        await renderAdmin(container, ctx);
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    document.querySelectorAll(".za-del-btn").forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/admin/assignments/zone/${btn.dataset.id}`, { method: "DELETE" });
        showToast("Asignación de zona eliminada", "info");
        await renderAdmin(container, ctx);
      };
    });
    document.getElementById("save-fiscal-btn").onclick = async () => {
      try {
        const updatedFiscal = await api("/api/admin/fiscal-settings", {
          method: "PUT",
          body: {
            company_name: document.getElementById("f-comp").value.trim(),
            rfc: document.getElementById("f-rfc").value.trim(),
            fiscal_address: document.getElementById("f-addr").value.trim(),
            contact_info: document.getElementById("f-contact").value.trim(),
            default_iva_rate: Number(document.getElementById("f-iva").value),
            currency_code: "MXN",
            allow_negative_stock: document.getElementById("f-neg").value === "true",
          },
        });
        window.__FISCAL__ = updatedFiscal;
        showToast("Parámetros fiscales actualizados", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    document.getElementById("create-user-btn").onclick = async () => {
      try {
        await api("/api/admin/users", {
          method: "POST",
          body: {
            username: document.getElementById("u-user").value.trim(),
            full_name: document.getElementById("u-name").value.trim(),
            email: document.getElementById("u-mail").value.trim(),
            password: document.getElementById("u-pwd").value,
            role_code: document.getElementById("u-role").value,
          },
        });
        showToast("Usuario creado", "success");
        await renderAdmin(container, ctx);
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    container.querySelectorAll(".toggle-user-btn").forEach((b) => {
      b.onclick = async () => {
        const currentlyActive = b.dataset.active === "true";
        try {
          await api(`/api/admin/users/${b.dataset.id}`, {
            method: "PATCH",
            body: { is_active: !currentlyActive },
          });
          showToast("Estatus de usuario actualizado", "success");
          await renderAdmin(container, ctx);
        } catch (err) {
          showToast(err.message, "error");
        }
      };
    });
    container.querySelectorAll(".reset-pwd-btn").forEach((b) => {
      b.onclick = async () => {
        const pwd = window.prompt(`Nueva contraseña para @${b.dataset.user} (mínimo 4 caracteres):`);
        if (!pwd) return;
        try {
          await api(`/api/admin/users/${b.dataset.id}`, {
            method: "PATCH",
            body: { password: pwd },
          });
          showToast(`Contraseña actualizada para @${b.dataset.user}`, "success");
        } catch (err) {
          showToast(err.message, "error");
        }
      };
    });
  }
}

import { api, showToast } from "./api.js";
import { docHeaderHtml, esc, fmtDate, money, num } from "./format.js";

export async function renderExpiry(container, ctx) {
  const canChangeBranch = ["ADMIN", "PURCHASING_MANAGER"].includes(ctx?.user?.role_code);
  const assignedBranchId = ctx?.user?.assigned_branch_id || 1;
  let branches = [];
  let products = [];
  let rows = [];
  let selectedProd = null;

  async function loadAll() {
    const [br, pr, logs] = await Promise.all([
      api("/api/branches").catch(() => [{ id: 1, code: "SUC-01", name: "Sucursal Matriz" }]),
      api("/api/kardex/search-products?q="),
      api("/api/expiry-shrinkage"),
    ]);
    branches = br;
    products = pr;
    rows = logs;
    if (!selectedProd && products.length > 0) selectedProd = products[0];
    draw();
  }

  function buildDashboardHtml() {
    const proximoRows = rows.filter((r) => r.status === "PROXIMO");
    const mermaRows = rows.filter((r) => r.status === "MERMA");

    const proxCost = proximoRows.reduce((a, r) => a + Number(r.total_amount || 0), 0);
    const proxQty = proximoRows.reduce((a, r) => a + Number(r.qty || 0), 0);
    const mermaCost = mermaRows.reduce((a, r) => a + Number(r.total_amount || 0), 0);
    const mermaQty = mermaRows.reduce((a, r) => a + Number(r.qty || 0), 0);
    const totalCost = proxCost + mermaCost;

    const urgentRows = [...proximoRows]
      .filter((r) => r.days_remaining !== null && r.days_remaining !== undefined)
      .sort((a, b) => a.days_remaining - b.days_remaining)
      .slice(0, 8);
    const maxUrgentCost = Math.max(1, ...urgentRows.map((r) => Number(r.total_amount || 0)));

    const proxPct = totalCost > 0 ? (proxCost / totalCost) * 100 : 50;
    const mermaPct = totalCost > 0 ? (mermaCost / totalCost) * 100 : 50;

    return `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Panel Gráfico — Próximos a Caducar, Mermas y Costos</h3>
        </div>
        <div class="grid-4" style="margin-bottom:14px;">
          <div class="kpi-card">
            <div class="kpi-label">Costo Próximos a Caducar</div>
            <div class="kpi-value" style="color:var(--warning)">${money(proxCost)}</div>
            <div class="kpi-sub">${num(proxQty)} pieza(s) en ${proximoRows.length} registro(s)</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Costo en Merma</div>
            <div class="kpi-value" style="color:var(--danger)">${money(mermaCost)}</div>
            <div class="kpi-sub">${num(mermaQty)} pieza(s) en ${mermaRows.length} registro(s)</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Impacto Económico Total</div>
            <div class="kpi-value">${money(totalCost)}</div>
            <div class="kpi-sub">${rows.length} registro(s) totales</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Críticos (≤ 15 días)</div>
            <div class="kpi-value" style="color:var(--danger)">${proximoRows.filter((r) => (r.days_remaining ?? 999) <= 15).length}</div>
            <div class="kpi-sub">Requieren atención inmediata</div>
          </div>
        </div>

        <div class="grid-2">
          <div class="breakdown-box">
            <div style="font-weight:700; margin-bottom:10px;">Próximos a Caducar Más Cercanos</div>
            ${
              urgentRows.length
                ? urgentRows
                    .map((r) => {
                      const d = Number(r.days_remaining ?? 0);
                      const color = d <= 15 ? "var(--danger)" : d <= 30 ? "var(--warning)" : "var(--primary)";
                      const barW = Math.max(8, Math.round((Number(r.total_amount || 0) / maxUrgentCost) * 100));
                      return `
                <div style="margin-bottom:8px;">
                  <div class="flex-gap" style="justify-content:space-between; font-size:12px; margin-bottom:2px;">
                    <span><strong class="mono">${esc(r.sku_primary)}</strong> · ${esc(r.description)}</span>
                    <span><strong style="color:${color};">${d} días</strong> · ${money(r.total_amount)}</span>
                  </div>
                  <div style="background:var(--border); border-radius:6px; height:8px; overflow:hidden;">
                    <div style="width:${barW}%; background:${color}; height:100%;"></div>
                  </div>
                </div>`;
                    })
                    .join("")
                : `<div class="muted" style="font-size:12.5px;">Sin artículos próximos a caducar registrados.</div>`
            }
          </div>

          <div class="breakdown-box">
            <div style="font-weight:700; margin-bottom:10px;">Comparativa de Costos (Próximos vs Merma)</div>
            <div style="display:flex; height:22px; border-radius:8px; overflow:hidden; margin-bottom:12px; background:var(--border);">
              <div style="width:${proxPct.toFixed(1)}%; background:var(--warning);" title="Próximos: ${money(proxCost)}"></div>
              <div style="width:${mermaPct.toFixed(1)}%; background:var(--danger);" title="Merma: ${money(mermaCost)}"></div>
            </div>
            <div class="breakdown-line">
              <span><span class="badge badge-amber">PROXIMO</span> ${proxPct.toFixed(1)}%</span>
              <strong>${money(proxCost)}</strong>
            </div>
            <div class="breakdown-line">
              <span><span class="badge badge-red">MERMA</span> ${mermaPct.toFixed(1)}%</span>
              <strong>${money(mermaCost)}</strong>
            </div>
            <div class="breakdown-line total">
              <span>Costo Total (Próximos + Merma)</span>
              <span>${money(totalCost)}</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function draw() {
    container.innerHTML = `
      ${docHeaderHtml("REPORTE DE PRÓXIMOS A CADUCAR Y MERMAS", "", true)}
      <div class="card no-print">
        <div class="card-header">
          <div>
            <h3 class="card-title">Registro de Próximos a Caducar (60 días) y Mermas</h3>
            <div class="muted" style="font-size:12px;">Captura por sucursal y usuario con autocompletado desde el catálogo maestro.</div>
          </div>
        </div>

        <div class="form-row">
          <div class="field">
            <label>Buscar por Código Interno / Barras *</label>
            <div class="flex-gap">
              <input class="input" id="exp-code-q" placeholder="Ej. BEB-001 o código de barras..." style="flex:1;" />
              <button class="btn btn-secondary btn-sm" id="exp-code-find">Buscar</button>
            </div>
          </div>
          <div class="field" style="grid-column:span 2;">
            <label>Artículo Seleccionado</label>
            <select class="input" id="exp-prod-sel">
              ${products.map((p) => `<option value="${p.id}" ${selectedProd && p.id === selectedProd.id ? "selected" : ""}>${esc(p.sku_primary)} — ${esc(p.description)} (${esc(p.presentation)}) · Costo: ${money(p.avg_cost, 4)}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="field">
            <label>Sucursal *</label>
            <select class="input" id="exp-branch" ${!canChangeBranch ? 'disabled style="background:#f8fafc;"' : ""}>
              ${branches.map((b) => `<option value="${b.id}" ${b.id === assignedBranchId ? "selected" : ""}>${esc(b.code)} — ${esc(b.name)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>Estatus *</label>
            <select class="input" id="exp-status">
              <option value="PROXIMO">PROXIMO (Próximo a caducar ≤ 60 días)</option>
              <option value="MERMA">MERMA (Producto dañado / caducado)</option>
            </select>
          </div>
          <div class="field">
            <label>Cantidad de Piezas *</label>
            <input class="input" id="exp-qty" type="number" step="0.001" min="0.001" value="1" />
          </div>
          <div class="field">
            <label>Fecha de Caducidad</label>
            <input class="input" id="exp-date" type="date" />
          </div>
        </div>

        <div class="form-row">
          <div class="field">
            <label>Costo Unitario ($)</label>
            <input class="input" id="exp-cost" type="number" step="0.0001" value="${selectedProd ? selectedProd.avg_cost : 0}" />
          </div>
          <div class="field" style="grid-column:span 2;">
            <label>Motivo / Observación (opcional)</label>
            <input class="input" id="exp-reason" placeholder="Ej. Lote próximo a vencer en anaquel / Empaque roto" maxlength="160" />
          </div>
          <div class="field" style="display:flex; align-items:flex-end;">
            <button class="btn btn-primary" id="exp-save-btn" style="width:100%;">Registrar Movimiento</button>
          </div>
        </div>
      </div>

      ${buildDashboardHtml()}

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Historial de Próximos a Caducar y Mermas</h3>
          <div class="flex-gap no-print">
            <select class="input" id="exp-f-branch" style="width:165px;">
              <option value="">Todas las sucursales</option>
              ${branches.map((b) => `<option value="${b.id}">${esc(b.code)} — ${esc(b.name)}</option>`).join("")}
            </select>
            <select class="input" id="exp-f-status" style="width:140px;">
              <option value="">Todos</option>
              <option value="PROXIMO">PROXIMO</option>
              <option value="MERMA">MERMA</option>
            </select>
            <input class="input" id="exp-f-q" placeholder="Buscar SKU, folio, usuario..." style="width:190px;" />
            <button class="btn btn-secondary btn-sm" id="exp-f-btn">Filtrar</button>
            <button class="btn btn-secondary btn-sm" onclick="window.print()">PDF / Imprimir</button>
            <button class="btn btn-success btn-sm" id="exp-excel-btn">Exportar Excel (CSV)</button>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Folio</th>
                <th>ID / Sucursal</th>
                <th>Usuario</th>
                <th>Código Interno</th>
                <th>Descripción / Presentación</th>
                <th>Estatus</th>
                <th class="num">Piezas</th>
                <th>Caducidad (Días)</th>
                <th class="num">Costo Unit.</th>
                <th class="num">Importe</th>
                <th>Motivo</th>
                <th>Fecha Registro</th>
              </tr>
            </thead>
            <tbody>
              ${
                rows.length
                  ? rows
                      .map(
                        (r) => `
                <tr>
                  <td class="mono"><strong>${esc(r.folio)}</strong></td>
                  <td><span class="badge badge-slate">${r.branch_id}</span> ${esc(r.branch_code)} · ${esc(r.branch_name)}</td>
                  <td>${esc(r.user_name)}</td>
                  <td class="mono"><strong>${esc(r.sku_primary)}</strong></td>
                  <td>${esc(r.description)}<div class="muted" style="font-size:11.5px;">${esc(r.presentation)}</div></td>
                  <td><span class="badge ${r.status === "PROXIMO" ? "badge-amber" : "badge-red"}">${esc(r.status)}</span></td>
                  <td class="num"><strong>${num(r.qty)}</strong></td>
                  <td>${r.expiration_date ? `${esc(r.expiration_date)} (${r.days_remaining} d)` : "—"}</td>
                  <td class="num">${money(r.unit_cost, 4)}</td>
                  <td class="num"><strong>${money(r.total_amount)}</strong></td>
                  <td style="font-size:12px;">${esc(r.reason || "—")}</td>
                  <td>${fmtDate(r.created_at)}</td>
                </tr>`
                      )
                      .join("")
                  : `<tr><td colspan="12" class="muted" style="text-align:center; padding:18px;">Sin registros de caducidad o merma.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById("exp-prod-sel").onchange = (e) => {
      selectedProd = products.find((p) => p.id === Number(e.target.value)) || null;
      if (selectedProd) document.getElementById("exp-cost").value = selectedProd.avg_cost;
    };

    document.getElementById("exp-code-find").onclick = async () => {
      const q = document.getElementById("exp-code-q").value.trim();
      const found = await api(`/api/kardex/search-products?q=${encodeURIComponent(q)}`);
      if (found.length > 0) {
        selectedProd = found[0];
        document.getElementById("exp-prod-sel").value = String(selectedProd.id);
        document.getElementById("exp-cost").value = selectedProd.avg_cost;
        showToast(`Artículo seleccionado: ${selectedProd.sku_primary}`, "info");
      } else {
        showToast("No se encontró ningún artículo con ese código", "error");
      }
    };

    document.getElementById("exp-save-btn").onclick = async () => {
      const status = document.getElementById("exp-status").value;
      const expDate = document.getElementById("exp-date").value || null;
      if (status === "PROXIMO" && !expDate) {
        showToast("La fecha de caducidad es obligatoria para PROXIMO", "error");
        return;
      }
      try {
        const created = await api("/api/expiry-shrinkage", {
          method: "POST",
          body: {
            branch_id: Number(document.getElementById("exp-branch").value),
            product_id: Number(document.getElementById("exp-prod-sel").value),
            status,
            qty: Number(document.getElementById("exp-qty").value || 0),
            expiration_date: expDate,
            unit_cost: Number(document.getElementById("exp-cost").value || 0),
            reason: document.getElementById("exp-reason").value.trim(),
          },
        });
        showToast(`Registro ${created.folio} guardado`, "success");
        await loadAll();
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    document.getElementById("exp-f-btn").onclick = async () => {
      const params = new URLSearchParams();
      const b = document.getElementById("exp-f-branch").value;
      const s = document.getElementById("exp-f-status").value;
      const q = document.getElementById("exp-f-q").value.trim();
      if (b) params.set("branch_id", b);
      if (s) params.set("status_filter", s);
      if (q) params.set("q", q);
      rows = await api(`/api/expiry-shrinkage?${params.toString()}`);
      draw();
    };

    document.getElementById("exp-excel-btn").onclick = () => {
      const q = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
      const header = [
        "Folio", "ID Sucursal", "Codigo Sucursal", "Sucursal", "Usuario",
        "Codigo Interno", "Descripcion", "Presentacion", "Estatus",
        "Piezas", "Fecha Caducidad", "Dias Restantes", "Costo Unitario", "Importe Total", "Motivo", "Fecha Registro"
      ];
      const csvRows = rows.map((r) => [
        r.folio, r.branch_id, r.branch_code, q(r.branch_name), q(r.user_name),
        r.sku_primary, q(r.description), q(r.presentation), r.status,
        r.qty, r.expiration_date || "", r.days_remaining ?? "", r.unit_cost, r.total_amount, q(r.reason), r.created_at || ""
      ]);
      const csv = "\uFEFF" + [header.join(","), ...csvRows.map((x) => x.join(","))].join("\r\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "caducidades_y_mermas.csv";
      a.click();
      URL.revokeObjectURL(url);
      showToast("Reporte Excel (CSV) descargado", "success");
    };
  }

  await loadAll();
}

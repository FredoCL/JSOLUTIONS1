import { api, showToast } from "./api.js";
import { docHeaderHtml, esc, fmtDate, money, num } from "./format.js";
import { openModal } from "./modal.js";

export async function renderSalesReport(container) {
  const today = new Date().toISOString().slice(0, 10);
  let mode = "day";
  let activeTab = "reportes";
  let reportType = "detail";
  let dayVal = today;
  let monthVal = today.slice(0, 7);
  let yearVal = today.slice(0, 4);
  let sales = [];
  let shifts = [];
  let productsMap = new Map();

  function getRange() {
    if (mode === "day") return { from: dayVal, to: dayVal };
    if (mode === "month") {
      const [y, m] = monthVal.split("-").map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      return { from: `${monthVal}-01`, to: `${monthVal}-${String(lastDay).padStart(2, "0")}` };
    }
    return { from: `${yearVal}-01-01`, to: `${yearVal}-12-31` };
  }

  async function loadSales() {
    const { from, to } = getRange();
    const [salesData, prodsData, shiftsData] = await Promise.all([
      api(`/api/sales?date_from=${encodeURIComponent(from)}&date_to=${encodeURIComponent(to)}`),
      productsMap.size === 0 ? api("/api/products").catch(() => []) : Promise.resolve(null),
      api("/api/shifts").catch(() => []),
    ]);
    sales = salesData;
    shifts = shiftsData;
    if (prodsData) {
      productsMap = new Map(prodsData.map((p) => [p.id, p]));
    }
    draw();
  }

  function showCorteTicketModal(sh) {
    openModal(
      `Ticket de Corte de Caja — Turno #${sh.id}`,
      `
      ${docHeaderHtml("TICKET DE CORTE DE CAJA", `Turno #${sh.id}`)}
      <div class="grid-2" style="margin-bottom:12px; font-size:13px;">
        <div>
          <div><strong>Cajero (Entrega):</strong> ${esc(sh.cashier_name)}</div>
          <div><strong>Autorizó Base:</strong> ${esc(sh.authorized_by_name)}</div>
          <div><strong>Apertura:</strong> ${fmtDate(sh.opened_at)}</div>
        </div>
        <div>
          <div><strong>Cierre / Corte:</strong> ${fmtDate(sh.closed_at)}</div>
          <div><strong>Base Liquidada:</strong> <span class="badge badge-green">${money(sh.opening_cash)}</span></div>
          <div><strong>Estatus:</strong> <span class="badge badge-blue">${esc(sh.status)}</span></div>
        </div>
      </div>
      <div class="breakdown-box" style="margin-bottom:14px;">
        <div class="breakdown-line"><span>Efectivo (CASH):</span><strong>${money(sh.cash_total)}</strong></div>
        <div class="breakdown-line"><span>Pagos con Tarjeta (CARD):</span><strong>${money(sh.card_total)}</strong></div>
        <div class="breakdown-line"><span>Recargas Telefónicas (RECHARGE):</span><strong>${money(sh.recharge_total)}</strong></div>
        <div class="breakdown-line"><span>Transferencias (TRANSFER):</span><strong>${money(sh.transfer_total)}</strong></div>
        <div class="breakdown-line"><span>Vales (VOUCHER):</span><strong>${money(sh.voucher_total)}</strong></div>
        <div class="breakdown-line"><span>Mixto (MIXED):</span><strong>${money(sh.mixed_total)}</strong></div>
        <div class="breakdown-line total"><span>TOTAL VENTAS DEL CORTE:</span><span>${money(sh.grand_total)}</span></div>
      </div>
      <div class="grid-2" style="margin-top:20px; padding-top:12px; text-align:center;">
        <div>
          <div style="width:200px; border-bottom:1px solid var(--text); margin:24px auto 4px;"></div>
          <div class="muted" style="font-size:11.5px;">Firma quien realiza el Corte (Gerente)</div>
        </div>
        <div>
          <div style="width:200px; border-bottom:1px solid var(--text); margin:24px auto 4px;"></div>
          <div class="muted" style="font-size:11.5px;">Firma quien entrega (Cajero)</div>
        </div>
      </div>
      <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
        <button class="btn btn-primary" onclick="window.print()">Imprimir Ticket de Corte</button>
      </div>
      `
    );
  }

  function showSaleDetail(sale) {
    openModal(
      `Detalle de Venta — ${esc(sale.sale_folio)}`,
      `
      ${docHeaderHtml("TICKET / DETALLE DE VENTA", sale.sale_folio)}
      <div class="grid-2" style="margin-bottom:12px;">
        <div>
          <div><strong>Folio:</strong> <span class="mono">${esc(sale.sale_folio)}</span></div>
          <div><strong>Fecha / Hora:</strong> ${fmtDate(sale.created_at)}</div>
          <div><strong>Cliente:</strong> ${esc(sale.customer_name)}</div>
        </div>
        <div>
          <div><strong>Cajero:</strong> ${esc(sale.cashier_name)}</div>
          <div><strong>Método de Pago:</strong> ${esc(sale.payment_method)}</div>
          <div><strong>Estatus:</strong> <span class="badge badge-blue">${esc(sale.status)}</span></div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>SKU / Artículo</th>
              <th class="num">Cant.</th>
              <th class="num">PVP</th>
              <th class="num">Costo</th>
              <th class="num">Subtotal</th>
              <th class="num">IEPS</th>
              <th class="num">IVA</th>
              <th class="num">Total</th>
            </tr>
          </thead>
          <tbody>
            ${(sale.items || [])
              .map(
                (it) => `
              <tr>
                <td>
                  <span class="mono">${esc(it.sku_primary)}</span> · <strong>${esc(it.description)}</strong>
                  <div class="muted" style="font-size:11.5px;">Código: ${esc(it.code_used)} · ${esc(it.presentation)}</div>
                </td>
                <td class="num">${num(it.qty)}</td>
                <td class="num">${money(it.unit_price_pvp)}</td>
                <td class="num">${money(it.line_cost_total)}</td>
                <td class="num">${money(it.line_subtotal)}</td>
                <td class="num">${money(it.line_ieps)}</td>
                <td class="num">${money(it.line_iva)}</td>
                <td class="num"><strong>${money(it.line_total)}</strong></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
      <div class="grid-2" style="margin-top:12px;">
        <div class="breakdown-box">
          <div class="breakdown-line"><span>Costo Total:</span><strong>${money(sale.total_cost)}</strong></div>
          <div class="breakdown-line"><span>Utilidad Bruta:</span><strong style="color:var(--success)">${money(sale.gross_profit)}</strong></div>
          <div class="breakdown-line"><span>Recibido / Cambio:</span><span>${money(sale.amount_tendered)} / ${money(sale.change_due)}</span></div>
        </div>
        <div class="breakdown-box">
          <div class="breakdown-line"><span>Subtotal:</span><span>${money(sale.subtotal)}</span></div>
          <div class="breakdown-line"><span>IEPS:</span><span>${money(sale.ieps_total)}</span></div>
          <div class="breakdown-line"><span>IVA:</span><span>${money(sale.iva_total)}</span></div>
          <div class="breakdown-line total"><span>TOTAL VENTA:</span><span>${money(sale.grand_total)}</span></div>
        </div>
      </div>
      <div class="flex-gap no-print" style="justify-content:flex-end; margin-top:12px;">
        <button class="btn btn-primary" onclick="window.print()">PDF / Imprimir</button>
      </div>
      `
    );
  }

  function groupItems(keyFn) {
    const map = new Map();
    for (const s of sales) {
      for (const it of s.items || []) {
        const prod = productsMap.get(it.product_id);
        const key = keyFn(s, it, prod);
        if (!map.has(key)) {
          map.set(key, { key, qty: 0, cost: 0, subtotal: 0, ieps: 0, iva: 0, total: 0 });
        }
        const acc = map.get(key);
        acc.qty += Number(it.qty || 0);
        acc.cost += Number(it.line_cost_total || 0);
        acc.subtotal += Number(it.line_subtotal || 0);
        acc.ieps += Number(it.line_ieps || 0);
        acc.iva += Number(it.line_iva || 0);
        acc.total += Number(it.line_total || 0);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }

  function groupSales(keyFn) {
    const map = new Map();
    for (const s of sales) {
      const key = keyFn(s);
      if (!map.has(key)) {
        map.set(key, { key, tickets: 0, cost: 0, subtotal: 0, ieps: 0, iva: 0, total: 0 });
      }
      const acc = map.get(key);
      acc.tickets += 1;
      acc.cost += Number(s.total_cost || 0);
      acc.subtotal += Number(s.subtotal || 0);
      acc.ieps += Number(s.ieps_total || 0);
      acc.iva += Number(s.iva_total || 0);
      acc.total += Number(s.grand_total || 0);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }

  function renderGroupedTable(rows, firstColTitle, isTickets = false) {
    if (!rows.length) {
      return `<tr><td colspan="8" class="muted" style="text-align:center; padding:18px;">Sin datos en el período seleccionado.</td></tr>`;
    }
    return rows
      .map((r) => {
        const profit = r.subtotal - r.cost;
        const marginPct = r.subtotal > 0 ? (profit / r.subtotal) * 100 : 0;
        return `
        <tr>
          <td><strong>${esc(r.key)}</strong></td>
          <td class="num">${isTickets ? r.tickets : num(r.qty)}</td>
          <td class="num">${money(r.cost)}</td>
          <td class="num">${money(r.subtotal)}</td>
          <td class="num">${money(r.ieps)}</td>
          <td class="num">${money(r.iva)}</td>
          <td class="num"><strong>${money(r.total)}</strong></td>
          <td class="num" style="color:var(--success)"><strong>${money(profit)}</strong> (${marginPct.toFixed(1)}%)</td>
        </tr>`;
      })
      .join("");
  }

  function draw() {
    const totalSales = sales.reduce((a, s) => a + Number(s.grand_total || 0), 0);
    const totalCost = sales.reduce((a, s) => a + Number(s.total_cost || 0), 0);
    const totalProfit = sales.reduce((a, s) => a + Number(s.gross_profit || 0), 0);

    let tableHtml = "";
    if (reportType === "cut") {
      tableHtml = `
        <table>
          <thead>
            <tr>
              <th>Turno</th>
              <th>Cajero</th>
              <th>Apertura</th>
              <th class="num">Base</th>
              <th>Base Liq.</th>
              <th>Estatus</th>
              <th class="num">Total Venta</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${
              shifts.length
                ? shifts
                    .map(
                      (sh) => `
              <tr>
                <td class="mono">#${sh.id}</td>
                <td>${esc(sh.cashier_name)}</td>
                <td>${fmtDate(sh.opened_at)}</td>
                <td class="num">${money(sh.opening_cash)}</td>
                <td>${sh.base_liquidated ? `<span class="badge badge-green">Liquidada</span>` : `<span class="badge badge-amber">Pendiente</span>`}</td>
                <td><span class="badge ${sh.status === "OPEN" ? "badge-blue" : "badge-slate"}">${esc(sh.status)}</span></td>
                <td class="num"><strong>${money(sh.grand_total)}</strong></td>
                <td>
                  <div class="flex-gap">
                    ${sh.status === "OPEN" && !sh.base_liquidated ? `<button class="btn btn-secondary btn-sm sh-liq-btn" data-id="${sh.id}">1. Liquidar Base</button>` : ""}
                    ${sh.status === "OPEN" && sh.base_liquidated ? `<button class="btn btn-primary btn-sm sh-close-btn" data-id="${sh.id}">2. Realizar Corte</button>` : ""}
                    ${sh.status === "CLOSED" ? `<button class="btn btn-secondary btn-sm sh-print-btn" data-id="${sh.id}">Imprimir Corte</button>` : ""}
                  </div>
                </td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="8" class="muted" style="text-align:center; padding:18px;">Sin turnos de caja registrados.</td></tr>`
            }
          </tbody>
        </table>
      `;
    } else if (reportType === "detail") {
      tableHtml = `
        <table>
          <thead>
            <tr>
              <th>Folio</th>
              <th>Fecha / Hora</th>
              <th>Cajero</th>
              <th>Método</th>
              <th>Estatus</th>
              <th class="num">Costo</th>
              <th class="num">Subtotal</th>
              <th class="num">IEPS</th>
              <th class="num">IVA</th>
              <th class="num">Total</th>
              <th>Detalle</th>
            </tr>
          </thead>
          <tbody>
            ${
              sales.length
                ? sales
                    .map(
                      (s) => `
              <tr>
                <td class="mono"><strong>${esc(s.sale_folio)}</strong></td>
                <td>${fmtDate(s.created_at)}</td>
                <td>${esc(s.cashier_name)}</td>
                <td>${esc(s.payment_method)}</td>
                <td><span class="badge badge-blue">${esc(s.status)}</span></td>
                <td class="num">${money(s.total_cost)}</td>
                <td class="num">${money(s.subtotal)}</td>
                <td class="num">${money(s.ieps_total)}</td>
                <td class="num">${money(s.iva_total)}</td>
                <td class="num"><strong>${money(s.grand_total)}</strong></td>
                <td><button class="btn btn-secondary btn-sm sr-view-btn" data-id="${s.id}">Ver Detalle</button></td>
              </tr>`
                    )
                    .join("")
                : `<tr><td colspan="11" class="muted" style="text-align:center; padding:18px;">No hay ventas registradas en el período seleccionado.</td></tr>`
            }
          </tbody>
        </table>
      `;
    } else {
      const cfg = {
        supplier: { title: "Proveedor", isTickets: false, fn: () => groupItems((_, __, p) => p?.primary_supplier_name || "Sin proveedor") },
        category: { title: "Categoría", isTickets: false, fn: () => groupItems((_, __, p) => p?.category || "General") },
        margins: { title: "Artículo (Márgenes y Utilidades)", isTickets: false, fn: () => groupItems((_, it) => `${it.sku_primary} — ${it.description}`) },
        product: { title: "Tipo / Producto", isTickets: false, fn: () => groupItems((_, it, p) => `[${p?.category || "General"}] ${it.sku_primary} — ${it.description}`) },
        negative: {
          title: "Artículo con Existencia Negativa / Sin Stock",
          isTickets: false,
          fn: () =>
            groupItems((_, it, p) => {
              const stk = Number(p?.current_stock ?? 0);
              return stk <= 0 ? `${it.sku_primary} — ${it.description} (Exist: ${num(stk)})` : null;
            }).filter((r) => r.key !== null),
        },
        hour: {
          title: "Hora del Día",
          isTickets: true,
          fn: () =>
            groupSales((s) => {
              const h = s.created_at ? new Date(s.created_at).getHours() : 0;
              return `${String(h).padStart(2, "0")}:00 - ${String(h).padStart(2, "0")}:59`;
            }),
        },
        cashier: { title: "Cajero", isTickets: true, fn: () => groupSales((s) => s.cashier_name || "Sin cajero") },
        shift: {
          title: "Turno",
          isTickets: true,
          fn: () =>
            groupSales((s) => {
              const h = s.created_at ? new Date(s.created_at).getHours() : 0;
              if (h >= 6 && h < 14) return "Matutino (06:00 - 14:00)";
              if (h >= 14 && h < 22) return "Vespertino (14:00 - 22:00)";
              return "Nocturno (22:00 - 06:00)";
            }),
        },
      }[reportType];

      const grouped = cfg.fn();
      tableHtml = `
        <table>
          <thead>
            <tr>
              <th>${cfg.title}</th>
              <th class="num">${cfg.isTickets ? "Tickets" : "Piezas"}</th>
              <th class="num">Costo</th>
              <th class="num">Subtotal</th>
              <th class="num">IEPS</th>
              <th class="num">IVA</th>
              <th class="num">Venta Total</th>
              <th class="num">Utilidad / Margen</th>
            </tr>
          </thead>
          <tbody>${renderGroupedTable(grouped, cfg.title, cfg.isTickets)}</tbody>
        </table>
      `;
    }

    container.innerHTML = `
      <div class="tabs">
        <button class="tab-btn ${activeTab === "reportes" ? "active" : ""}" data-srtab="reportes">Reportes de Ventas</button>
        <button class="tab-btn ${activeTab === "cajeros" ? "active" : ""}" data-srtab="cajeros">Cajeros</button>
      </div>
      ${
        activeTab === "cajeros"
          ? `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Cajeros &amp; Cortes de Caja (Turnos)</h3>
            <div class="flex-gap">
              <input class="input" id="sh-conc-date" type="date" value="${today}" style="width:155px;" />
              <button class="btn btn-primary btn-sm" id="sh-concentrado-btn">Concentrado de Cortes (Matriz)</button>
              <span class="badge badge-slate">${shifts.length} turno(s)</span>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Turno</th>
                  <th>Cajero</th>
                  <th>Apertura</th>
                  <th class="num">Base</th>
                  <th>Base Liq.</th>
                  <th>Estatus</th>
                  <th class="num">Total Venta</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                ${
                  shifts.length
                    ? shifts
                        .map(
                          (sh) => `
                  <tr>
                    <td class="mono">#${sh.id}</td>
                    <td>${esc(sh.cashier_name)}</td>
                    <td>${fmtDate(sh.opened_at)}</td>
                    <td class="num">${money(sh.opening_cash)}</td>
                    <td>${sh.base_liquidated ? `<span class="badge badge-green">Liquidada</span>` : `<span class="badge badge-amber">Pendiente</span>`}</td>
                    <td><span class="badge ${sh.status === "OPEN" ? "badge-blue" : "badge-slate"}">${esc(sh.status)}</span></td>
                    <td class="num"><strong>${money(sh.grand_total)}</strong></td>
                    <td>
                      <div class="flex-gap">
                        ${sh.status === "OPEN" && !sh.base_liquidated ? `<button class="btn btn-secondary btn-sm sh-liq-btn" data-id="${sh.id}">1. Liquidar Base</button>` : ""}
                        ${sh.status === "OPEN" && sh.base_liquidated ? `<button class="btn btn-primary btn-sm sh-close-btn" data-id="${sh.id}">2. Realizar Corte</button>` : ""}
                        ${sh.status === "CLOSED" ? `<button class="btn btn-secondary btn-sm sh-print-btn" data-id="${sh.id}">Imprimir Corte</button>` : ""}
                      </div>
                    </td>
                  </tr>`
                        )
                        .join("")
                    : `<tr><td colspan="8" class="muted" style="text-align:center; padding:18px;">Sin turnos de caja registrados.</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </div>
      `
          : `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Ventas y Reportes</h3>
          <div class="flex-gap">
            <select class="input" id="sr-type" style="width:205px;">
              <option value="detail" ${reportType === "detail" ? "selected" : ""}>Ventas Detalladas</option>
              <option value="supplier" ${reportType === "supplier" ? "selected" : ""}>Por Proveedor</option>
              <option value="category" ${reportType === "category" ? "selected" : ""}>Por Categoría</option>
              <option value="margins" ${reportType === "margins" ? "selected" : ""}>Márgenes y Utilidades</option>
              <option value="product" ${reportType === "product" ? "selected" : ""}>Por Tipo / Producto</option>
              <option value="hour" ${reportType === "hour" ? "selected" : ""}>Por Hora</option>
              <option value="cashier" ${reportType === "cashier" ? "selected" : ""}>Por Cajero</option>
              <option value="shift" ${reportType === "shift" ? "selected" : ""}>Por Turno</option>
              <option value="negative" ${reportType === "negative" ? "selected" : ""}>Venta Negativa (Sin Existencia)</option>
            </select>
            <select class="input" id="sr-mode" style="width:120px;">
              <option value="day" ${mode === "day" ? "selected" : ""}>Por Día</option>
              <option value="month" ${mode === "month" ? "selected" : ""}>Por Mes</option>
              <option value="year" ${mode === "year" ? "selected" : ""}>Por Año</option>
            </select>
            ${
              mode === "day"
                ? `<input class="input" id="sr-val" type="date" value="${dayVal}" style="width:150px;" />`
                : mode === "month"
                  ? `<input class="input" id="sr-val" type="month" value="${monthVal}" style="width:150px;" />`
                  : `<input class="input" id="sr-val" type="number" min="2020" max="2099" value="${yearVal}" style="width:100px;" />`
            }
            <button class="btn btn-primary btn-sm" id="sr-query-btn">Consultar</button>
          </div>
        </div>

        <div class="grid-4" style="margin-bottom:14px;">
          <div class="kpi-card">
            <div class="kpi-label">Tickets</div>
            <div class="kpi-value">${sales.length}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Venta Total</div>
            <div class="kpi-value">${money(totalSales)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Costo Total</div>
            <div class="kpi-value">${money(totalCost)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Utilidad Bruta</div>
            <div class="kpi-value" style="color:var(--success)">${money(totalProfit)}</div>
          </div>
        </div>

        <div class="table-wrap">${tableHtml}</div>
      </div>
      `
      }
    `;

    container.querySelectorAll("[data-srtab]").forEach((b) => {
      b.onclick = () => {
        activeTab = b.dataset.srtab;
        draw();
      };
    });

    if (activeTab === "reportes") {
      document.getElementById("sr-type").onchange = (e) => {
        reportType = e.target.value;
        draw();
      };
      document.getElementById("sr-mode").onchange = (e) => {
        mode = e.target.value;
        draw();
      };
      document.getElementById("sr-query-btn").onclick = async () => {
        const val = document.getElementById("sr-val").value;
        if (mode === "day") dayVal = val;
        else if (mode === "month") monthVal = val;
        else yearVal = val;
        await loadSales();
      };
    }
    container.querySelectorAll(".sr-view-btn").forEach((btn) => {
      btn.onclick = () => {
        const s = sales.find((x) => x.id === Number(btn.dataset.id));
        if (s) showSaleDetail(s);
      };
    });
    container.querySelectorAll(".sh-liq-btn").forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/shifts/${btn.dataset.id}/liquidate-base`, { method: "POST" });
        await loadSales();
      };
    });
    container.querySelectorAll(".sh-close-btn").forEach((btn) => {
      btn.onclick = async () => {
        const closed = await api(`/api/shifts/${btn.dataset.id}/close`, { method: "POST", body: { notes: "" } });
        await loadSales();
        showCorteTicketModal(closed);
      };
    });
    container.querySelectorAll(".sh-print-btn").forEach((btn) => {
      btn.onclick = () => {
        const sh = shifts.find((x) => x.id === Number(btn.dataset.id));
        if (sh) showCorteTicketModal(sh);
      };
    });
    const concBtn = document.getElementById("sh-concentrado-btn");
    if (concBtn) {
      concBtn.onclick = () => {
        const selDate = document.getElementById("sh-conc-date")?.value || today;
        const pendingForDay = shifts.filter(
          (s) => s.status !== "CLOSED" && ((s.opened_at || "").slice(0, 10) === selDate)
        );
        if (pendingForDay.length > 0) {
          showToast(
            `No se puede visualizar/imprimir: hay ${pendingForDay.length} cajero(s) sin liquidar y cerrar en ${selDate}.`,
            "error"
          );
          return;
        }
        const closed = shifts.filter(
          (s) => s.status === "CLOSED" && ((s.closed_at || s.opened_at || "").slice(0, 10) === selDate)
        );
        if (!closed.length) {
          showToast(`No hay cortes cerrados para el día ${selDate}`, "info");
          return;
        }
        const concepts = [
          { label: "TOTAL Z (VENTA TOTAL)", fn: (s) => s.grand_total },
          { label: "BASE INICIAL LIQUIDADA", fn: (s) => s.opening_cash },
          { label: "EFECTIVO", fn: (s) => s.cash_total },
          { label: "TARJETA", fn: (s) => s.card_total },
          { label: "RECARGAS TELEFÓNICAS", fn: (s) => s.recharge_total },
          { label: "TRANSFERENCIAS (SPEI)", fn: (s) => s.transfer_total },
          { label: "VALES", fn: (s) => s.voucher_total },
          { label: "MIXTO", fn: (s) => s.mixed_total },
        ];
        openModal(
          "Concentrado de Cortes Liquidados de Todas las Cajas",
          `
          ${docHeaderHtml("CONCENTRADO DE CORTES DE CAJA", `Fecha: ${selDate}`)}
          <div class="flex-gap" style="justify-content:space-between; margin-bottom:10px; font-size:12.5px;">
            <div><strong>Fecha de Impresión:</strong> ${fmtDate(new Date().toISOString())}</div>
            <div><strong>Turnos incluidos:</strong> ${closed.length}</div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>CONCEPTO</th>
                  ${closed.map((s) => `<th class="num">CAJ #${s.id}<div class="muted" style="font-size:10px;">${esc(s.cashier_name)}</div></th>`).join("")}
                  <th class="num">TOTALES</th>
                </tr>
              </thead>
              <tbody>
                ${concepts
                  .map((c) => {
                    const rowTot = closed.reduce((a, s) => a + Number(c.fn(s) || 0), 0);
                    return `
                  <tr>
                    <td><strong>${c.label}</strong></td>
                    ${closed.map((s) => `<td class="num">${money(c.fn(s))}</td>`).join("")}
                    <td class="num"><strong>${money(rowTot)}</strong></td>
                  </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
          <div class="grid-2" style="margin-top:24px; padding-top:12px; text-align:center;">
            <div>
              <div style="width:220px; border-bottom:1px solid var(--text); margin:24px auto 4px;"></div>
              <div class="muted" style="font-size:11.5px;">FIRMAS CAJEROS</div>
            </div>
            <div>
              <div style="width:220px; border-bottom:1px solid var(--text); margin:24px auto 4px;"></div>
              <div class="muted" style="font-size:11.5px;">FIRMA GERENTE</div>
            </div>
          </div>
          <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
            <button class="btn btn-primary" onclick="window.print()">Imprimir Concentrado</button>
          </div>
          `
        );
      };
    }
  }

  await loadSales();
}

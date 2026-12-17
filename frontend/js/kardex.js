import { api, showToast } from "./api.js";
import { esc, fmtDate, iepsLabel, money, movementBadge, num } from "./format.js";

export async function renderKardex(container, ctx) {
  const canAdjust = ctx.hasPerm("kardex.adjust");
  let activeTab = "buscador";
  let searchResults = [];
  let hasSearched = false;
  let selectedReport = null;
  let ledgerRows = [];
  let productsAll = [];

  async function loadInitial() {
    const [prods, ledger] = await Promise.all([
      api("/api/kardex/search-products?q="),
      api("/api/kardex/movements?limit=150"),
    ]);
    productsAll = prods;
    ledgerRows = ledger;
    draw();
  }

  async function selectProductReport(productId, dateFrom = "", dateTo = "", movType = "") {
    const params = new URLSearchParams();
    if (dateFrom) params.set("date_from", dateFrom);
    if (dateTo) params.set("date_to", dateTo);
    if (movType) params.set("movement_type", movType);
    selectedReport = await api(`/api/kardex/products/${productId}/report?${params.toString()}`);
    draw();
  }

  function draw() {
    container.innerHTML = `
      <div class="tabs">
        <button class="tab-btn ${activeTab === "buscador" ? "active" : ""}" data-tab="buscador">Buscador de Producto y Reporte Completo</button>
        <button class="tab-btn ${activeTab === "universal" ? "active" : ""}" data-tab="universal">Kárdex Universal (Todos los Movimientos)</button>
      </div>
      <div id="kardex-body"></div>
    `;

    container.querySelectorAll(".tab-btn").forEach((b) => {
      b.onclick = () => {
        activeTab = b.dataset.tab;
        draw();
      };
    });

    const body = document.getElementById("kardex-body");
    if (activeTab === "buscador") {
      const rpt = selectedReport;
      const p = rpt?.product;
      const tb = p?.tax_breakdown;

      body.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Buscador Universal de Producto (Código Interno, Barras, Alterno/Proveedor o Descripción)</h3>
          </div>
          <form id="k-search-form" class="flex-gap">
            <input class="input" id="k-search-q" placeholder="Ej. INT-COLA600, 7501055300075, BV-RC600, Refresco..." style="flex:1;" />
            <button class="btn btn-primary" type="submit">Buscar Producto</button>
          </form>
          ${
            hasSearched && searchResults.length > 0
              ? `<div class="flex-gap" style="margin-top:10px;">
            ${searchResults
              .slice(0, 12)
              .map(
                (item) => `
              <button class="btn ${p && p.id === item.id ? "btn-primary" : "btn-secondary"} btn-sm k-pick-prod" data-id="${item.id}">
                <span class="mono">${esc(item.sku_primary)}</span> · ${esc(item.description)} (${num(item.current_stock)})
              </button>`
              )
              .join("")}
          </div>`
              : ""
          }
        </div>

        ${
          rpt
            ? `
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title" style="font-size:17px;">Reporte Completo: ${esc(p.description)}</h3>
                <div class="muted">${esc(p.presentation)} · Categoría: ${esc(p.category)} · Proveedor Principal: <strong>${esc(rpt.supplier?.business_name || "—")}</strong> (${esc(rpt.supplier?.code || "")})</div>
              </div>
              <div class="flex-gap">
                <span class="badge badge-blue" style="font-size:13px; padding:5px 12px;">Existencia Actual: ${num(p.current_stock)}</span>
              </div>
            </div>

            <div class="grid-2">
              <div class="breakdown-box">
                <div style="font-weight:700; margin-bottom:6px;">Códigos Asociados (Internos, Barras y Alternos/Proveedor)</div>
                ${p.codes
                  .map(
                    (c) => `
                  <div class="breakdown-line">
                    <span>
                      <span class="code-chip">${esc(c.code)}</span>
                      <span class="badge ${c.code_type === "INTERNAL" ? "badge-blue" : c.code_type === "BARCODE" ? "badge-slate" : "badge-amber"}">${esc(c.code_type)}</span>
                      ${!c.is_active ? `<span class="badge badge-red">Baja histórica</span>` : ""}
                    </span>
                    <span class="muted" style="font-size:12px;">${esc(c.supplier_name || c.notes || "")}</span>
                  </div>`
                  )
                  .join("")}
              </div>

              <div class="breakdown-box">
                <div style="font-weight:700; margin-bottom:6px;">Desglose de Costos, Impuestos y Carga en Cuenta</div>
                <div class="breakdown-line"><span>Último costo unitario neto:</span><span>${money(p.last_unit_cost, 4)}</span></div>
                <div class="breakdown-line"><span>Costo promedio ponderado actual:</span><strong>${money(p.avg_cost, 4)}</strong></div>
                <div class="breakdown-line"><span>Precio Base sin impuestos (Subtotal):</span><span>${money(tb.unit_subtotal_base)}</span></div>
                <div class="breakdown-line"><span>IEPS separado (${iepsLabel(p.ieps_type, p.ieps_value)}):</span><span>${money(tb.unit_ieps)}</span></div>
                <div class="breakdown-line"><span>IVA separado (${(p.iva_rate * 100).toFixed(0)}%):</span><span>${money(tb.unit_iva)}</span></div>
                <div class="breakdown-line"><span>Margen bruto cargado sobre costo:</span><strong style="color:var(--success)">${money(tb.unit_margin_amount)} (${tb.margin_pct_over_sale}%)</strong></div>
                <div class="breakdown-line total"><span>Precio Venta al Público (PVP):</span><span>${money(p.sale_price)}</span></div>
              </div>
            </div>

            <div class="card-header" style="margin-top:16px;">
              <h4 style="margin:0;">Historial Cronológico de Kárdex (${rpt.kardex_summary.movements_count} movs · Entradas: +${num(rpt.kardex_summary.total_qty_in)} · Salidas: -${num(rpt.kardex_summary.total_qty_out)})</h4>
              <div class="flex-gap">
                <input class="input" id="rpt-df" type="date" style="width:145px;" />
                <input class="input" id="rpt-dt" type="date" style="width:145px;" />
                <select class="input" id="rpt-mt" style="width:180px;">
                  <option value="">Todos los tipos</option>
                  <option value="RECEPTION_IN">Entrada Recepción</option>
                  <option value="SALE_OUT">Salida Venta POS</option>
                  <option value="CUSTOMER_RETURN_IN">Devolución Cliente</option>
                  <option value="SUPPLIER_RETURN_OUT">Devolución Proveedor</option>
                  <option value="ADJUSTMENT_IN">Ajuste Entrada</option>
                  <option value="ADJUSTMENT_OUT">Ajuste Salida</option>
                  <option value="SHRINKAGE_OUT">Merma</option>
                </select>
                <button class="btn btn-secondary btn-sm" id="rpt-filter-btn">Filtrar Kárdex</button>
              </div>
            </div>

            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Fecha / Hora</th>
                    <th>Tipo Movimiento</th>
                    <th>Folio / Ref.</th>
                    <th class="num">Ant.</th>
                    <th class="num">Cant.</th>
                    <th class="num">Post.</th>
                    <th class="num">Costo Mov.</th>
                    <th class="num">Costo Prom.</th>
                    <th class="num">Subt / IEPS / IVA</th>
                    <th>Usuario</th>
                    <th>Notas</th>
                  </tr>
                </thead>
                <tbody>
                  ${rpt.kardex_movements
                    .map(
                      (m) => `
                    <tr>
                      <td>${fmtDate(m.created_at)}</td>
                      <td>${movementBadge(m.movement_type)}</td>
                      <td class="mono"><strong>${esc(m.reference_folio)}</strong></td>
                      <td class="num">${num(m.stock_before)}</td>
                      <td class="num" style="font-weight:700; color:${m.qty_delta > 0 ? "var(--success)" : "var(--danger)"}">
                        ${m.qty_delta > 0 ? `+${num(m.qty_delta)}` : num(m.qty_delta)}
                      </td>
                      <td class="num"><strong>${num(m.stock_after)}</strong></td>
                      <td class="num">${money(m.unit_cost, 4)}</td>
                      <td class="num">${money(m.avg_cost_after, 4)}</td>
                      <td class="num" style="font-size:11.5px;">
                        ${money(m.subtotal_amount)} / ${money(m.ieps_amount)} / ${money(m.iva_amount)}
                      </td>
                      <td>${esc(m.user_name)}</td>
                      <td style="font-size:12px;">${esc(m.notes)}</td>
                    </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>
        `
            : ""
        }
      `;

      document.getElementById("k-search-form").onsubmit = async (e) => {
        e.preventDefault();
        const q = document.getElementById("k-search-q").value.trim();
        hasSearched = true;
        searchResults = await api(`/api/kardex/search-products?q=${encodeURIComponent(q)}`);
        if (searchResults.length > 0) {
          await selectProductReport(searchResults[0].id);
        } else {
          selectedReport = null;
          draw();
          showToast("No se encontraron artículos con ese código o descripción", "info");
        }
      };

      body.querySelectorAll(".k-pick-prod").forEach((b) => {
        b.onclick = () => selectProductReport(Number(b.dataset.id));
      });

      const rptBtn = document.getElementById("rpt-filter-btn");
      if (rptBtn && p) {
        rptBtn.onclick = () =>
          selectProductReport(
            p.id,
            document.getElementById("rpt-df").value,
            document.getElementById("rpt-dt").value,
            document.getElementById("rpt-mt").value
          );
      }
    } else {
      body.innerHTML = `
        ${
          canAdjust
            ? `
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Registrar Ajuste, Merma, Traspaso o Devolución a Proveedor</h3>
            </div>
            <div class="form-row">
              <div class="field" style="grid-column:span 2;">
                <label>Artículo *</label>
                <select class="input" id="adj-prod">
                  ${productsAll.map((p) => `<option value="${p.id}">${esc(p.sku_primary)} — ${esc(p.description)} (Exist: ${num(p.current_stock)})</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label>Tipo de Movimiento *</label>
                <select class="input" id="adj-type">
                  <option value="SHRINKAGE_OUT">Salida por Merma</option>
                  <option value="ADJUSTMENT_OUT">Salida por Ajuste</option>
                  <option value="ADJUSTMENT_IN">Entrada por Ajuste</option>
                  <option value="SUPPLIER_RETURN_OUT">Devolución a Proveedor</option>
                  <option value="TRANSFER_OUT">Traspaso Salida</option>
                  <option value="TRANSFER_IN">Traspaso Entrada</option>
                </select>
              </div>
              <div class="field">
                <label>Cantidad *</label>
                <input class="input" id="adj-qty" type="number" step="0.001" value="1" />
              </div>
            </div>
            <div class="flex-gap">
              <input class="input" id="adj-notes" placeholder="Motivo / folio de respaldo (obligatorio)..." style="flex:1;" />
              <button class="btn btn-primary" id="adj-save-btn">Registrar en Kárdex</button>
            </div>
          </div>
        `
            : ""
        }

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Bitácora Universal de Kárdex</h3>
            <div class="flex-gap">
              <input class="input" id="ku-q" placeholder="Artículo, código o folio..." style="width:210px;" />
              <select class="input" id="ku-type" style="width:185px;">
                <option value="">Todos los movimientos</option>
                <option value="RECEPTION_IN">Entrada Recepción</option>
                <option value="SALE_OUT">Salida Venta POS</option>
                <option value="CUSTOMER_RETURN_IN">Devolución Cliente</option>
                <option value="SUPPLIER_RETURN_OUT">Devolución Proveedor</option>
                <option value="ADJUSTMENT_IN">Ajuste Entrada</option>
                <option value="ADJUSTMENT_OUT">Ajuste Salida</option>
                <option value="SHRINKAGE_OUT">Merma</option>
              </select>
              <button class="btn btn-secondary btn-sm" id="ku-filter-btn">Filtrar</button>
              <button class="btn btn-secondary btn-sm" id="ku-integrity-btn">Auditar Integridad</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Fecha / Hora</th>
                  <th>Tipo</th>
                  <th>Folio</th>
                  <th>Artículo</th>
                  <th class="num">Ant.</th>
                  <th class="num">Cant.</th>
                  <th class="num">Post.</th>
                  <th class="num">Costo Unit.</th>
                  <th class="num">Total Imp.</th>
                  <th>Responsable</th>
                  <th>Notas</th>
                </tr>
              </thead>
              <tbody>
                ${ledgerRows
                  .map(
                    (m) => `
                  <tr>
                    <td>${fmtDate(m.created_at)}</td>
                    <td>${movementBadge(m.movement_type)}</td>
                    <td class="mono"><strong>${esc(m.reference_folio)}</strong></td>
                    <td><span class="mono">${esc(m.sku_primary)}</span> · ${esc(m.description)}</td>
                    <td class="num">${num(m.stock_before)}</td>
                    <td class="num" style="font-weight:700; color:${m.qty_delta > 0 ? "var(--success)" : "var(--danger)"}">
                      ${m.qty_delta > 0 ? `+${num(m.qty_delta)}` : num(m.qty_delta)}
                    </td>
                    <td class="num"><strong>${num(m.stock_after)}</strong></td>
                    <td class="num">${money(m.unit_cost, 4)}</td>
                    <td class="num">${money(m.total_amount)}</td>
                    <td>${esc(m.user_name)}</td>
                    <td style="font-size:12px;">${esc(m.notes)}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;

      const adjBtn = document.getElementById("adj-save-btn");
      if (adjBtn) {
        adjBtn.onclick = async () => {
          try {
            const mov = await api("/api/kardex/movements", {
              method: "POST",
              body: {
                product_id: Number(document.getElementById("adj-prod").value),
                movement_type: document.getElementById("adj-type").value,
                qty: Number(document.getElementById("adj-qty").value || 0),
                notes: document.getElementById("adj-notes").value.trim(),
              },
            });
            showToast(`Movimiento ${mov.reference_folio} registrado en Kárdex`, "success");
            await loadInitial();
          } catch (err) {
            showToast(err.message, "error");
          }
        };
      }

      document.getElementById("ku-filter-btn").onclick = async () => {
        const params = new URLSearchParams();
        const q = document.getElementById("ku-q").value.trim();
        const t = document.getElementById("ku-type").value;
        if (q) params.set("q", q);
        if (t) params.set("movement_type", t);
        ledgerRows = await api(`/api/kardex/movements?${params.toString()}`);
        draw();
      };

      document.getElementById("ku-integrity-btn").onclick = async () => {
        const res = await api("/api/kardex/integrity");
        if (res.is_consistent) {
          showToast(`Integridad 100% verificada en ${res.products_checked} artículos`, "success");
        } else {
          showToast(`Se detectaron ${res.discrepancies.length} discrepancias`, "error");
        }
      };
    }
  }

  await loadInitial();
}

import { api, showToast } from "./api.js";
import { docHeaderHtml, esc, fmtDate, iepsLabel, money, num, poStatusBadge, previewPurchaseTax } from "./format.js";
import { openModal } from "./modal.js";

export async function renderPurchases(container, ctx) {
  const canCreatePO = ctx.hasPerm("purchase_orders.write");
  const canCancelPO = ctx.hasPerm("purchase_orders.cancel");
  const canReceive = ctx.hasPerm("receptions.write");

  let activeTab = canReceive && !canCreatePO ? "recepciones" : "pedidos";
  let orders = [];
  let entries = [];
  let suppliers = [];
  let products = [];
  let selectedPoForReception = null;

  async function loadAll() {
    const [poData, entData, supData, prodData] = await Promise.all([
      api("/api/purchase-orders"),
      ctx.hasPerm("entries.read") ? api("/api/entries") : Promise.resolve([]),
      api("/api/suppliers").catch(() => []),
      api("/api/products").catch(() => []),
    ]);
    orders = poData;
    entries = entData;
    suppliers = supData;
    products = prodData;
    draw();
  }

  function showCreateOrderModal() {
    let draftLines = [];

    openModal(
      "Nuevo Pedido a Proveedor",
      `
      <div class="form-row">
        <div class="field">
          <label>Proveedor *</label>
          <select class="input" id="po-sup">
            ${suppliers.map((s) => `<option value="${s.id}">${esc(s.business_name)} (${esc(s.code)})</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label>Fecha Esperada</label>
          <input class="input" id="po-date" type="date" />
        </div>
      </div>
      <div class="field" style="margin-bottom:10px;">
        <label>Observaciones del Pedido</label>
        <input class="input" id="po-notes" placeholder="Ej. Reposición semanal / entrega en almacén central" />
      </div>

      <div class="card" style="background:var(--surface-alt); margin-bottom:10px;">
        <div style="font-weight:700; margin-bottom:8px;">Agregar Artículo al Pedido</div>
        <div class="form-row">
          <div class="field" style="grid-column:span 2;">
            <label>Artículo</label>
            <select class="input" id="po-add-prod">
              ${products.map((p) => `<option value="${p.id}" data-cost="${p.last_unit_cost}">${esc(p.sku_primary)} — ${esc(p.description)} (Últ. costo: ${money(p.last_unit_cost)})</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>Unidad de Pedido</label>
            <select class="input" id="po-add-unit">
              <option value="PIECES">Piezas</option>
              <option value="BOXES">Cajas / Empaque</option>
            </select>
          </div>
          <div class="field">
            <label>Cantidad Solicitada</label>
            <input class="input" id="po-add-qty" type="number" step="0.001" value="10" />
          </div>
          <div class="field">
            <label>Costo Pactado Neto ($)</label>
            <input class="input" id="po-add-cost" type="number" step="0.0001" value="${products[0]?.last_unit_cost || 0}" />
          </div>
        </div>
        <button class="btn btn-secondary btn-sm" id="po-add-line-btn">+ Agregar Partida</button>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Artículo</th>
              <th class="num">Cant.</th>
              <th class="num">Costo Unit.</th>
              <th class="num">Subtotal</th>
              <th class="num">IEPS</th>
              <th class="num">IVA</th>
              <th class="num">Total Est.</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="po-draft-tbody"></tbody>
        </table>
      </div>
      <div class="breakdown-box" id="po-draft-totals" style="margin-top:10px;"></div>
      <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
        <button class="btn btn-primary" id="po-submit-btn">Generar Pedido</button>
      </div>
      `,
      (close) => {
        const supSel = document.getElementById("po-sup");
        const prodSel = document.getElementById("po-add-prod");
        const costInp = document.getElementById("po-add-cost");

        const refreshProductsForSupplier = (clearDraft = false) => {
          const supId = Number(supSel.value);
          if (clearDraft && draftLines.length > 0) {
            draftLines = [];
            renderDraft();
          }
          const supProducts = products.filter(
            (p) =>
              p.primary_supplier_id === supId ||
              (p.codes || []).some((c) => c.is_active && c.supplier_id === supId)
          );
          if (supProducts.length === 0) {
            prodSel.innerHTML = `<option value="">— Este proveedor no tiene artículos asignados —</option>`;
            costInp.value = 0;
          } else {
            prodSel.innerHTML = supProducts
              .map(
                (p) =>
                  `<option value="${p.id}" data-cost="${p.last_unit_cost}">${esc(p.sku_primary)} — ${esc(p.description)} (Últ. costo: ${money(p.last_unit_cost)})</option>`
              )
              .join("");
            costInp.value = supProducts[0].last_unit_cost || 0;
          }
        };

        supSel.onchange = () => refreshProductsForSupplier(true);
        prodSel.onchange = () => {
          const opt = prodSel.selectedOptions[0];
          costInp.value = opt?.dataset.cost || 0;
        };

        const renderDraft = () => {
          let sub = 0, ieps = 0, iva = 0, tot = 0;
          const tbody = document.getElementById("po-draft-tbody");
          tbody.innerHTML = draftLines
            .map((ln, idx) => {
              const bd = previewPurchaseTax(ln.qty, ln.cost, ln.prod.iva_rate, ln.prod.ieps_type, ln.prod.ieps_value);
              sub += bd.subtotal;
              ieps += bd.ieps;
              iva += bd.iva;
              tot += bd.total;
              return `
                <tr>
                  <td>${esc(ln.prod.sku_primary)} — ${esc(ln.prod.description)}</td>
                  <td class="num">${num(ln.qty)}</td>
                  <td class="num">${money(ln.cost, 4)}</td>
                  <td class="num">${money(bd.subtotal)}</td>
                  <td class="num">${money(bd.ieps)}</td>
                  <td class="num">${money(bd.iva)}</td>
                  <td class="num"><strong>${money(bd.total)}</strong></td>
                  <td><button class="btn btn-secondary btn-sm po-del-ln" data-idx="${idx}">✕</button></td>
                </tr>`;
            })
            .join("");

          document.getElementById("po-draft-totals").innerHTML = `
            <div class="breakdown-line"><span>Subtotal estimado:</span><span>${money(sub)}</span></div>
            <div class="breakdown-line"><span>IEPS estimado:</span><span>${money(ieps)}</span></div>
            <div class="breakdown-line"><span>IVA estimado:</span><span>${money(iva)}</span></div>
            <div class="breakdown-line total"><span>Total Estimado del Pedido:</span><span>${money(tot)}</span></div>
          `;
          tbody.querySelectorAll(".po-del-ln").forEach((b) => {
            b.onclick = () => {
              draftLines.splice(Number(b.dataset.idx), 1);
              renderDraft();
            };
          });
        };

        document.getElementById("po-add-line-btn").onclick = () => {
          const pid = Number(prodSel.value);
          const rawQty = Number(document.getElementById("po-add-qty").value || 0);
          const unitMode = document.getElementById("po-add-unit").value;
          const cost = Number(costInp.value || 0);
          const prod = products.find((p) => p.id === pid);
          if (!prod || rawQty <= 0) {
            showToast("Selecciona artículo y cantidad mayor a cero", "error");
            return;
          }
          const factor = unitMode === "BOXES" ? Number(prod.pack_qty || 1) : 1;
          const qty = Math.round(rawQty * factor * 1000) / 1000;
          if (draftLines.some((l) => l.prod.id === pid)) {
            showToast("El artículo ya está incluido en el pedido", "error");
            return;
          }
          draftLines.push({ prod, qty, cost });
          renderDraft();
        };

        document.getElementById("po-submit-btn").onclick = async () => {
          if (!draftLines.length) {
            showToast("Agrega al menos un artículo al pedido", "error");
            return;
          }
          try {
            const po = await api("/api/purchase-orders", {
              method: "POST",
              body: {
                supplier_id: Number(document.getElementById("po-sup").value),
                expected_date: document.getElementById("po-date").value || null,
                notes: document.getElementById("po-notes").value.trim(),
                items: draftLines.map((l) => ({
                  product_id: l.prod.id,
                  qty_ordered: l.qty,
                  agreed_unit_cost: l.cost,
                })),
              },
            });
            showToast(`Pedido ${po.order_number} creado`, "success");
            close();
            await loadAll();
          } catch (err) {
            showToast(err.message, "error");
          }
        };

        refreshProductsForSupplier(false);
        renderDraft();
      }
    );
  }

  function showOrderDetailModal(po) {
    openModal(
      `Detalle del Pedido ${esc(po.order_number)}`,
      `
      ${docHeaderHtml("ORDEN DE COMPRA / PEDIDO", po.order_number)}
      <div class="flex-gap" style="justify-content:space-between; margin-bottom:10px;">
        <div>
          <div><strong>Proveedor:</strong> ${esc(po.supplier_name)}</div>
          <div><strong>Creado por:</strong> ${esc(po.created_by_name)} (${fmtDate(po.created_at)})</div>
          <div><strong>Notas:</strong> ${esc(po.notes || "—")}</div>
        </div>
        <div>${poStatusBadge(po.status)}</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>SKU</th>
              <th>Descripción</th>
              <th class="num">Solicitado</th>
              <th class="num">Recibido</th>
              <th class="num">Pendiente</th>
              <th class="num">Costo Pactado</th>
            </tr>
          </thead>
          <tbody>
            ${po.items
              .map(
                (it) => `
              <tr>
                <td class="mono">${esc(it.sku_primary)}</td>
                <td>${esc(it.description)}</td>
                <td class="num">${num(it.qty_ordered)}</td>
                <td class="num">${num(it.qty_received)}</td>
                <td class="num"><strong>${num(it.qty_pending)}</strong></td>
                <td class="num">${money(it.agreed_unit_cost, 4)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
      <div class="breakdown-box" style="margin-top:12px;">
        <div class="breakdown-line"><span>Subtotal estimado:</span><span>${money(po.estimated_subtotal)}</span></div>
        <div class="breakdown-line"><span>IEPS estimado:</span><span>${money(po.estimated_ieps)}</span></div>
        <div class="breakdown-line"><span>IVA estimado:</span><span>${money(po.estimated_iva)}</span></div>
        <div class="breakdown-line total"><span>Total Estimado:</span><span>${money(po.estimated_total)}</span></div>
      </div>
      <div class="flex-gap" style="justify-content:flex-end; margin-top:12px;">
        <button class="btn btn-secondary btn-sm" id="po-one-xls">XLS (CSV)</button>
        <button class="btn btn-secondary btn-sm" id="po-one-json">JSON</button>
        <button class="btn btn-secondary btn-sm" id="po-one-ftp">FTP (.txt)</button>
        <button class="btn btn-primary btn-sm" onclick="window.print()">PDF / Imprimir</button>
      </div>
      `,
      () => {
        const dl = (c, f, m) => {
          const b = new Blob([c], { type: m });
          const u = URL.createObjectURL(b);
          const a = document.createElement("a");
          a.href = u;
          a.download = f;
          a.click();
          URL.revokeObjectURL(u);
        };
        document.getElementById("po-one-xls").onclick = () => {
          const hdr = ["Pedido", "Proveedor", "Estatus", "Fecha", "SKU", "Descripcion", "Solicitado", "Recibido", "Pendiente", "Costo Pactado"];
          const rows = (po.items || []).map((it) => [
            po.order_number,
            `"${(po.supplier_name || "").replaceAll('"', '""')}"`,
            po.status,
            po.created_at || "",
            it.sku_primary,
            `"${(it.description || "").replaceAll('"', '""')}"`,
            it.qty_ordered,
            it.qty_received,
            it.qty_pending,
            it.agreed_unit_cost,
          ]);
          dl("\uFEFF" + [hdr.join(","), ...rows.map((r) => r.join(","))].join("\r\n"), `${po.order_number}.csv`, "text/csv;charset=utf-8;");
        };
        document.getElementById("po-one-json").onclick = () => {
          dl(JSON.stringify(po, null, 2), `${po.order_number}.json`, "application/json;charset=utf-8;");
        };
        document.getElementById("po-one-ftp").onclick = () => {
          const lines = (po.items || []).map((it) =>
            [po.order_number, po.supplier_name, po.status, it.sku_primary, it.description, it.qty_ordered, it.qty_received, it.qty_pending, it.agreed_unit_cost].join("|")
          );
          dl(lines.join("\n"), `${po.order_number}_ftp.txt`, "text/plain;charset=utf-8;");
        };
      }
    );
  }

  function showEntryDetailModal(rec) {
    const renderTicket = (copyLabel) => `
      <div style="border:1px solid var(--border); border-radius:8px; padding:12px; margin-bottom:14px;">
        ${docHeaderHtml("TICKET DE RECEPCIÓN Y ENTRADA", `${rec.entry_folio} · ${copyLabel}`)}
        <div class="flex-gap" style="justify-content:space-between; margin-bottom:8px; border-bottom:1px solid var(--border); padding-bottom:6px;">
          <strong>Ticket de Recepción — ${esc(rec.entry_folio)} / ${esc(rec.reception_folio)}</strong>
          <span class="badge badge-blue">${esc(copyLabel)}</span>
        </div>
        <div class="grid-2" style="margin-bottom:10px; font-size:12.5px;">
          <div>
            <div><strong>Pedido origen:</strong> <span class="mono">${esc(rec.order_number)}</span></div>
            <div><strong>Proveedor:</strong> ${esc(rec.supplier_name)}</div>
            <div><strong>Factura:</strong> <span class="mono">${esc(rec.invoice_number)}</span></div>
          </div>
          <div>
            <div><strong>Recibido por:</strong> ${esc(rec.received_by_name)}</div>
            <div><strong>Fecha:</strong> ${fmtDate(rec.received_at)}</div>
            <div><strong>Observaciones:</strong> ${esc(rec.notes || "—")}</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>SKU / Artículo</th>
                <th class="num">Recibido</th>
                <th class="num">Costo Fact.</th>
                <th class="num">Subtotal</th>
                <th class="num">IEPS</th>
                <th class="num">IVA</th>
                <th class="num">Total</th>
                <th class="num">Nuevo Costo Prom.</th>
              </tr>
            </thead>
            <tbody>
              ${rec.items
                .map(
                  (it) => `
                <tr>
                  <td><span class="mono">${esc(it.sku_primary)}</span> — ${esc(it.description)}</td>
                  <td class="num">${num(it.qty_received)}</td>
                  <td class="num">${money(it.invoiced_unit_cost, 4)}</td>
                  <td class="num">${money(it.line_subtotal)}</td>
                  <td class="num">${money(it.line_ieps)}</td>
                  <td class="num">${money(it.line_iva)}</td>
                  <td class="num"><strong>${money(it.line_total)}</strong></td>
                  <td class="num"><strong>${money(it.avg_cost_after, 4)}</strong></td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
        <div class="breakdown-box" style="margin-top:10px;">
          <div class="breakdown-line"><span>Total piezas recibidas:</span><strong>${num(rec.total_pieces)}</strong></div>
          <div class="breakdown-line"><span>Subtotal:</span><span>${money(rec.subtotal)}</span></div>
          <div class="breakdown-line"><span>IEPS separado:</span><span>${money(rec.ieps_total)}</span></div>
          <div class="breakdown-line"><span>IVA separado:</span><span>${money(rec.iva_total)}</span></div>
          <div class="breakdown-line total"><span>Total Entrada:</span><span>${money(rec.grand_total)}</span></div>
        </div>
        <div class="grid-2" style="margin-top:18px; padding-top:10px; text-align:center;">
          <div>
            <div style="width:200px; border-bottom:1px solid var(--text); margin:20px auto 4px;"></div>
            <div class="muted" style="font-size:11.5px;">Firma Almacén / Recibe</div>
          </div>
          <div>
            <div style="width:200px; border-bottom:1px solid var(--text); margin:20px auto 4px;"></div>
            <div class="muted" style="font-size:11.5px;">Firma Proveedor / Chofer</div>
          </div>
        </div>
      </div>
    `;

    openModal(
      `Entrada ${esc(rec.entry_folio)} / Recepción ${esc(rec.reception_folio)}`,
      `
      ${renderTicket("Ticket 1: Copia Almacén / Sistema")}
      <div style="border-top:2px dashed var(--border); margin:12px 0; page-break-before:always;"></div>
      ${renderTicket("Ticket 2: Copia Proveedor / Chofer")}
      <div class="flex-gap" style="justify-content:flex-end; margin-top:12px;">
        <button class="btn btn-secondary" id="ent-single-excel">Guardar Excel (CSV)</button>
        <button class="btn btn-secondary" id="ent-single-ftp">Guardar Archivo FTP</button>
        <button class="btn btn-primary" onclick="window.print()">PDF / Imprimir 2 Tickets</button>
      </div>
      `,
      () => {
        const dl = (content, filename, mime) => {
          const blob = new Blob([content], { type: mime });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          a.click();
          URL.revokeObjectURL(url);
        };
        document.getElementById("ent-single-excel").onclick = () => {
          const header = [
            "Folio Entrada", "Folio Recepcion", "Pedido", "Proveedor", "Factura",
            "Fecha", "Recibido Por", "Observaciones", "SKU", "Descripcion", "Presentacion",
            "Piezas", "Costo Unit", "IVA %", "IEPS Tipo", "Subtotal", "IEPS", "IVA", "Total", "Nuevo Costo Prom"
          ];
          const q = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
          const rows = (rec.items || []).map((it) => [
            rec.entry_folio,
            rec.reception_folio,
            rec.order_number,
            q(rec.supplier_name),
            rec.invoice_number,
            rec.received_at || "",
            q(rec.received_by_name),
            q(rec.notes),
            it.sku_primary,
            q(it.description),
            q(it.presentation),
            it.qty_received,
            it.invoiced_unit_cost,
            (Number(it.iva_rate || 0) * 100).toFixed(0) + "%",
            it.ieps_type || "NONE",
            it.line_subtotal,
            it.line_ieps,
            it.line_iva,
            it.line_total,
            it.avg_cost_after,
          ]);
          const totalsRow = [
            "TOTALES", "", "", "", "", "", "", "", "", "", "",
            rec.total_pieces, "", "", "",
            rec.subtotal, rec.ieps_total, rec.iva_total, rec.grand_total, ""
          ];
          const csv = "\uFEFF" + [header.join(","), ...rows.map((r) => r.join(",")), totalsRow.join(",")].join("\r\n");
          dl(csv, `${rec.entry_folio}.csv`, "text/csv;charset=utf-8;");
          showToast(`Excel ${rec.entry_folio}.csv descargado`, "success");
        };
        document.getElementById("ent-single-ftp").onclick = () => {
          const hdrLine = ["HDR", rec.entry_folio, rec.reception_folio, rec.order_number, rec.supplier_name, rec.invoice_number, rec.received_at, rec.received_by_name, rec.notes || ""].join("|");
          const itemLines = (rec.items || []).map((it) =>
            ["ITM", it.sku_primary, it.description, it.presentation || "", it.qty_received, it.invoiced_unit_cost, it.iva_rate, it.ieps_type, it.line_subtotal, it.line_ieps, it.line_iva, it.line_total, it.avg_cost_after].join("|")
          );
          const totLine = ["TOT", rec.total_pieces, rec.subtotal, rec.ieps_total, rec.iva_total, rec.grand_total].join("|");
          dl([hdrLine, ...itemLines, totLine].join("\n"), `${rec.entry_folio}_ftp.txt`, "text/plain;charset=utf-8;");
          showToast(`Archivo FTP ${rec.entry_folio}_ftp.txt descargado`, "success");
        };
      }
    );
  }

  function draw() {
    container.innerHTML = `
      <div class="tabs">
        <button class="tab-btn ${activeTab === "pedidos" ? "active" : ""}" data-tab="pedidos">1. Pedidos por Proveedor</button>
        ${canReceive ? `<button class="tab-btn ${activeTab === "recepciones" ? "active" : ""}" data-tab="recepciones">2. Recepción de Mercancía (Ligada a Pedido)</button>` : ""}
        <button class="tab-btn ${activeTab === "entradas" ? "active" : ""}" data-tab="entradas">3. Consulta de Entradas</button>
      </div>
      <div id="purch-body"></div>
    `;

    container.querySelectorAll(".tab-btn").forEach((b) => {
      b.onclick = () => {
        activeTab = b.dataset.tab;
        draw();
      };
    });

    const body = document.getElementById("purch-body");
    if (activeTab === "pedidos") {
      body.innerHTML = `
        <div class="card">
          ${docHeaderHtml("REPORTE DE PEDIDOS PENDIENTES", "", true)}
          <div class="card-header">
            <h3 class="card-title">Pedidos a Proveedores</h3>
            <div class="flex-gap no-print">
              <select class="input" id="po-f-status" style="width:190px;">
                <option value="">Todos los estatus</option>
                <option value="OPEN">Abierto</option>
                <option value="PARTIAL">Parcialmente recibido</option>
                <option value="RECEIVED">Recibido completo</option>
                <option value="CANCELLED">Cancelado</option>
              </select>
              <input class="input" id="po-f-num" placeholder="Núm. Pedido..." style="width:160px;" />
              <button class="btn btn-secondary btn-sm" id="po-f-btn">Filtrar</button>
              <div class="flex-gap">
              <button class="btn btn-secondary btn-sm" id="po-pend-xls">Pendientes XLS</button>
              <button class="btn btn-secondary btn-sm" id="po-pend-json">Pendientes JSON</button>
              <button class="btn btn-secondary btn-sm" id="po-pend-ftp">Pendientes FTP</button>
              <button class="btn btn-secondary btn-sm" onclick="window.print()">PDF / Imprimir</button>
              ${canCreatePO ? `<button class="btn btn-primary" id="new-po-btn">+ Nuevo Pedido</button>` : ""}
            </div>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Número Pedido</th>
                  <th>Fecha</th>
                  <th>Proveedor</th>
                  <th>Estatus</th>
                  <th class="num">Subtotal Est.</th>
                  <th class="num">IEPS Est.</th>
                  <th class="num">IVA Est.</th>
                  <th class="num">Total Est.</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                ${orders
                  .map(
                    (o) => `
                  <tr>
                    <td class="mono"><strong>${esc(o.order_number)}</strong></td>
                    <td>${fmtDate(o.created_at)}</td>
                    <td>${esc(o.supplier_name)}</td>
                    <td>${poStatusBadge(o.status)}</td>
                    <td class="num">${money(o.estimated_subtotal)}</td>
                    <td class="num">${money(o.estimated_ieps)}</td>
                    <td class="num">${money(o.estimated_iva)}</td>
                    <td class="num"><strong>${money(o.estimated_total)}</strong></td>
                    <td>
                      <div class="flex-gap">
                        <button class="btn btn-secondary btn-sm po-view-btn" data-id="${o.id}">Ver</button>
                        ${
                          canReceive && (o.status === "OPEN" || o.status === "PARTIAL")
                            ? `<button class="btn btn-primary btn-sm po-rec-btn" data-id="${o.id}">Recibir</button>`
                            : ""
                        }
                        ${
                          canCancelPO && o.status === "OPEN"
                            ? `<button class="btn btn-danger btn-sm po-can-btn" data-id="${o.id}">Cancelar</button>`
                            : ""
                        }
                      </div>
                    </td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;

      const newPoBtn = document.getElementById("new-po-btn");
      if (newPoBtn) newPoBtn.onclick = showCreateOrderModal;

      const dlPend = (content, filename, mime) => {
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
      };
      const pendingOrders = orders.filter((o) => o.status === "OPEN" || o.status === "PARTIAL");

      document.getElementById("po-pend-xls").onclick = () => {
        const hdr = ["Pedido", "Proveedor", "Estatus", "Fecha", "Fecha Esperada", "Total Piezas", "Subtotal", "IEPS", "IVA", "Total Est."];
        const rows = pendingOrders.map((o) => [
          o.order_number,
          `"${(o.supplier_name || "").replaceAll('"', '""')}"`,
          o.status,
          o.created_at || "",
          o.expected_date || "",
          o.total_pieces_ordered,
          o.estimated_subtotal,
          o.estimated_ieps,
          o.estimated_iva,
          o.estimated_total,
        ]);
        dlPend("\uFEFF" + [hdr.join(","), ...rows.map((r) => r.join(","))].join("\r\n"), "pedidos_pendientes.csv", "text/csv;charset=utf-8;");
        showToast(`Exportados ${pendingOrders.length} pedido(s) pendientes a XLS (CSV)`, "success");
      };
      document.getElementById("po-pend-json").onclick = () => {
        dlPend(JSON.stringify(pendingOrders, null, 2), "pedidos_pendientes.json", "application/json;charset=utf-8;");
        showToast(`Exportados ${pendingOrders.length} pedido(s) pendientes a JSON`, "success");
      };
      document.getElementById("po-pend-ftp").onclick = () => {
        const lines = pendingOrders.map((o) =>
          [o.order_number, o.supplier_name, o.status, o.created_at, o.expected_date || "", o.total_pieces_ordered, o.estimated_subtotal, o.estimated_ieps, o.estimated_iva, o.estimated_total].join("|")
        );
        dlPend(lines.join("\n"), "pedidos_pendientes_ftp.txt", "text/plain;charset=utf-8;");
        showToast(`Exportados ${pendingOrders.length} pedido(s) pendientes a FTP`, "success");
      };

      document.getElementById("po-f-btn").onclick = async () => {
        const st = document.getElementById("po-f-status").value;
        const numQ = document.getElementById("po-f-num").value.trim();
        const params = new URLSearchParams();
        if (st) params.set("status_filter", st);
        if (numQ) params.set("order_number", numQ);
        orders = await api(`/api/purchase-orders?${params.toString()}`);
        draw();
      };

      body.querySelectorAll(".po-view-btn").forEach((b) => {
        b.onclick = () => {
          const po = orders.find((x) => x.id === Number(b.dataset.id));
          if (po) showOrderDetailModal(po);
        };
      });
      body.querySelectorAll(".po-rec-btn").forEach((b) => {
        b.onclick = () => {
          selectedPoForReception = Number(b.dataset.id);
          activeTab = "recepciones";
          draw();
        };
      });
      body.querySelectorAll(".po-can-btn").forEach((b) => {
        b.onclick = async () => {
          try {
            await api(`/api/purchase-orders/${b.dataset.id}/cancel`, { method: "POST" });
            showToast("Pedido cancelado", "success");
            await loadAll();
          } catch (err) {
            showToast(err.message, "error");
          }
        };
      });
    } else if (activeTab === "recepciones") {
      const receivableOrders = orders.filter((o) => o.status === "OPEN" || o.status === "PARTIAL");
      if (!selectedPoForReception && receivableOrders.length) {
        selectedPoForReception = receivableOrders[0].id;
      }
      const po = receivableOrders.find((o) => o.id === selectedPoForReception) || null;

      body.innerHTML = `
        <div class="alert alert-warn">
          <strong>Regla Obligatoria de Compras:</strong> Toda recepción de mercancía debe estar ligada a un <strong>Número de Pedido previo</strong> en estatus Abierto o Parcial. No se permiten recepciones huérfanas.
        </div>
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Captura y Cuadre de Recepción contra Pedido</h3>
          </div>
          ${
            !receivableOrders.length
              ? `<div class="muted">No hay pedidos abiertos o parciales pendientes de recepción. Crea primero un Pedido a Proveedor.</div>`
              : `
            <div class="form-row">
              <div class="field">
                <label>Pedido Previo Obligatorio *</label>
                <select class="input" id="rec-po-sel">
                  ${receivableOrders
                    .map(
                      (o) =>
                        `<option value="${o.id}" ${o.id === po?.id ? "selected" : ""}>${esc(o.order_number)} — ${esc(o.supplier_name)} (${o.status})</option>`
                    )
                    .join("")}
                </select>
              </div>
              <div class="field">
                <label>Número de Factura *</label>
                <input class="input" id="rec-invoice" placeholder="Ej. FAC-2026-9910" />
              </div>
              <div class="field">
                <label>Confirmar Número de Factura *</label>
                <input class="input" id="rec-invoice-confirm" placeholder="Repite el número de factura" onpaste="return false" />
              </div>
              <div class="field">
                <label>Observaciones</label>
                <input class="input" id="rec-notes" placeholder="Ej. Mercancía verificada en andén" />
              </div>
            </div>

            <div class="table-wrap" style="margin-top:12px;">
              <table>
                <thead>
                  <tr>
                    <th>Artículo</th>
                    <th class="num">Solicitado</th>
                    <th class="num">Ya Recibido</th>
                    <th class="num">Pendiente</th>
                    <th class="num">Cant. a Recibir</th>
                    <th class="num">Costo Unit. Facturado ($)</th>
                    <th class="num">Impuestos</th>
                    <th class="num">Total Línea</th>
                  </tr>
                </thead>
                <tbody id="rec-lines-tbody">
                  ${po.items
                    .filter((it) => it.qty_pending > 0)
                    .map(
                      (it) => `
                    <tr data-poi-id="${it.id}" data-iva="${it.iva_rate}" data-ieps-type="${it.ieps_type}" data-ieps-val="${it.ieps_value}">
                      <td>
                        <strong>${esc(it.description)}</strong>
                        <div class="muted" style="font-size:11.5px;"><span class="mono">${esc(it.sku_primary)}</span> · ${esc(it.presentation)}</div>
                      </td>
                      <td class="num">${num(it.qty_ordered)}</td>
                      <td class="num">${num(it.qty_received)}</td>
                      <td class="num"><strong>${num(it.qty_pending)}</strong></td>
                      <td class="num">
                        <input class="input rec-qty" type="number" min="0" max="${it.qty_pending}" step="0.001" value="${it.qty_pending}" style="width:95px; text-align:right;" />
                      </td>
                      <td class="num">
                        <input class="input rec-cost" type="number" min="0" step="0.0001" value="${it.agreed_unit_cost}" readonly style="width:110px; text-align:right; background:#f8fafc;" />
                      </td>
                      <td class="num" style="font-size:11.5px;">
                        IVA ${(it.iva_rate * 100).toFixed(0)}%<br/>
                        ${iepsLabel(it.ieps_type, it.ieps_value)}
                      </td>
                      <td class="num rec-line-tot"><strong>$0.00</strong></td>
                    </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>

            <div class="grid-2" style="margin-top:14px;">
              <div class="alert alert-info" style="margin:0;">
                Al confirmar: se recalcula el <strong>Costo Promedio Ponderado</strong> de cada artículo, se incrementan las existencias, se actualiza el estatus del Pedido <strong>${esc(po.order_number)}</strong> y se registra automáticamente la entrada en el <strong>Kárdex</strong>.
              </div>
              <div class="breakdown-box" id="rec-live-summary"></div>
            </div>

            <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
              <button class="btn btn-secondary" id="prelim-reception-btn" style="padding:10px 18px;">Imprimir Preliminar</button>
              <button class="btn btn-success" id="confirm-reception-btn" style="padding:10px 18px;">Confirmar Entrada Directa</button>
            </div>
          `
          }
        </div>
      `;

      const poSel = document.getElementById("rec-po-sel");
      if (poSel) {
        poSel.onchange = () => {
          selectedPoForReception = Number(poSel.value);
          draw();
        };

        const recalcSummary = () => {
          let pieces = 0, sub = 0, ieps = 0, iva = 0, tot = 0;
          document.querySelectorAll("#rec-lines-tbody tr").forEach((tr) => {
            const q = Number(tr.querySelector(".rec-qty").value || 0);
            const c = Number(tr.querySelector(".rec-cost").value || 0);
            const bd = previewPurchaseTax(
              q,
              c,
              Number(tr.dataset.iva),
              tr.dataset.iepsType,
              Number(tr.dataset.iepsVal)
            );
            tr.querySelector(".rec-line-tot").innerHTML = `<strong>${money(bd.total)}</strong>`;
            pieces += q;
            sub += bd.subtotal;
            ieps += bd.ieps;
            iva += bd.iva;
            tot += bd.total;
          });
          document.getElementById("rec-live-summary").innerHTML = `
            <div style="font-weight:700; margin-bottom:6px;">Resumen / Cierre de Recepción (Tiempo Real)</div>
            <div class="breakdown-line"><span>Piezas a recibir:</span><strong>${num(pieces)}</strong></div>
            <div class="breakdown-line"><span>Subtotal:</span><span>${money(sub)}</span></div>
            <div class="breakdown-line"><span>IEPS:</span><span>${money(ieps)}</span></div>
            <div class="breakdown-line"><span>IVA:</span><span>${money(iva)}</span></div>
            <div class="breakdown-line total"><span>TOTAL FACTURA CUADRE:</span><span>${money(tot)}</span></div>
          `;
        };

        document.querySelectorAll(".rec-qty, .rec-cost").forEach((inp) => {
          inp.oninput = recalcSummary;
        });
        recalcSummary();

        const collectReceptionForm = () => {
          const invoice_number = document.getElementById("rec-invoice").value.trim();
          const invoice_number_confirm = document.getElementById("rec-invoice-confirm").value.trim();
          const notes = document.getElementById("rec-notes").value.trim();
          if (!invoice_number || !invoice_number_confirm) {
            showToast("Captura el Número de Factura dos veces", "error");
            return null;
          }
          if (invoice_number.toUpperCase() !== invoice_number_confirm.toUpperCase()) {
            showToast("Los números de factura no coinciden", "error");
            return null;
          }
          const items = [];
          const previewItems = [];
          let total_pieces = 0, subtotal = 0, ieps_total = 0, iva_total = 0, grand_total = 0;

          document.querySelectorAll("#rec-lines-tbody tr").forEach((tr) => {
            const poiId = Number(tr.dataset.poiId);
            const qty_received = Number(tr.querySelector(".rec-qty").value || 0);
            const invoiced_unit_cost = Number(tr.querySelector(".rec-cost").value || 0);
            if (qty_received > 0) {
              const poItem = po.items.find((x) => x.id === poiId);
              const bd = previewPurchaseTax(
                qty_received,
                invoiced_unit_cost,
                Number(tr.dataset.iva),
                tr.dataset.iepsType,
                Number(tr.dataset.iepsVal)
              );
              items.push({ purchase_order_item_id: poiId, qty_received, invoiced_unit_cost });
              previewItems.push({
                sku_primary: poItem?.sku_primary || "",
                description: poItem?.description || "",
                qty_received,
                invoiced_unit_cost,
                line_subtotal: bd.subtotal,
                line_ieps: bd.ieps,
                line_iva: bd.iva,
                line_total: bd.total,
              });
              total_pieces += qty_received;
              subtotal += bd.subtotal;
              ieps_total += bd.ieps;
              iva_total += bd.iva;
              grand_total += bd.total;
            }
          });
          if (!items.length) {
            showToast("Captura al menos una cantidad mayor a cero por recibir", "error");
            return null;
          }
          return {
            invoice_number,
            invoice_number_confirm,
            notes,
            items,
            preview: {
              order_number: po.order_number,
              supplier_name: po.supplier_name,
              invoice_number,
              notes,
              received_by_name: ctx.user?.full_name || ctx.user?.username || "",
              received_at: new Date().toISOString(),
              total_pieces,
              subtotal,
              ieps_total,
              iva_total,
              grand_total,
              items: previewItems,
            },
          };
        };

        const confirmReceptionToServer = async (form) => {
          const rec = await api("/api/receptions", {
            method: "POST",
            body: {
              purchase_order_id: po.id,
              invoice_number: form.invoice_number,
              invoice_number_confirm: form.invoice_number_confirm,
              is_preliminary: false,
              notes: form.notes,
              items: form.items,
            },
          });
          showToast(`Recepción ${rec.reception_folio} / Entrada ${rec.entry_folio} confirmada`, "success");
          selectedPoForReception = null;
          activeTab = "entradas";
          await loadAll();
          showEntryDetailModal(rec);
        };

        document.getElementById("prelim-reception-btn").onclick = () => {
          const form = collectReceptionForm();
          if (!form) return;
          const rec = form.preview;
          openModal(
            `Preliminar de Recepción — ${esc(rec.order_number)}`,
            `
            ${docHeaderHtml("PRELIMINAR DE RECEPCIÓN", rec.order_number)}
            <div class="alert alert-info no-print">Documento preliminar para revisión y firma del proveedor. <strong>Solo vista previa: aún no se guarda ni afecta inventario.</strong></div>
            <div class="grid-2" style="margin-bottom:12px;">
              <div>
                <div><strong>Pedido origen:</strong> <span class="mono">${esc(rec.order_number)}</span></div>
                <div><strong>Proveedor:</strong> ${esc(rec.supplier_name)}</div>
                <div><strong>Factura:</strong> <span class="mono">${esc(rec.invoice_number)}</span></div>
              </div>
              <div>
                <div><strong>Capturado por:</strong> ${esc(rec.received_by_name)}</div>
                <div><strong>Fecha:</strong> ${fmtDate(rec.received_at)}</div>
                <div><strong>Observaciones:</strong> ${esc(rec.notes || "—")}</div>
              </div>
            </div>
            <div class="table-wrap" style="margin-bottom:12px;">
              <table>
                <thead>
                  <tr>
                    <th>SKU / Descripción</th>
                    <th class="num">Piezas</th>
                    <th class="num">Costo Unit.</th>
                    <th class="num">Subtotal</th>
                    <th class="num">IEPS</th>
                    <th class="num">IVA</th>
                    <th class="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  ${rec.items
                    .map(
                      (it) => `
                    <tr>
                      <td>
                        <span class="mono">${esc(it.sku_primary)}</span> · <strong>${esc(it.description)}</strong>
                      </td>
                      <td class="num">${num(it.qty_received)}</td>
                      <td class="num">${money(it.invoiced_unit_cost, 4)}</td>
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
            <div class="breakdown-box" style="margin-bottom:14px;">
              <div class="breakdown-line"><span>Total Piezas:</span><strong>${num(rec.total_pieces)}</strong></div>
              <div class="breakdown-line"><span>Subtotal:</span><span>${money(rec.subtotal)}</span></div>
              <div class="breakdown-line"><span>IEPS:</span><span>${money(rec.ieps_total)}</span></div>
              <div class="breakdown-line"><span>IVA:</span><span>${money(rec.iva_total)}</span></div>
              <div class="breakdown-line total"><span>TOTAL:</span><span>${money(rec.grand_total)}</span></div>
            </div>
            <div style="border-top:1px dashed var(--border); padding-top:18px; margin-top:18px; text-align:center;">
              <div style="width:260px; border-bottom:1px solid var(--text); margin:24px auto 6px;"></div>
              <div class="muted" style="font-size:12px;">Firma de Conformidad del Proveedor / Chofer</div>
            </div>
            <div class="flex-gap" style="justify-content:flex-end; margin-top:16px;">
              <button class="btn btn-secondary" onclick="window.print()">Imprimir Preliminar</button>
              <button class="btn btn-success" id="confirm-prelim-now">Confirmar Entrada al Sistema</button>
            </div>
            `,
            (close) => {
              document.getElementById("confirm-prelim-now").onclick = async () => {
                try {
                  await confirmReceptionToServer(form);
                  close();
                } catch (err) {
                  showToast(err.message, "error");
                }
              };
            }
          );
        };

        document.getElementById("confirm-reception-btn").onclick = async () => {
          const form = collectReceptionForm();
          if (!form) return;
          try {
            await confirmReceptionToServer(form);
          } catch (err) {
            showToast(err.message, "error");
          }
        };
      }
    } else {
      body.innerHTML = `
        <div class="card">
          ${docHeaderHtml("CONSULTA Y AUDITORÍA DE ENTRADAS", "", true)}
          <div class="card-header">
            <h3 class="card-title">Consulta y Auditoría de Entradas</h3>
            <div class="flex-gap no-print">
              <input class="input" id="ent-f-po" placeholder="Núm. Pedido..." style="width:140px;" />
              <input class="input" id="ent-f-fac" placeholder="Núm. Factura..." style="width:140px;" />
              <input class="input" id="ent-f-prod" placeholder="Artículo o SKU..." style="width:160px;" />
              <button class="btn btn-secondary btn-sm" id="ent-f-btn">Filtrar</button>
              <button class="btn btn-secondary btn-sm" id="ent-pdf-btn">PDF / Imprimir</button>
              <button class="btn btn-secondary btn-sm" id="ent-excel-btn">Excel (CSV)</button>
              <button class="btn btn-secondary btn-sm" id="ent-ftp-btn">Archivo FTP</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Folio Entrada / Rec.</th>
                  <th>Fecha</th>
                  <th>Pedido</th>
                  <th>Proveedor</th>
                  <th>Factura</th>
                  <th class="num">Piezas</th>
                  <th class="num">Subtotal</th>
                  <th class="num">IEPS</th>
                  <th class="num">IVA</th>
                  <th class="num">Total</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                ${entries
                  .map(
                    (r) => `
                  <tr>
                    <td class="mono"><strong>${esc(r.entry_folio)}</strong><div class="muted" style="font-size:11px;">${esc(r.reception_folio)}</div></td>
                    <td>${fmtDate(r.received_at)}</td>
                    <td class="mono">${esc(r.order_number)}</td>
                    <td>${esc(r.supplier_name)}</td>
                    <td class="mono">${esc(r.invoice_number)}</td>
                    <td class="num">${num(r.total_pieces)}</td>
                    <td class="num">${money(r.subtotal)}</td>
                    <td class="num">${money(r.ieps_total)}</td>
                    <td class="num">${money(r.iva_total)}</td>
                    <td class="num"><strong>${money(r.grand_total)}</strong></td>
                    <td><button class="btn btn-secondary btn-sm ent-view-btn" data-id="${r.id}">Ver partidas</button></td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;

      document.getElementById("ent-f-btn").onclick = async () => {
        const params = new URLSearchParams();
        const poQ = document.getElementById("ent-f-po").value.trim();
        const facQ = document.getElementById("ent-f-fac").value.trim();
        const prodQ = document.getElementById("ent-f-prod").value.trim();
        if (poQ) params.set("order_number", poQ);
        if (facQ) params.set("invoice_number", facQ);
        if (prodQ) params.set("product_query", prodQ);
        entries = await api(`/api/entries?${params.toString()}`);
        draw();
      };
      body.querySelectorAll(".ent-view-btn").forEach((b) => {
        b.onclick = () => {
          const rec = entries.find((x) => x.id === Number(b.dataset.id));
          if (rec) showEntryDetailModal(rec);
        };
      });

      const downloadBlob = (content, filename, mime) => {
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
      };

      document.getElementById("ent-pdf-btn").onclick = () => window.print();

      document.getElementById("ent-excel-btn").onclick = () => {
        const header = ["Folio Entrada", "Folio Recepcion", "Pedido", "Proveedor", "Factura", "Fecha", "Recibido Por", "Piezas", "Subtotal", "IEPS", "IVA", "Total"];
        const rows = entries.map((r) => [
          r.entry_folio,
          r.reception_folio,
          r.order_number,
          `"${(r.supplier_name || "").replaceAll('"', '""')}"`,
          r.invoice_number,
          r.received_at || "",
          `"${(r.received_by_name || "").replaceAll('"', '""')}"`,
          r.total_pieces,
          r.subtotal,
          r.ieps_total,
          r.iva_total,
          r.grand_total,
        ]);
        const csv = "\uFEFF" + [header.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
        downloadBlob(csv, "entradas_mercancia.csv", "text/csv;charset=utf-8;");
        showToast("Archivo Excel (CSV) descargado", "success");
      };

      document.getElementById("ent-ftp-btn").onclick = () => {
        const lines = entries.map((r) =>
          [r.entry_folio, r.reception_folio, r.order_number, r.supplier_name, r.invoice_number, r.received_at, r.total_pieces, r.subtotal, r.ieps_total, r.iva_total, r.grand_total].join("|")
        );
        downloadBlob(lines.join("\n"), "entradas_ftp.txt", "text/plain;charset=utf-8;");
        showToast("Archivo plano para FTP (entradas_ftp.txt) descargado", "success");
      };
    }
  }

  await loadAll();
}

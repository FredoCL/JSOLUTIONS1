import { api, showToast } from "./api.js";
import { docHeaderHtml, esc, fmtDate, iepsLabel, money, num, previewSaleFromPvp } from "./format.js";
import { openModal } from "./modal.js";

export async function renderPOS(container, ctx) {
  const canSell = ctx.hasPerm("pos.sell");
  const isCashier = ctx.user?.role_code === "CASHIER";
  let activeTab = canSell ? "caja" : "historial";
  let cart = [];
  let searchResults = [];
  let salesList = [];
  let currentShift = null;

  async function loadInitial() {
    const [prods, sales, shift] = await Promise.all([
      api("/api/kardex/search-products?q="),
      ctx.hasPerm("pos.sales.read") ? api("/api/sales") : Promise.resolve([]),
      canSell ? api("/api/shifts/current").catch(() => null) : Promise.resolve(null),
    ]);
    searchResults = prods;
    salesList = sales;
    currentShift = shift;
    draw();
  }

  function addToCart(prod, codeUsed = null) {
    if (!canSell) {
      showToast("Tu rol actual no tiene permiso para cobrar ventas POS", "error");
      return;
    }
    const existing = cart.find((c) => c.product.id === prod.id);
    if (existing) {
      existing.qty += 1;
    } else {
      cart.push({
        product: prod,
        code_used: codeUsed || prod.matched_code || prod.sku_primary,
        qty: 1,
      });
    }
    drawCartOnly();
  }

  function computeCartTotals() {
    let costTotal = 0;
    let subtotal = 0;
    let ieps = 0;
    let iva = 0;
    let total = 0;
    const lines = cart.map((item) => {
      const p = item.product;
      const bd = previewSaleFromPvp(item.qty, p.sale_price, p.iva_rate, p.ieps_type, p.ieps_value);
      const lineCost = Math.round(item.qty * p.avg_cost * 100) / 100;
      const margin = Math.round((bd.subtotal - lineCost) * 100) / 100;
      costTotal += lineCost;
      subtotal += bd.subtotal;
      ieps += bd.ieps;
      iva += bd.iva;
      total += bd.total;
      return { ...item, ...bd, lineCost, margin };
    });
    const round2 = (x) => Math.round(x * 100) / 100;
    return {
      lines,
      costTotal: round2(costTotal),
      subtotal: round2(subtotal),
      ieps: round2(ieps),
      iva: round2(iva),
      total: round2(total),
      grossProfit: round2(subtotal - costTotal),
    };
  }

  function showSaleTicketModal(sale) {
    const rowsHtml = sale.items
      .map(
        (it) => `
      <tr>
        <td>
          <strong>${esc(it.description)}</strong>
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
      .join("");

    openModal(
      `Ticket / Cuenta ${esc(sale.sale_folio)}`,
      `
      ${docHeaderHtml("TICKET DE VENTA", sale.sale_folio)}
      <div class="flex-gap" style="justify-content:space-between; margin-bottom:10px;">
        <div>
          <div><strong>Folio:</strong> <span class="mono">${esc(sale.sale_folio)}</span></div>
          <div><strong>Fecha:</strong> ${fmtDate(sale.created_at)}</div>
          <div><strong>Cliente:</strong> ${esc(sale.customer_name)}</div>
        </div>
        <div style="text-align:right;">
          <div><strong>Cajero:</strong> ${esc(sale.cashier_name)}</div>
          <div><strong>Método:</strong> ${esc(sale.payment_method)}</div>
          <div><strong>Estatus:</strong> <span class="badge badge-blue">${esc(sale.status)}</span></div>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Artículo</th>
              <th class="num">Cant.</th>
              <th class="num">PVP</th>
              <th class="num">Costo Cargado</th>
              <th class="num">Subtotal</th>
              <th class="num">IEPS</th>
              <th class="num">IVA</th>
              <th class="num">Total</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>

      <div class="grid-2" style="margin-top:14px;">
        <div class="breakdown-box">
          <div style="font-weight:700; margin-bottom:6px;">Desglose de Costo en Cuenta</div>
          <div class="breakdown-line"><span>Costo promedio cargado:</span><strong>${money(sale.total_cost)}</strong></div>
          <div class="breakdown-line"><span>Margen bruto (Subtotal - Costo):</span><strong style="color:var(--success)">${money(sale.gross_profit)}</strong></div>
          <div class="breakdown-line"><span>Recibido / Cambio:</span><span>${money(sale.amount_tendered)} / ${money(sale.change_due)}</span></div>
        </div>
        <div class="breakdown-box">
          <div style="font-weight:700; margin-bottom:6px;">Desglose Fiscal del Ticket</div>
          <div class="breakdown-line"><span>Subtotal (Base):</span><span>${money(sale.subtotal)}</span></div>
          <div class="breakdown-line"><span>IEPS separado:</span><span>${money(sale.ieps_total)}</span></div>
          <div class="breakdown-line"><span>IVA separado:</span><span>${money(sale.iva_total)}</span></div>
          <div class="breakdown-line total"><span>TOTAL CUENTA:</span><span>${money(sale.grand_total)}</span></div>
        </div>
      </div>
      <div class="flex-gap no-print" style="justify-content:flex-end; margin-top:12px;">
        <button class="btn btn-primary" onclick="window.print()">PDF / Imprimir Ticket</button>
      </div>
      `
    );
  }

  function showReturnModal(sale) {
    const returnableItems = sale.items.filter((it) => it.qty_returnable > 0);
    if (returnableItems.length === 0) {
      showToast("Todos los artículos de esta venta ya fueron devueltos", "error");
      return;
    }

    openModal(
      `Devolución de Cliente — ${esc(sale.sale_folio)}`,
      `
      <div class="alert alert-info">
        La devolución reingresa las piezas al inventario en transacción ACID y registra movimiento <strong>CUSTOMER_RETURN_IN</strong> en el Kárdex.
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Artículo</th>
              <th class="num">Vendido</th>
              <th class="num">Ya devuelto</th>
              <th class="num">Disponible</th>
              <th class="num">Cantidad a devolver</th>
            </tr>
          </thead>
          <tbody>
            ${returnableItems
              .map(
                (it) => `
              <tr>
                <td>${esc(it.description)} <span class="code-chip">${esc(it.code_used)}</span></td>
                <td class="num">${num(it.qty)}</td>
                <td class="num">${num(it.qty_returned)}</td>
                <td class="num"><strong>${num(it.qty_returnable)}</strong></td>
                <td class="num">
                  <input class="input ret-qty-input" data-item-id="${it.id}" type="number" min="0" max="${it.qty_returnable}" step="0.001" value="0" style="width:105px; text-align:right;" />
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
      <div class="field" style="margin-top:12px;">
        <label>Motivo de la devolución *</label>
        <input class="input" id="ret-reason" placeholder="Ej. Producto dañado / Cambio de presentación" />
      </div>
      <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
        <button class="btn btn-primary" id="confirm-return-btn">Confirmar Devolución</button>
      </div>
      `,
      (close) => {
        document.getElementById("confirm-return-btn").onclick = async () => {
          const reason = document.getElementById("ret-reason").value.trim();
          const items = [];
          document.querySelectorAll(".ret-qty-input").forEach((inp) => {
            const q = Number(inp.value || 0);
            if (q > 0) items.push({ sale_item_id: Number(inp.dataset.itemId), qty_return: q });
          });
          if (!items.length) {
            showToast("Ingresa al menos una cantidad a devolver", "error");
            return;
          }
          if (reason.length < 2) {
            showToast("Ingresa el motivo de la devolución", "error");
            return;
          }
          try {
            const updated = await api(`/api/sales/${sale.id}/return`, {
              method: "POST",
              body: { reason, items },
            });
            close();
            showToast(
              `Devolución registrada (${updated.last_return.return_folio}) por ${money(updated.last_return.refund_total)}`,
              "success"
            );
            await loadInitial();
          } catch (err) {
            showToast(err.message, "error");
          }
        };
      }
    );
  }

  function drawCartOnly() {
    const cartEl = document.getElementById("pos-cart-panel");
    if (!cartEl) return;
    const summary = computeCartTotals();

    cartEl.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Cuenta Actual (POS)</h3>
          <button class="btn btn-secondary btn-sm" id="pos-clear-btn" ${cart.length ? "" : "disabled"}>Vaciar</button>
        </div>

        ${
          cart.length === 0
            ? `<div class="muted" style="padding:24px 0; text-align:center;">Escanea un código de barras, código interno o selecciona un artículo para iniciar la cuenta.</div>`
            : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Artículo</th>
                  <th class="num">Cant.</th>
                  <th class="num">PVP</th>
                  <th class="num">Subtotal / IEPS / IVA</th>
                  <th class="num">Total</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                ${summary.lines
                  .map(
                    (ln, idx) => `
                  <tr>
                    <td>
                      <strong>${esc(ln.product.description)}</strong>
                      <div class="muted" style="font-size:11.5px;">
                        Cód: ${esc(ln.code_used)} · Costo prom: ${money(ln.lineCost)}
                      </div>
                    </td>
                    <td class="num">
                      <input class="input cart-qty" data-idx="${idx}" type="number" min="0.001" step="1" value="${ln.qty}" style="width:74px; text-align:right; padding:4px 6px;" />
                    </td>
                    <td class="num">${money(ln.product.sale_price)}</td>
                    <td class="num" style="font-size:11.5px;">
                      Base ${money(ln.subtotal)}<br/>
                      IEPS ${money(ln.ieps)} · IVA ${money(ln.iva)}
                    </td>
                    <td class="num"><strong>${money(ln.total)}</strong></td>
                    <td><button class="btn btn-secondary btn-sm cart-del" data-idx="${idx}">✕</button></td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>

          <div class="breakdown-box" style="margin-top:12px;">
            <div class="breakdown-line"><span>Costo mercancía cargado en cuenta:</span><span>${money(summary.costTotal)}</span></div>
            <div class="breakdown-line"><span>Margen bruto estimado:</span><span style="color:var(--success)">${money(summary.grossProfit)}</span></div>
            <div class="breakdown-line"><span>Subtotal (Base sin impuestos):</span><span>${money(summary.subtotal)}</span></div>
            <div class="breakdown-line"><span>IEPS desglosado:</span><span>${money(summary.ieps)}</span></div>
            <div class="breakdown-line"><span>IVA desglosado:</span><span>${money(summary.iva)}</span></div>
            <div class="breakdown-line total"><span>TOTAL A COBRAR:</span><span>${money(summary.total)}</span></div>
          </div>

          <div class="form-row" style="margin-top:12px;">
            <div class="field">
              <label>Método de Pago</label>
              <select class="input" id="pos-pay-method">
                <option value="CASH">Efectivo</option>
                <option value="CARD">Tarjeta</option>
                <option value="TRANSFER">Transferencia</option>
                <option value="RECHARGE">Recarga Telefónica</option>
                <option value="VOUCHER">Vales</option>
                <option value="MIXED">Mixto</option>
              </select>
            </div>
            <div class="field">
              <label>Monto Recibido ($)</label>
              <input class="input" id="pos-tendered" type="number" step="0.01" value="${summary.total.toFixed(2)}" />
            </div>
          </div>
          <div id="pos-transfer-box" style="display:none; border:1px solid var(--border); border-radius:8px; padding:10px; margin-bottom:10px; background:var(--surface-alt);">
            <div style="font-weight:700; margin-bottom:8px; font-size:12.5px;">Datos del Comprobante de Transferencia (SPEI)</div>
            <div class="form-row">
              <div class="field">
                <label>Fecha de operación *</label>
                <input class="input" id="tr-date" type="date" value="${new Date().toISOString().slice(0, 10)}" />
              </div>
              <div class="field">
                <label>Clave de rastreo / Referencia *</label>
                <input class="input" id="tr-clave" maxlength="30" placeholder="Hasta 30 caracteres alfanuméricos" />
              </div>
            </div>
            <div class="form-row">
              <div class="field">
                <label>Institución emisora *</label>
                <input class="input" id="tr-bank-out" placeholder="Banco que envía" />
              </div>
              <div class="field">
                <label>Institución receptora *</label>
                <input class="input" id="tr-bank-in" placeholder="Banco destino" />
              </div>
            </div>
            <div class="form-row">
              <div class="field">
                <label>Cuenta beneficiaria *</label>
                <input class="input" id="tr-account" maxlength="18" placeholder="CLABE (18), Tarjeta (16) o Celular" />
              </div>
              <div class="field">
                <label>Monto del pago ($) *</label>
                <input class="input" id="tr-amount" type="number" step="0.01" value="${summary.total.toFixed(2)}" />
              </div>
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label>Cliente</label>
              <input class="input" id="pos-customer" value="Público General" ${isCashier ? 'readonly style="background:#f8fafc; font-weight:600;"' : ""} />
            </div>
            <div class="field">
              <label>Cambio Calculado</label>
              <input class="input" id="pos-change-display" readonly value="$0.00" style="font-weight:700; background:#f8fafc;" />
            </div>
          </div>
          <button class="btn btn-success" id="pos-checkout-btn" style="width:100%; padding:11px; font-size:15px;">
            Cobrar Cuenta (${money(summary.total)})
          </button>
        `
        }
      </div>
    `;

    const clearBtn = document.getElementById("pos-clear-btn");
    if (clearBtn) {
      clearBtn.onclick = () => {
        cart = [];
        drawCartOnly();
      };
    }

    cartEl.querySelectorAll(".cart-qty").forEach((inp) => {
      inp.onchange = () => {
        const idx = Number(inp.dataset.idx);
        const val = Number(inp.value || 0);
        if (val <= 0) {
          cart.splice(idx, 1);
        } else {
          cart[idx].qty = val;
        }
        drawCartOnly();
      };
    });

    cartEl.querySelectorAll(".cart-del").forEach((btn) => {
      btn.onclick = () => {
        cart.splice(Number(btn.dataset.idx), 1);
        drawCartOnly();
      };
    });

    const tenderedInp = document.getElementById("pos-tendered");
    const changeDisplay = document.getElementById("pos-change-display");
    if (tenderedInp && changeDisplay) {
      const updateChange = () => {
        const ch = Math.max(0, Number(tenderedInp.value || 0) - summary.total);
        changeDisplay.value = money(ch);
      };
      tenderedInp.oninput = updateChange;
      updateChange();
    }

    const payMethodSel = document.getElementById("pos-pay-method");
    const transferBox = document.getElementById("pos-transfer-box");
    if (payMethodSel && transferBox) {
      payMethodSel.onchange = () => {
        transferBox.style.display = payMethodSel.value === "TRANSFER" ? "block" : "none";
      };
    }

    const checkoutBtn = document.getElementById("pos-checkout-btn");
    if (checkoutBtn) {
      checkoutBtn.onclick = async () => {
        const payment_method = document.getElementById("pos-pay-method").value;
        const amount_tendered = Number(document.getElementById("pos-tendered").value || 0);
        const customer_name = document.getElementById("pos-customer").value.trim() || "Público General";
        let notes = "";
        if (payment_method === "TRANSFER") {
          const trDate = document.getElementById("tr-date").value;
          const trClave = document.getElementById("tr-clave").value.trim();
          const trBankOut = document.getElementById("tr-bank-out").value.trim();
          const trBankIn = document.getElementById("tr-bank-in").value.trim();
          const trAccount = document.getElementById("tr-account").value.trim();
          const trAmount = Number(document.getElementById("tr-amount").value || 0);
          if (!trDate || !trClave || !trBankOut || !trBankIn || !trAccount || trAmount <= 0) {
            showToast("Completa todos los datos del comprobante de transferencia", "error");
            return;
          }
          notes = `SPEI | Fecha: ${trDate} | Rastreo: ${trClave} | Emisor: ${trBankOut} | Receptor: ${trBankIn} | Cuenta: ${trAccount} | Monto: $${trAmount.toFixed(2)}`;
        }
        try {
          const sale = await api("/api/sales", {
            method: "POST",
            body: {
              payment_method,
              amount_tendered,
              customer_name,
              notes,
              items: cart.map((c) => ({
                product_id: c.product.id,
                code_used: c.code_used,
                qty: c.qty,
              })),
            },
          });
          cart = [];
          showToast(`Venta ${sale.sale_folio} cobrada correctamente`, "success");
          showSaleTicketModal(sale);
          await loadInitial();
        } catch (err) {
          showToast(err.message, "error");
        }
      };
    }
  }

  function draw() {
    container.innerHTML = `
      <div class="tabs">
        ${canSell ? `<button class="tab-btn ${activeTab === "caja" ? "active" : ""}" data-tab="caja">Caja POS / Nueva Venta</button>` : ""}
        <button class="tab-btn ${activeTab === "historial" ? "active" : ""}" data-tab="historial">Ventas y Devoluciones</button>
      </div>
      <div id="pos-tab-body"></div>
    `;

    container.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.tab;
        draw();
      };
    });

    const body = document.getElementById("pos-tab-body");
    if (activeTab === "caja") {
      if (isCashier && !currentShift) {
        body.innerHTML = `
          <div class="card" style="max-width:520px; margin:20px auto;">
            <div class="card-header">
              <h3 class="card-title">Abrir Turno de Caja (Autorización de Gerente)</h3>
            </div>
            <div class="alert alert-info" style="margin-bottom:12px;">
              Para comenzar a cobrar, solicita al <strong>Gerente</strong> que autorice tu base inicial de efectivo.
            </div>
            <form id="shift-open-form">
              <div class="field" style="margin-bottom:10px;">
                <label>Base de Efectivo Inicial ($) *</label>
                <input class="input" id="sh-cash" type="number" step="0.01" min="0" value="500.00" required />
              </div>
              <div class="field" style="margin-bottom:10px;">
                <label>Usuario del Gerente *</label>
                <input class="input" id="sh-mgr-user" placeholder="Ej. admin o gerente" required />
              </div>
              <div class="field" style="margin-bottom:14px;">
                <label>Contraseña del Gerente *</label>
                <input class="input" id="sh-mgr-pass" type="password" required />
              </div>
              <button class="btn btn-primary" type="submit" style="width:100%; padding:10px;">Autorizar Base y Abrir Turno</button>
            </form>
          </div>
        `;
        document.getElementById("shift-open-form").onsubmit = async (e) => {
          e.preventDefault();
          try {
            currentShift = await api("/api/shifts/open", {
              method: "POST",
              body: {
                opening_cash: Number(document.getElementById("sh-cash").value || 0),
                manager_username: document.getElementById("sh-mgr-user").value.trim(),
                manager_password: document.getElementById("sh-mgr-pass").value,
              },
            });
            showToast(`Turno abierto con base de ${money(currentShift.opening_cash)}`, "success");
            draw();
          } catch (err) {
            showToast(err.message, "error");
          }
        };
        return;
      }

      body.innerHTML = `
        <div class="pos-grid">
          <div>
            <div class="card">
              <div class="card-header">
                <h3 class="card-title">Escáner / Captura Rápida POS</h3>
              </div>
              <form id="pos-search-form" class="flex-gap" style="margin-bottom:4px;">
                <input class="input" id="pos-search-input" placeholder="Escanea código de barras o escribe SKU..." style="flex:1; font-size:15px; padding:10px 12px;" autofocus />
                <button class="btn btn-primary" type="submit" style="padding:10px 18px; font-size:15px;">Agregar</button>
                <button class="btn btn-secondary" type="button" id="pos-quick-search-btn" style="padding:10px 14px; font-size:14px;">Búsqueda Rápida (F2)</button>
              </form>
              <div class="muted" style="font-size:12px;">Usa el lector de código de barras o teclea el SKU/código y presiona <strong>Enter</strong> para agregarlo a la cuenta.</div>
            </div>
          </div>
          <div id="pos-cart-panel"></div>
        </div>
      `;

      drawCartOnly();

      const searchForm = document.getElementById("pos-search-form");
      const searchInp = document.getElementById("pos-search-input");
      if (searchInp) searchInp.focus();
      searchForm.onsubmit = async (e) => {
        e.preventDefault();
        const q = searchInp.value.trim();
        if (!q) return;
        searchResults = await api(`/api/kardex/search-products?q=${encodeURIComponent(q)}`);
        if (searchResults.length === 0) {
          showToast(`Código no encontrado: ${q}`, "error");
        } else {
          const exact = searchResults.find((p) =>
            p.codes.some((c) => c.is_active && c.code.toLowerCase() === q.toLowerCase()) ||
            p.sku_primary.toLowerCase() === q.toLowerCase() ||
            (p.primary_barcode || "").toLowerCase() === q.toLowerCase()
          );
          addToCart(exact || searchResults[0], q);
          searchInp.value = "";
        }
        searchInp.focus();
      };

      const openQuickSearch = () => {
        openModal(
          "Búsqueda Rápida de Artículos (F2)",
          `
          <input class="input" id="pos-qs-inp" placeholder="Escribe descripción, SKU o código..." style="width:100%; margin-bottom:10px; font-size:15px;" />
          <div class="table-wrap" style="max-height:340px; overflow:auto;">
            <table>
              <thead><tr><th>SKU / Código</th><th>Descripción</th><th class="num">PVP</th><th></th></tr></thead>
              <tbody id="pos-qs-tbody"></tbody>
            </table>
          </div>
          `,
          (close) => {
            const qsInp = document.getElementById("pos-qs-inp");
            const qsBody = document.getElementById("pos-qs-tbody");
            const renderQs = async (q) => {
              const list = await api(`/api/kardex/search-products?q=${encodeURIComponent(q)}`);
              qsBody.innerHTML = list.length
                ? list.slice(0, 25).map((p) => `
                  <tr>
                    <td class="mono">${esc(p.sku_primary)}</td>
                    <td><strong>${esc(p.description)}</strong> <span class="muted">(${esc(p.presentation)})</span></td>
                    <td class="num"><strong>${money(p.sale_price)}</strong></td>
                    <td class="num"><button class="btn btn-primary btn-sm qs-pick" data-id="${p.id}">+ Agregar</button></td>
                  </tr>`).join("")
                : `<tr><td colspan="4" class="muted" style="text-align:center;">Sin resultados.</td></tr>`;
              qsBody.querySelectorAll(".qs-pick").forEach((b) => {
                b.onclick = () => {
                  const prod = list.find((x) => x.id === Number(b.dataset.id));
                  if (prod) addToCart(prod);
                  close();
                  searchInp?.focus();
                };
              });
            };
            let timer = null;
            qsInp.oninput = () => {
              clearTimeout(timer);
              timer = setTimeout(() => renderQs(qsInp.value.trim()), 180);
            };
            renderQs("");
            qsInp.focus();
          }
        );
      };

      document.getElementById("pos-quick-search-btn").onclick = openQuickSearch;
      window.onkeydown = (e) => {
        if (e.key === "F2" && document.getElementById("pos-quick-search-btn")) {
          e.preventDefault();
          openQuickSearch();
        }
      };
    } else {
      body.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Historial de Ventas POS</h3>
            <div class="flex-gap">
              <input class="input" id="sales-filter-folio" placeholder="Filtrar folio (ej. VTA-2026)..." style="width:220px;" />
              <button class="btn btn-secondary btn-sm" id="sales-filter-btn">Filtrar</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Folio</th>
                  <th>Fecha</th>
                  <th>Cliente</th>
                  <th>Cajero</th>
                  <th>Estatus</th>
                  <th class="num">Costo</th>
                  <th class="num">Subtotal</th>
                  <th class="num">IEPS</th>
                  <th class="num">IVA</th>
                  <th class="num">Total</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                ${salesList
                  .map(
                    (s) => `
                  <tr>
                    <td class="mono"><strong>${esc(s.sale_folio)}</strong></td>
                    <td>${fmtDate(s.created_at)}</td>
                    <td>${esc(s.customer_name)}</td>
                    <td>${esc(s.cashier_name)}</td>
                    <td><span class="badge ${s.status === "COMPLETED" ? "badge-green" : "badge-amber"}">${esc(s.status)}</span></td>
                    <td class="num">${money(s.total_cost)}</td>
                    <td class="num">${money(s.subtotal)}</td>
                    <td class="num">${money(s.ieps_total)}</td>
                    <td class="num">${money(s.iva_total)}</td>
                    <td class="num"><strong>${money(s.grand_total)}</strong></td>
                    <td>
                      <div class="flex-gap">
                        <button class="btn btn-secondary btn-sm view-sale-btn" data-id="${s.id}">Ticket</button>
                        ${ctx.hasPerm("pos.return") && s.status !== "RETURNED" ? `<button class="btn btn-secondary btn-sm return-sale-btn" data-id="${s.id}">Devolver</button>` : ""}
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

      document.getElementById("sales-filter-btn").onclick = async () => {
        const f = document.getElementById("sales-filter-folio").value.trim();
        salesList = await api(`/api/sales?folio=${encodeURIComponent(f)}`);
        draw();
      };
      body.querySelectorAll(".view-sale-btn").forEach((b) => {
        b.onclick = () => {
          const s = salesList.find((x) => x.id === Number(b.dataset.id));
          if (s) showSaleTicketModal(s);
        };
      });
      body.querySelectorAll(".return-sale-btn").forEach((b) => {
        b.onclick = () => {
          const s = salesList.find((x) => x.id === Number(b.dataset.id));
          if (s) showReturnModal(s);
        };
      });
    }
  }

  await loadInitial();
}

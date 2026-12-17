import { api, showToast } from "./api.js";
import { esc, fmtDate, iepsLabel, money, num, previewSaleFromPvp } from "./format.js";
import { openModal } from "./modal.js";

export async function renderCatalog(container, ctx) {
  const canWriteCatalog = ctx.hasPerm("catalog.write");
  const canWritePrices = ctx.hasPerm("catalog.prices.write");
  const canWriteCodes = ctx.hasPerm("catalog.codes.write");
  const canWriteSuppliers = ctx.hasPerm("suppliers.write");

  let activeTab = "productos";
  let products = [];
  let suppliers = [];
  let deletedCodes = [];
  let deletedCodesError = null;
  let supplierHistory = [];
  let supplierHistoryError = null;
  let filterQ = "";
  let deletedFilterQ = "";
  let deletedFilterType = "";

  async function loadAll() {
    const [prods, sups] = await Promise.all([
      api("/api/products"),
      api("/api/suppliers"),
    ]);
    products = prods;
    suppliers = sups;
    if (canWriteCodes) {
      try {
        deletedCodes = await api("/api/deleted-codes?limit=500");
        deletedCodesError = null;
      } catch (err) {
        deletedCodes = [];
        deletedCodesError = err.message;
      }
    }
    if (canWriteSuppliers) {
      try {
        supplierHistory = await api("/api/suppliers/history?limit=500");
        supplierHistoryError = null;
      } catch (err) {
        supplierHistory = [];
        supplierHistoryError = err.message;
      }
    }
    draw();
  }

  function showProductModal(existing = null) {
    const isEdit = Boolean(existing);
    const p = existing || {
      sku_primary: "",
      primary_barcode: "",
      description: "",
      presentation: "Pieza",
      reception_presentation: "",
      pack_qty: 1,
      category: "Abarrotes",
      primary_supplier_id: suppliers[0]?.id || "",
      last_unit_cost: 0,
      iva_rate: 0.16,
      ieps_type: "NONE",
      ieps_value: 0,
      sale_price: 0,
      min_stock: 5,
      current_stock: 0,
    };

    openModal(
      isEdit ? `Editar Artículo — ${esc(p.sku_primary)}` : "Nuevo Artículo en Catálogo",
      `
      <div class="form-row">
        <div class="field">
          <label>Código Interno Principal (SKU) *</label>
          <input class="input" id="m-sku" value="${esc(p.sku_primary)}" ${isEdit ? "disabled" : ""} />
        </div>
        <div class="field">
          <label>Código de Barras</label>
          <input class="input" id="m-barcode" value="${esc(p.primary_barcode || "")}" />
        </div>
      </div>
      <div class="form-row">
        <div class="field" style="grid-column:span 2;">
          <label>Descripción *</label>
          <input class="input" id="m-desc" value="${esc(p.description)}" />
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label>Presentación *</label>
          <input class="input" id="m-pres" value="${esc(p.presentation)}" placeholder="Pieza, Caja, 100 GR..." />
        </div>
        <div class="field">
          <label>Presentación de Recibo (Empaque)</label>
          <input class="input" id="m-rec-pres" value="${esc(p.reception_presentation || "")}" placeholder="Ej. Caja" />
        </div>
        <div class="field">
          <label>Piezas por Caja / Empaque *</label>
          <input class="input" id="m-pack-qty" type="number" step="0.001" min="1" value="${p.pack_qty || 1}" />
        </div>
        <div class="field">
          <label>Categoría</label>
          <input class="input" id="m-cat" value="${esc(p.category)}" />
        </div>
        <div class="field">
          <label>Proveedor Principal *</label>
          <select class="input" id="m-sup">
            ${suppliers.map((s) => `<option value="${s.id}" ${s.id === p.primary_supplier_id ? "selected" : ""}>${esc(s.business_name)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="form-row">
        ${
          !isEdit
            ? `
          <div class="field">
            <label>Costo Unitario Inicial (Neto)</label>
            <input class="input" id="m-cost" type="number" step="0.0001" value="${p.last_unit_cost}" />
          </div>
          <div class="field">
            <label>Existencia Inicial</label>
            <input class="input" id="m-init-stock" type="number" step="0.001" value="0" />
          </div>
        `
            : ""
        }
        <div class="field">
          <label>Stock Mínimo</label>
          <input class="input" id="m-min-stock" type="number" step="0.001" value="${p.min_stock}" />
        </div>
      </div>
      <hr style="border:none; border-top:1px solid var(--border); margin:12px 0;" />
      <div class="form-row">
        <div class="field">
          <label>IVA</label>
          <select class="input" id="m-iva">
            <option value="0" ${Number(p.iva_rate) === 0 ? "selected" : ""}>0% (Exento / Tasa 0)</option>
            <option value="0.08" ${Number(p.iva_rate) === 0.08 ? "selected" : ""}>8% (Frontera)</option>
            <option value="0.16" ${Number(p.iva_rate) === 0.16 ? "selected" : ""}>16% (General)</option>
          </select>
        </div>
        <div class="field">
          <label>Tipo de IEPS</label>
          <select class="input" id="m-ieps-type">
            <option value="NONE" ${p.ieps_type === "NONE" ? "selected" : ""}>Sin IEPS</option>
            <option value="RATE" ${p.ieps_type === "RATE" ? "selected" : ""}>Tasa (%)</option>
            <option value="QUOTA" ${p.ieps_type === "QUOTA" ? "selected" : ""}>Cuota fija ($ por unidad)</option>
          </select>
        </div>
        <div class="field">
          <label>Valor IEPS (ej. 0.08 o cuota 0.9442)</label>
          <input class="input" id="m-ieps-val" type="number" step="0.0001" value="${p.ieps_value}" />
        </div>
        <div class="field">
          <label>Precio de Venta al Público (PVP) *</label>
          <input class="input" id="m-pvp" type="number" step="0.01" value="${p.sale_price}" />
        </div>
      </div>
      <div class="breakdown-box" id="m-tax-preview" style="margin-top:8px;"></div>
      <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
        <button class="btn btn-primary" id="m-save-prod">Guardar Artículo</button>
      </div>
      `,
      (close) => {
        const updatePreview = () => {
          const pvp = Number(document.getElementById("m-pvp").value || 0);
          const iva = Number(document.getElementById("m-iva").value || 0);
          const iepsT = document.getElementById("m-ieps-type").value;
          const iepsV = Number(document.getElementById("m-ieps-val").value || 0);
          const cost = isEdit ? Number(p.avg_cost) : Number(document.getElementById("m-cost")?.value || 0);
          const bd = previewSaleFromPvp(1, pvp, iva, iepsT, iepsV);
          const margin = Math.round((bd.subtotal - cost) * 100) / 100;
          document.getElementById("m-tax-preview").innerHTML = `
            <div style="font-weight:700; margin-bottom:4px;">Desglose por Unidad en Venta</div>
            <div class="breakdown-line"><span>Base sin impuestos (Subtotal):</span><strong>${money(bd.subtotal)}</strong></div>
            <div class="breakdown-line"><span>IEPS separado:</span><span>${money(bd.ieps)}</span></div>
            <div class="breakdown-line"><span>IVA separado (sobre Base + IEPS):</span><span>${money(bd.iva)}</span></div>
            <div class="breakdown-line"><span>Costo promedio referencia:</span><span>${money(cost)}</span></div>
            <div class="breakdown-line total"><span>Margen bruto unitario:</span><span style="color:${margin >= 0 ? "var(--success)" : "var(--danger)"}">${money(margin)}</span></div>
          `;
        };
        ["m-pvp", "m-iva", "m-ieps-type", "m-ieps-val", "m-cost"].forEach((id) => {
          const el = document.getElementById(id);
          if (el) el.oninput = updatePreview;
        });
        updatePreview();

        document.getElementById("m-save-prod").onclick = async () => {
          try {
            if (isEdit) {
              await api(`/api/products/${p.id}`, {
                method: "PATCH",
                body: {
                  primary_barcode: document.getElementById("m-barcode").value.trim() || null,
                  description: document.getElementById("m-desc").value.trim(),
                  presentation: document.getElementById("m-pres").value.trim(),
                  reception_presentation: document.getElementById("m-rec-pres").value.trim(),
                  pack_qty: Number(document.getElementById("m-pack-qty").value || 1),
                  category: document.getElementById("m-cat").value.trim(),
                  primary_supplier_id: Number(document.getElementById("m-sup").value),
                  min_stock: Number(document.getElementById("m-min-stock").value || 0),
                  iva_rate: Number(document.getElementById("m-iva").value),
                  ieps_type: document.getElementById("m-ieps-type").value,
                  ieps_value: Number(document.getElementById("m-ieps-val").value || 0),
                  sale_price: Number(document.getElementById("m-pvp").value || 0),
                },
              });
              showToast("Artículo actualizado correctamente", "success");
            } else if (activeTab === "eliminados" && canWriteCodes) {
      const filteredDel = deletedCodes.filter((d) => {
        if (deletedFilterType && d.code_type !== deletedFilterType) return false;
        if (!deletedFilterQ) return true;
        const q = deletedFilterQ.toLowerCase();
        return (
          d.deleted_code.toLowerCase().includes(q) ||
          d.product_sku.toLowerCase().includes(q) ||
          d.product_description.toLowerCase().includes(q) ||
          (d.reason || "").toLowerCase().includes(q) ||
          (d.deleted_by_name || "").toLowerCase().includes(q)
        );
      });

      body.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Historial Aparte de Códigos Eliminados</h3>
              <div class="muted" style="font-size:12px;">Registro independiente de auditoría con fecha, motivo y usuario que eliminó el código.</div>
            </div>
            <div class="flex-gap">
              <input class="input" id="del-codes-filter" placeholder="Buscar código, SKU, artículo, motivo..." value="${esc(deletedFilterQ)}" style="width:260px;" />
              <select class="input" id="del-codes-type" style="width:165px;">
                <option value="">Todos los tipos</option>
                <option value="INTERNAL" ${deletedFilterType === "INTERNAL" ? "selected" : ""}>INTERNAL</option>
                <option value="BARCODE" ${deletedFilterType === "BARCODE" ? "selected" : ""}>BARCODE</option>
                <option value="SUPPLIER" ${deletedFilterType === "SUPPLIER" ? "selected" : ""}>SUPPLIER</option>
              </select>
              <button class="btn btn-secondary btn-sm" id="del-codes-refresh">Actualizar</button>
            </div>
          </div>
          ${
            deletedCodesError
              ? `<div class="alert alert-warn" style="margin-bottom:12px;">No se pudo consultar el historial (${esc(deletedCodesError)}). Si el servidor ya estaba encendido antes de la actualización, reinicia <code>run.py</code> para activar la nueva ruta <code>/api/deleted-codes</code>.</div>`
              : ""
          }
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Fecha / Hora</th>
                  <th>Código Eliminado</th>
                  <th>Tipo</th>
                  <th>Artículo</th>
                  <th>Proveedor</th>
                  <th>Notas del Código</th>
                  <th>Motivo de Eliminación</th>
                  <th>Eliminado por</th>
                </tr>
              </thead>
              <tbody>
                ${
                  filteredDel.length
                    ? filteredDel
                        .map(
                          (d) => `
                  <tr>
                    <td>${fmtDate(d.deleted_at)}</td>
                    <td class="mono">
                      <span class="code-chip">${esc(d.deleted_code)}</span>
                      ${d.was_primary ? `<span class="badge badge-amber">Era principal</span>` : ""}
                    </td>
                    <td>
                      <span class="badge ${d.code_type === "INTERNAL" ? "badge-blue" : d.code_type === "BARCODE" ? "badge-slate" : "badge-amber"}">${esc(d.code_type)}</span>
                    </td>
                    <td>
                      <strong>${esc(d.product_description)}</strong>
                      <div class="muted mono" style="font-size:11.5px;">SKU: ${esc(d.product_sku)}</div>
                    </td>
                    <td>${esc(d.supplier_name || "—")}</td>
                    <td style="font-size:12px;">${esc(d.notes || "—")}</td>
                    <td style="font-size:12.5px;">${esc(d.reason)}</td>
                    <td>${esc(d.deleted_by_name)}</td>
                  </tr>`
                        )
                        .join("")
                    : `<tr><td colspan="8" class="muted" style="text-align:center; padding:18px;">No hay códigos eliminados registrados en el historial.</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </div>
      `;

      const delFilterInp = document.getElementById("del-codes-filter");
      delFilterInp.oninput = (e) => {
        const pos = e.target.selectionStart;
        deletedFilterQ = e.target.value;
        draw();
        const nextInp = document.getElementById("del-codes-filter");
        if (nextInp) {
          nextInp.focus();
          nextInp.setSelectionRange(pos, pos);
        }
      };
      document.getElementById("del-codes-type").onchange = (e) => {
        deletedFilterType = e.target.value;
        draw();
      };
      document.getElementById("del-codes-refresh").onclick = async () => {
        await loadAll();
        showToast("Historial actualizado", "info");
      };
    } else {
              await api("/api/products", {
                method: "POST",
                body: {
                  sku_primary: document.getElementById("m-sku").value.trim(),
                  primary_barcode: document.getElementById("m-barcode").value.trim() || null,
                  description: document.getElementById("m-desc").value.trim(),
                  presentation: document.getElementById("m-pres").value.trim(),
                  reception_presentation: document.getElementById("m-rec-pres").value.trim(),
                  pack_qty: Number(document.getElementById("m-pack-qty").value || 1),
                  category: document.getElementById("m-cat").value.trim(),
                  primary_supplier_id: Number(document.getElementById("m-sup").value),
                  last_unit_cost: Number(document.getElementById("m-cost").value || 0),
                  initial_stock: Number(document.getElementById("m-init-stock").value || 0),
                  min_stock: Number(document.getElementById("m-min-stock").value || 0),
                  iva_rate: Number(document.getElementById("m-iva").value),
                  ieps_type: document.getElementById("m-ieps-type").value,
                  ieps_value: Number(document.getElementById("m-ieps-val").value || 0),
                  sale_price: Number(document.getElementById("m-pvp").value || 0),
                },
              });
              showToast("Artículo dado de alta correctamente", "success");
            }
            close();
            await loadAll();
          } catch (err) {
            showToast(err.message, "error");
          }
        };
      }
    );
  }

  function showBulkUploadModal() {
    let draftRows = [];
    const defaultSupId = suppliers[0]?.id || "";

    openModal(
      "Carga Masiva de Códigos / Artículos (Excel / CSV)",
      `
      <div class="alert alert-info" style="margin-bottom:10px;">
        El orden de columnas es idéntico al alta manual:
        <strong>SKU, Código de Barras, Descripción, Presentación, Presentación Recibo, Piezas por Caja, Categoría, Proveedor (Código/ID/Nombre), Costo Inicial, Existencia Inicial, Stock Mínimo, IVA, Tipo IEPS, Valor IEPS, PVP</strong>.
      </div>
      <div class="flex-gap" style="margin-bottom:12px;">
        <button class="btn btn-secondary btn-sm" id="bm-dl-tpl">Descargar Plantilla Excel (CSV)</button>
        <input type="file" id="bm-file" accept=".csv,text/csv" class="input" style="max-width:300px;" />
        <button class="btn btn-secondary btn-sm" id="bm-add-row">+ Agregar Fila Manual</button>
      </div>
      <div class="table-wrap" style="max-height:360px; overflow:auto;">
        <table>
          <thead>
            <tr>
              <th>SKU *</th>
              <th>Cód. Barras</th>
              <th>Descripción *</th>
              <th>Presentación *</th>
              <th>Pres. Recibo</th>
              <th class="num">Pzas/Caja</th>
              <th>Categoría</th>
              <th>Proveedor *</th>
              <th class="num">Costo</th>
              <th class="num">Exist. Ini.</th>
              <th class="num">Min.</th>
              <th>IVA</th>
              <th>IEPS</th>
              <th class="num">Val. IEPS</th>
              <th class="num">PVP *</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="bm-tbody"></tbody>
        </table>
      </div>
      <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
        <button class="btn btn-primary" id="bm-save-btn">Guardar Carga Masiva</button>
      </div>
      `,
      (close) => {
        const renderRows = () => {
          const tb = document.getElementById("bm-tbody");
          if (!draftRows.length) {
            tb.innerHTML = `<tr><td colspan="14" class="muted" style="text-align:center; padding:14px;">Sube un archivo CSV o agrega filas manualmente para editarlas antes de guardar.</td></tr>`;
            return;
          }
          tb.innerHTML = draftRows
            .map(
              (r, i) => `
            <tr data-idx="${i}">
              <td><input class="input bm-inp" data-k="sku_primary" value="${esc(r.sku_primary)}" style="width:95px;" /></td>
              <td><input class="input bm-inp" data-k="primary_barcode" value="${esc(r.primary_barcode)}" style="width:110px;" /></td>
              <td><input class="input bm-inp" data-k="description" value="${esc(r.description)}" style="width:160px;" /></td>
              <td><input class="input bm-inp" data-k="presentation" value="${esc(r.presentation)}" style="width:90px;" /></td>
              <td><input class="input bm-inp" data-k="reception_presentation" value="${esc(r.reception_presentation || "")}" style="width:90px;" /></td>
              <td><input class="input bm-inp" data-k="pack_qty" type="number" step="0.001" min="1" value="${r.pack_qty || 1}" style="width:70px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="category" value="${esc(r.category)}" style="width:90px;" /></td>
              <td>
                <select class="input bm-inp" data-k="primary_supplier_id" style="width:140px; ${!r.primary_supplier_id ? "border-color:var(--danger);" : ""}">
                  ${!r.primary_supplier_id ? `<option value="" selected>— No registrado: ${esc(r.raw_supplier || "")} —</option>` : ""}
                  ${suppliers.map((s) => `<option value="${s.id}" ${Number(r.primary_supplier_id) === s.id ? "selected" : ""}>${esc(s.code)} - ${esc(s.business_name)}</option>`).join("")}
                </select>
              </td>
              <td><input class="input bm-inp" data-k="last_unit_cost" type="number" step="0.0001" value="${r.last_unit_cost}" style="width:80px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="initial_stock" type="number" step="0.001" value="${r.initial_stock}" style="width:75px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="min_stock" type="number" step="0.001" value="${r.min_stock}" style="width:70px; text-align:right;" /></td>
              <td>
                <select class="input bm-inp" data-k="iva_rate" style="width:75px;">
                  <option value="0" ${Number(r.iva_rate) === 0 ? "selected" : ""}>0%</option>
                  <option value="0.08" ${Number(r.iva_rate) === 0.08 ? "selected" : ""}>8%</option>
                  <option value="0.16" ${Number(r.iva_rate) === 0.16 ? "selected" : ""}>16%</option>
                </select>
              </td>
              <td>
                <select class="input bm-inp" data-k="ieps_type" style="width:85px;">
                  <option value="NONE" ${r.ieps_type === "NONE" ? "selected" : ""}>NONE</option>
                  <option value="RATE" ${r.ieps_type === "RATE" ? "selected" : ""}>RATE</option>
                  <option value="QUOTA" ${r.ieps_type === "QUOTA" ? "selected" : ""}>QUOTA</option>
                </select>
              </td>
              <td><input class="input bm-inp" data-k="ieps_value" type="number" step="0.0001" value="${r.ieps_value}" style="width:75px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="sale_price" type="number" step="0.01" value="${r.sale_price}" style="width:80px; text-align:right;" /></td>
              <td><button class="btn btn-danger btn-sm bm-del" data-idx="${i}">✕</button></td>
            </tr>`
            )
            .join("");

          tb.querySelectorAll(".bm-inp").forEach((el) => {
            el.onchange = () => {
              const idx = Number(el.closest("tr").dataset.idx);
              draftRows[idx][el.dataset.k] = el.value;
            };
          });
          tb.querySelectorAll(".bm-del").forEach((btn) => {
            btn.onclick = () => {
              draftRows.splice(Number(btn.dataset.idx), 1);
              renderRows();
            };
          });
        };

        document.getElementById("bm-dl-tpl").onclick = () => {
          const header = ["SKU", "Codigo_Barras", "Descripcion", "Presentacion", "Presentacion_Recibo", "Piezas_por_Caja", "Categoria", "Proveedor_Codigo_o_ID", "Costo_Inicial", "Existencia_Inicial", "Stock_Minimo", "IVA", "Tipo_IEPS", "Valor_IEPS", "PVP"];
          const sample = ["ART-001", "750100000001", "Producto Ejemplo 500 GR", "500 GR", "Caja", "12", "Abarrotes", suppliers[0]?.code || "1", "10.0000", "20", "5", "0.16", "NONE", "0", "18.00"];
          const csv = "\uFEFF" + [header.join(","), sample.join(",")].join("\r\n");
          const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "plantilla_carga_codigos.csv";
          a.click();
          URL.revokeObjectURL(url);
        };

        document.getElementById("bm-add-row").onclick = () => {
          draftRows.push({
            sku_primary: "",
            primary_barcode: "",
            description: "",
            presentation: "Pieza",
            reception_presentation: "",
            pack_qty: 1,
            category: "General",
            primary_supplier_id: defaultSupId,
            last_unit_cost: 0,
            initial_stock: 0,
            min_stock: 5,
            iva_rate: 0.16,
            ieps_type: "NONE",
            ieps_value: 0,
            sale_price: 0,
          });
          renderRows();
        };

        const parseCsvLine = (line, delim) => {
          const out = [];
          let cur = "";
          let inQuotes = false;
          for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
              if (inQuotes && line[i + 1] === '"') {
                cur += '"';
                i++;
              } else {
                inQuotes = !inQuotes;
              }
            } else if (ch === delim && !inQuotes) {
              out.push(cur.trim());
              cur = "";
            } else {
              cur += ch;
            }
          }
          out.push(cur.trim());
          return out;
        };

        const safeNum = (v, fallback = 0) => {
          const n = Number(String(v ?? "").replace(/[$,\s]/g, ""));
          return Number.isFinite(n) ? n : fallback;
        };

        const normIva = (v) => {
          const n = safeNum(String(v ?? "").replace("%", ""), 0.16);
          if (n > 1) return Math.min(1, n / 100);
          return n >= 0 ? n : 0;
        };

        const normIepsType = (v) => {
          const t = String(v ?? "NONE").trim().toUpperCase();
          return ["NONE", "RATE", "QUOTA"].includes(t) ? t : "NONE";
        };

        document.getElementById("bm-file").onchange = async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const text = await file.text();
          const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
          if (lines.length < 2) {
            showToast("El archivo CSV no contiene filas de datos", "error");
            return;
          }
          const normStr = (v) =>
            String(v ?? "")
              .trim()
              .toUpperCase()
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "");

          const delim = lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
          const missingSuppliers = new Set();
          draftRows = lines.slice(1).map((line) => {
            const cols = parseCsvLine(line, delim);
            const rawSup = (cols[7] || "").trim();
            const supRef = normStr(rawSup);
            const matchedSup = suppliers.find(
              (s) =>
                normStr(s.code) === supRef ||
                String(s.id) === rawSup ||
                normStr(s.business_name) === supRef
            );
            if (!matchedSup) missingSuppliers.add(rawSup || "(vacío)");
            return {
              sku_primary: cols[0] || "",
              primary_barcode: cols[1] || "",
              description: cols[2] || "",
              presentation: cols[3] || "Pieza",
              reception_presentation: cols[4] || "",
              pack_qty: safeNum(cols[5], 1) || 1,
              category: cols[6] || "General",
              raw_supplier: rawSup,
              primary_supplier_id: matchedSup ? matchedSup.id : "",
              last_unit_cost: safeNum(cols[8], 0),
              initial_stock: safeNum(cols[9], 0),
              min_stock: safeNum(cols[10], 0),
              iva_rate: normIva(cols[11]),
              ieps_type: normIepsType(cols[12]),
              ieps_value: safeNum(cols[13], 0),
              sale_price: safeNum(cols[14], 0),
            };
          });
          renderRows();
          if (missingSuppliers.size > 0) {
            showToast(
              `Proveedor(es) no registrado(s): ${Array.from(missingSuppliers).join(", ")}. Regístralos primero o corrígelos antes de guardar.`,
              "error"
            );
          } else {
            showToast(`${draftRows.length} fila(s) cargadas para edición`, "info");
          }
        };

        document.getElementById("bm-save-btn").onclick = async () => {
          if (!draftRows.length) {
            showToast("Agrega o carga al menos un artículo", "error");
            return;
          }
          const seenSkus = new Set();
          for (let i = 0; i < draftRows.length; i++) {
            const sku = draftRows[i].sku_primary.trim().toUpperCase();
            if (!sku) {
              showToast(`Error en fila ${i + 1}: el SKU es obligatorio.`, "error");
              return;
            }
            if (seenSkus.has(sku)) {
              showToast(`SKU duplicado dentro del archivo en fila ${i + 1}: '${sku}'. Elimina o corrige el duplicado antes de guardar.`, "error");
              return;
            }
            seenSkus.add(sku);
          }
          const invalidRow = draftRows.findIndex((r) => !r.primary_supplier_id);
          if (invalidRow !== -1) {
            showToast(
              `Error en fila ${invalidRow + 1}: el proveedor '${draftRows[invalidRow].raw_supplier || ""}' no está registrado. No se permite guardar.`,
              "error"
            );
            return;
          }
          try {
            const items = draftRows.map((r) => ({
              sku_primary: r.sku_primary.trim(),
              primary_barcode: r.primary_barcode.trim() || null,
              description: r.description.trim(),
              presentation: r.presentation.trim() || "Pieza",
              reception_presentation: (r.reception_presentation || "").trim(),
              pack_qty: Number(r.pack_qty || 1),
              category: r.category.trim() || "General",
              primary_supplier_id: Number(r.primary_supplier_id),
              last_unit_cost: Number(r.last_unit_cost || 0),
              initial_stock: Number(r.initial_stock || 0),
              min_stock: Number(r.min_stock || 0),
              iva_rate: Number(r.iva_rate),
              ieps_type: r.ieps_type || "NONE",
              ieps_value: Number(r.ieps_value || 0),
              sale_price: Number(r.sale_price || 0),
            }));
            const res = await api("/api/products/bulk-create", { method: "POST", body: { items } });
            showToast(`Se cargaron ${res.created_count} artículos correctamente`, "success");
            close();
            await loadAll();
          } catch (err) {
            showToast(err.message, "error");
          }
        };

        renderRows();
      }
    );
  }

  function showCodesModal(prod) {
    const activeCodes = prod.codes.filter((c) => c.is_active);
    const activeInternalCount = activeCodes.filter((c) => c.code_type === "INTERNAL").length;

    openModal(
      `Códigos Múltiples — ${esc(prod.description)}`,
      `
      <div class="alert alert-info">
        Los códigos eliminados dejan de estar activos en el catálogo y se registran en el <strong>Historial de Códigos Eliminados</strong> (conservando la trazabilidad en Kárdex y ventas previas).
      </div>
      ${
        canWriteCodes
          ? `
        <div class="field" style="margin-bottom:10px;">
          <label>Motivo de eliminación (opcional, aplica al pulsar Eliminar)</label>
          <input class="input" id="del-code-reason" placeholder="Ej. Código obsoleto, duplicado o cambio de proveedor" maxlength="200" />
        </div>
      `
          : ""
      }
      <div class="table-wrap" style="margin-bottom:14px;">
        <table>
          <thead>
            <tr>
              <th>Código</th>
              <th>Tipo</th>
              <th>Proveedor</th>
              <th>Notas</th>
              <th>Estatus</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            ${
              activeCodes.length
                ? activeCodes
                    .map((c) => {
                      const isSolePrimaryInternal =
                        c.code_type === "INTERNAL" && c.is_primary && activeInternalCount <= 1;
                      return `
              <tr>
                <td class="mono"><strong>${esc(c.code)}</strong>${c.is_primary ? ` <span class="badge badge-blue">Principal</span>` : ""}</td>
                <td>${esc(c.code_type)}</td>
                <td>${esc(c.supplier_name || "—")}</td>
                <td>${esc(c.notes)}</td>
                <td><span class="badge badge-green">Activo</span></td>
                <td>
                  ${
                    canWriteCodes && !isSolePrimaryInternal
                      ? `<button class="btn btn-danger btn-sm del-code-btn" data-cid="${c.id}" data-code="${esc(c.code)}">Eliminar</button>`
                      : `<span class="muted" style="font-size:11.5px;">${isSolePrimaryInternal ? "SKU único activo" : "—"}</span>`
                  }
                </td>
              </tr>`;
                    })
                    .join("")
                : `<tr><td colspan="6" class="muted" style="text-align:center;">Sin códigos activos registrados.</td></tr>`
            }
          </tbody>
        </table>
      </div>
      ${
        canWriteCodes
          ? `
        <h4 style="margin:8px 0;">Agregar Nuevo Código</h4>
        <div class="form-row">
          <div class="field">
            <label>Código *</label>
            <input class="input" id="nc-code" placeholder="Ej. INT-ALT-01 o SKU-PROV" />
          </div>
          <div class="field">
            <label>Tipo *</label>
            <select class="input" id="nc-type">
              <option value="INTERNAL">Código Interno</option>
              <option value="BARCODE">Código de Barras</option>
              <option value="SUPPLIER">Código Alterno / Proveedor</option>
            </select>
          </div>
          <div class="field">
            <label>Proveedor (si aplica)</label>
            <select class="input" id="nc-sup">
              <option value="">— Ninguno —</option>
              ${suppliers.map((s) => `<option value="${s.id}">${esc(s.business_name)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="flex-gap">
          <input class="input" id="nc-notes" placeholder="Notas / descripción del código alterno" style="flex:1;" />
          <button class="btn btn-primary" id="nc-add-btn">Agregar Código</button>
        </div>
      `
          : ""
      }
      `,
      (close) => {
        document.querySelectorAll(".del-code-btn").forEach((btn) => {
          btn.onclick = async () => {
            const reasonVal = (document.getElementById("del-code-reason")?.value || "").trim();
            const qs = reasonVal ? `?reason=${encodeURIComponent(reasonVal)}` : "";
            try {
              const updated = await api(`/api/products/${prod.id}/codes/${btn.dataset.cid}${qs}`, {
                method: "DELETE",
              });
              showToast(`Código ${btn.dataset.code} eliminado y registrado en el historial`, "success");
              await loadAll();
              close();
              showCodesModal(updated);
            } catch (err) {
              showToast(err.message, "error");
            }
          };
        });
        const addBtn = document.getElementById("nc-add-btn");
        if (addBtn) {
          addBtn.onclick = async () => {
            const supVal = document.getElementById("nc-sup").value;
            try {
              const updated = await api(`/api/products/${prod.id}/codes`, {
                method: "POST",
                body: {
                  code: document.getElementById("nc-code").value.trim(),
                  code_type: document.getElementById("nc-type").value,
                  supplier_id: supVal ? Number(supVal) : null,
                  notes: document.getElementById("nc-notes").value.trim(),
                  is_primary: false,
                },
              });
              showToast("Código asociado al artículo", "success");
              await loadAll();
              close();
              showCodesModal(updated);
            } catch (err) {
              showToast(err.message, "error");
            }
          };
        }
      }
    );
  }

  function showBulkUploadModal() {
    let draftRows = [];
    const defaultSupId = suppliers[0]?.id || "";

    openModal(
      "Carga Masiva de Códigos / Artículos (Excel / CSV)",
      `
      <div class="alert alert-info" style="margin-bottom:10px;">
        El orden de columnas es idéntico al alta manual:
        <strong>SKU, Código de Barras, Descripción, Presentación, Presentación Recibo, Piezas por Caja, Categoría, Proveedor (Código/ID/Nombre), Costo Inicial, Existencia Inicial, Stock Mínimo, IVA, Tipo IEPS, Valor IEPS, PVP</strong>.
      </div>
      <div class="flex-gap" style="margin-bottom:12px;">
        <button class="btn btn-secondary btn-sm" id="bm-dl-tpl">Descargar Plantilla Excel (CSV)</button>
        <input type="file" id="bm-file" accept=".csv,text/csv" class="input" style="max-width:300px;" />
        <button class="btn btn-secondary btn-sm" id="bm-add-row">+ Agregar Fila Manual</button>
      </div>
      <div class="table-wrap" style="max-height:360px; overflow:auto;">
        <table>
          <thead>
            <tr>
              <th>SKU *</th>
              <th>Cód. Barras</th>
              <th>Descripción *</th>
              <th>Presentación *</th>
              <th>Pres. Recibo</th>
              <th class="num">Pzas/Caja</th>
              <th>Categoría</th>
              <th>Proveedor *</th>
              <th class="num">Costo</th>
              <th class="num">Exist. Ini.</th>
              <th class="num">Min.</th>
              <th>IVA</th>
              <th>IEPS</th>
              <th class="num">Val. IEPS</th>
              <th class="num">PVP *</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="bm-tbody"></tbody>
        </table>
      </div>
      <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
        <button class="btn btn-primary" id="bm-save-btn">Guardar Carga Masiva</button>
      </div>
      `,
      (close) => {
        const renderRows = () => {
          const tb = document.getElementById("bm-tbody");
          if (!draftRows.length) {
            tb.innerHTML = `<tr><td colspan="14" class="muted" style="text-align:center; padding:14px;">Sube un archivo CSV o agrega filas manualmente para editarlas antes de guardar.</td></tr>`;
            return;
          }
          tb.innerHTML = draftRows
            .map(
              (r, i) => `
            <tr data-idx="${i}">
              <td><input class="input bm-inp" data-k="sku_primary" value="${esc(r.sku_primary)}" style="width:95px;" /></td>
              <td><input class="input bm-inp" data-k="primary_barcode" value="${esc(r.primary_barcode)}" style="width:110px;" /></td>
              <td><input class="input bm-inp" data-k="description" value="${esc(r.description)}" style="width:160px;" /></td>
              <td><input class="input bm-inp" data-k="presentation" value="${esc(r.presentation)}" style="width:90px;" /></td>
              <td><input class="input bm-inp" data-k="reception_presentation" value="${esc(r.reception_presentation || "")}" style="width:90px;" /></td>
              <td><input class="input bm-inp" data-k="pack_qty" type="number" step="0.001" min="1" value="${r.pack_qty || 1}" style="width:70px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="category" value="${esc(r.category)}" style="width:90px;" /></td>
              <td>
                <select class="input bm-inp" data-k="primary_supplier_id" style="width:140px; ${!r.primary_supplier_id ? "border-color:var(--danger);" : ""}">
                  ${!r.primary_supplier_id ? `<option value="" selected>— No registrado: ${esc(r.raw_supplier || "")} —</option>` : ""}
                  ${suppliers.map((s) => `<option value="${s.id}" ${Number(r.primary_supplier_id) === s.id ? "selected" : ""}>${esc(s.code)} - ${esc(s.business_name)}</option>`).join("")}
                </select>
              </td>
              <td><input class="input bm-inp" data-k="last_unit_cost" type="number" step="0.0001" value="${r.last_unit_cost}" style="width:80px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="initial_stock" type="number" step="0.001" value="${r.initial_stock}" style="width:75px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="min_stock" type="number" step="0.001" value="${r.min_stock}" style="width:70px; text-align:right;" /></td>
              <td>
                <select class="input bm-inp" data-k="iva_rate" style="width:75px;">
                  <option value="0" ${Number(r.iva_rate) === 0 ? "selected" : ""}>0%</option>
                  <option value="0.08" ${Number(r.iva_rate) === 0.08 ? "selected" : ""}>8%</option>
                  <option value="0.16" ${Number(r.iva_rate) === 0.16 ? "selected" : ""}>16%</option>
                </select>
              </td>
              <td>
                <select class="input bm-inp" data-k="ieps_type" style="width:85px;">
                  <option value="NONE" ${r.ieps_type === "NONE" ? "selected" : ""}>NONE</option>
                  <option value="RATE" ${r.ieps_type === "RATE" ? "selected" : ""}>RATE</option>
                  <option value="QUOTA" ${r.ieps_type === "QUOTA" ? "selected" : ""}>QUOTA</option>
                </select>
              </td>
              <td><input class="input bm-inp" data-k="ieps_value" type="number" step="0.0001" value="${r.ieps_value}" style="width:75px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="sale_price" type="number" step="0.01" value="${r.sale_price}" style="width:80px; text-align:right;" /></td>
              <td><button class="btn btn-danger btn-sm bm-del" data-idx="${i}">✕</button></td>
            </tr>`
            )
            .join("");

          tb.querySelectorAll(".bm-inp").forEach((el) => {
            el.onchange = () => {
              const idx = Number(el.closest("tr").dataset.idx);
              draftRows[idx][el.dataset.k] = el.value;
            };
          });
          tb.querySelectorAll(".bm-del").forEach((btn) => {
            btn.onclick = () => {
              draftRows.splice(Number(btn.dataset.idx), 1);
              renderRows();
            };
          });
        };

        document.getElementById("bm-dl-tpl").onclick = () => {
          const header = ["SKU", "Codigo_Barras", "Descripcion", "Presentacion", "Presentacion_Recibo", "Piezas_por_Caja", "Categoria", "Proveedor_Codigo_o_ID", "Costo_Inicial", "Existencia_Inicial", "Stock_Minimo", "IVA", "Tipo_IEPS", "Valor_IEPS", "PVP"];
          const sample = ["ART-001", "750100000001", "Producto Ejemplo 500 GR", "500 GR", "Caja", "12", "Abarrotes", suppliers[0]?.code || "1", "10.0000", "20", "5", "0.16", "NONE", "0", "18.00"];
          const csv = "\uFEFF" + [header.join(","), sample.join(",")].join("\r\n");
          const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "plantilla_carga_codigos.csv";
          a.click();
          URL.revokeObjectURL(url);
        };

        document.getElementById("bm-add-row").onclick = () => {
          draftRows.push({
            sku_primary: "",
            primary_barcode: "",
            description: "",
            presentation: "Pieza",
            reception_presentation: "",
            pack_qty: 1,
            category: "General",
            primary_supplier_id: defaultSupId,
            last_unit_cost: 0,
            initial_stock: 0,
            min_stock: 5,
            iva_rate: 0.16,
            ieps_type: "NONE",
            ieps_value: 0,
            sale_price: 0,
          });
          renderRows();
        };

        const parseCsvLine = (line, delim) => {
          const out = [];
          let cur = "";
          let inQuotes = false;
          for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
              if (inQuotes && line[i + 1] === '"') {
                cur += '"';
                i++;
              } else {
                inQuotes = !inQuotes;
              }
            } else if (ch === delim && !inQuotes) {
              out.push(cur.trim());
              cur = "";
            } else {
              cur += ch;
            }
          }
          out.push(cur.trim());
          return out;
        };

        const safeNum = (v, fallback = 0) => {
          const n = Number(String(v ?? "").replace(/[$,\s]/g, ""));
          return Number.isFinite(n) ? n : fallback;
        };

        const normIva = (v) => {
          const n = safeNum(String(v ?? "").replace("%", ""), 0.16);
          if (n > 1) return Math.min(1, n / 100);
          return n >= 0 ? n : 0;
        };

        const normIepsType = (v) => {
          const t = String(v ?? "NONE").trim().toUpperCase();
          return ["NONE", "RATE", "QUOTA"].includes(t) ? t : "NONE";
        };

        document.getElementById("bm-file").onchange = async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const text = await file.text();
          const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
          if (lines.length < 2) {
            showToast("El archivo CSV no contiene filas de datos", "error");
            return;
          }
          const normStr = (v) =>
            String(v ?? "")
              .trim()
              .toUpperCase()
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "");

          const delim = lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
          const missingSuppliers = new Set();
          draftRows = lines.slice(1).map((line) => {
            const cols = parseCsvLine(line, delim);
            const rawSup = (cols[7] || "").trim();
            const supRef = normStr(rawSup);
            const matchedSup = suppliers.find(
              (s) =>
                normStr(s.code) === supRef ||
                String(s.id) === rawSup ||
                normStr(s.business_name) === supRef
            );
            if (!matchedSup) missingSuppliers.add(rawSup || "(vacío)");
            return {
              sku_primary: cols[0] || "",
              primary_barcode: cols[1] || "",
              description: cols[2] || "",
              presentation: cols[3] || "Pieza",
              reception_presentation: cols[4] || "",
              pack_qty: safeNum(cols[5], 1) || 1,
              category: cols[6] || "General",
              raw_supplier: rawSup,
              primary_supplier_id: matchedSup ? matchedSup.id : "",
              last_unit_cost: safeNum(cols[8], 0),
              initial_stock: safeNum(cols[9], 0),
              min_stock: safeNum(cols[10], 0),
              iva_rate: normIva(cols[11]),
              ieps_type: normIepsType(cols[12]),
              ieps_value: safeNum(cols[13], 0),
              sale_price: safeNum(cols[14], 0),
            };
          });
          renderRows();
          if (missingSuppliers.size > 0) {
            showToast(
              `Proveedor(es) no registrado(s): ${Array.from(missingSuppliers).join(", ")}. Regístralos primero o corrígelos antes de guardar.`,
              "error"
            );
          } else {
            showToast(`${draftRows.length} fila(s) cargadas para edición`, "info");
          }
        };

        document.getElementById("bm-save-btn").onclick = async () => {
          if (!draftRows.length) {
            showToast("Agrega o carga al menos un artículo", "error");
            return;
          }
          const seenSkus = new Set();
          for (let i = 0; i < draftRows.length; i++) {
            const sku = draftRows[i].sku_primary.trim().toUpperCase();
            if (!sku) {
              showToast(`Error en fila ${i + 1}: el SKU es obligatorio.`, "error");
              return;
            }
            if (seenSkus.has(sku)) {
              showToast(`SKU duplicado dentro del archivo en fila ${i + 1}: '${sku}'. Elimina o corrige el duplicado antes de guardar.`, "error");
              return;
            }
            seenSkus.add(sku);
          }
          const invalidRow = draftRows.findIndex((r) => !r.primary_supplier_id);
          if (invalidRow !== -1) {
            showToast(
              `Error en fila ${invalidRow + 1}: el proveedor '${draftRows[invalidRow].raw_supplier || ""}' no está registrado. No se permite guardar.`,
              "error"
            );
            return;
          }
          try {
            const items = draftRows.map((r) => ({
              sku_primary: r.sku_primary.trim(),
              primary_barcode: r.primary_barcode.trim() || null,
              description: r.description.trim(),
              presentation: r.presentation.trim() || "Pieza",
              reception_presentation: (r.reception_presentation || "").trim(),
              pack_qty: Number(r.pack_qty || 1),
              category: r.category.trim() || "General",
              primary_supplier_id: Number(r.primary_supplier_id),
              last_unit_cost: Number(r.last_unit_cost || 0),
              initial_stock: Number(r.initial_stock || 0),
              min_stock: Number(r.min_stock || 0),
              iva_rate: Number(r.iva_rate),
              ieps_type: r.ieps_type || "NONE",
              ieps_value: Number(r.ieps_value || 0),
              sale_price: Number(r.sale_price || 0),
            }));
            const res = await api("/api/products/bulk-create", { method: "POST", body: { items } });
            showToast(`Se cargaron ${res.created_count} artículos correctamente`, "success");
            close();
            await loadAll();
          } catch (err) {
            showToast(err.message, "error");
          }
        };

        renderRows();
      }
    );
  }

  function showSupplierModal() {
    openModal(
      "Nuevo Proveedor",
      `
      <div class="form-row">
        <div class="field"><label>Código *</label><input class="input" id="sup-code" placeholder="PROV-005" /></div>
        <div class="field"><label>Razón Social *</label><input class="input" id="sup-name" /></div>
      </div>
      <div class="form-row">
        <div class="field"><label>RFC</label><input class="input" id="sup-rfc" /></div>
        <div class="field"><label>Contacto</label><input class="input" id="sup-contact" /></div>
      </div>
      <div class="form-row">
        <div class="field"><label>Teléfono</label><input class="input" id="sup-phone" /></div>
        <div class="field"><label>Email</label><input class="input" id="sup-email" /></div>
        <div class="field"><label>Días Crédito</label><input class="input" id="sup-terms" type="number" value="15" /></div>
      </div>
      <div class="flex-gap" style="justify-content:flex-end; margin-top:12px;">
        <button class="btn btn-primary" id="save-sup-btn">Guardar Proveedor</button>
      </div>
      `,
      (close) => {
        document.getElementById("save-sup-btn").onclick = async () => {
          try {
            await api("/api/suppliers", {
              method: "POST",
              body: {
                code: document.getElementById("sup-code").value.trim(),
                business_name: document.getElementById("sup-name").value.trim(),
                rfc: document.getElementById("sup-rfc").value.trim(),
                contact_name: document.getElementById("sup-contact").value.trim(),
                phone: document.getElementById("sup-phone").value.trim(),
                email: document.getElementById("sup-email").value.trim(),
                payment_terms_days: Number(document.getElementById("sup-terms").value || 0),
              },
            });
            showToast("Proveedor registrado", "success");
            close();
            await loadAll();
          } catch (err) {
            showToast(err.message, "error");
          }
        };
      }
    );
  }

  function showBulkUploadModal() {
    let draftRows = [];
    const defaultSupId = suppliers[0]?.id || "";

    openModal(
      "Carga Masiva de Códigos / Artículos (Excel / CSV)",
      `
      <div class="alert alert-info" style="margin-bottom:10px;">
        El orden de columnas es idéntico al alta manual:
        <strong>SKU, Código de Barras, Descripción, Presentación, Presentación Recibo, Piezas por Caja, Categoría, Proveedor (Código/ID/Nombre), Costo Inicial, Existencia Inicial, Stock Mínimo, IVA, Tipo IEPS, Valor IEPS, PVP</strong>.
      </div>
      <div class="flex-gap" style="margin-bottom:12px;">
        <button class="btn btn-secondary btn-sm" id="bm-dl-tpl">Descargar Plantilla Excel (CSV)</button>
        <input type="file" id="bm-file" accept=".csv,text/csv" class="input" style="max-width:300px;" />
        <button class="btn btn-secondary btn-sm" id="bm-add-row">+ Agregar Fila Manual</button>
      </div>
      <div class="table-wrap" style="max-height:360px; overflow:auto;">
        <table>
          <thead>
            <tr>
              <th>SKU *</th>
              <th>Cód. Barras</th>
              <th>Descripción *</th>
              <th>Presentación *</th>
              <th>Pres. Recibo</th>
              <th class="num">Pzas/Caja</th>
              <th>Categoría</th>
              <th>Proveedor *</th>
              <th class="num">Costo</th>
              <th class="num">Exist. Ini.</th>
              <th class="num">Min.</th>
              <th>IVA</th>
              <th>IEPS</th>
              <th class="num">Val. IEPS</th>
              <th class="num">PVP *</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="bm-tbody"></tbody>
        </table>
      </div>
      <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
        <button class="btn btn-primary" id="bm-save-btn">Guardar Carga Masiva</button>
      </div>
      `,
      (close) => {
        const renderRows = () => {
          const tb = document.getElementById("bm-tbody");
          if (!draftRows.length) {
            tb.innerHTML = `<tr><td colspan="14" class="muted" style="text-align:center; padding:14px;">Sube un archivo CSV o agrega filas manualmente para editarlas antes de guardar.</td></tr>`;
            return;
          }
          tb.innerHTML = draftRows
            .map(
              (r, i) => `
            <tr data-idx="${i}">
              <td><input class="input bm-inp" data-k="sku_primary" value="${esc(r.sku_primary)}" style="width:95px;" /></td>
              <td><input class="input bm-inp" data-k="primary_barcode" value="${esc(r.primary_barcode)}" style="width:110px;" /></td>
              <td><input class="input bm-inp" data-k="description" value="${esc(r.description)}" style="width:160px;" /></td>
              <td><input class="input bm-inp" data-k="presentation" value="${esc(r.presentation)}" style="width:90px;" /></td>
              <td><input class="input bm-inp" data-k="reception_presentation" value="${esc(r.reception_presentation || "")}" style="width:90px;" /></td>
              <td><input class="input bm-inp" data-k="pack_qty" type="number" step="0.001" min="1" value="${r.pack_qty || 1}" style="width:70px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="category" value="${esc(r.category)}" style="width:90px;" /></td>
              <td>
                <select class="input bm-inp" data-k="primary_supplier_id" style="width:140px; ${!r.primary_supplier_id ? "border-color:var(--danger);" : ""}">
                  ${!r.primary_supplier_id ? `<option value="" selected>— No registrado: ${esc(r.raw_supplier || "")} —</option>` : ""}
                  ${suppliers.map((s) => `<option value="${s.id}" ${Number(r.primary_supplier_id) === s.id ? "selected" : ""}>${esc(s.code)} - ${esc(s.business_name)}</option>`).join("")}
                </select>
              </td>
              <td><input class="input bm-inp" data-k="last_unit_cost" type="number" step="0.0001" value="${r.last_unit_cost}" style="width:80px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="initial_stock" type="number" step="0.001" value="${r.initial_stock}" style="width:75px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="min_stock" type="number" step="0.001" value="${r.min_stock}" style="width:70px; text-align:right;" /></td>
              <td>
                <select class="input bm-inp" data-k="iva_rate" style="width:75px;">
                  <option value="0" ${Number(r.iva_rate) === 0 ? "selected" : ""}>0%</option>
                  <option value="0.08" ${Number(r.iva_rate) === 0.08 ? "selected" : ""}>8%</option>
                  <option value="0.16" ${Number(r.iva_rate) === 0.16 ? "selected" : ""}>16%</option>
                </select>
              </td>
              <td>
                <select class="input bm-inp" data-k="ieps_type" style="width:85px;">
                  <option value="NONE" ${r.ieps_type === "NONE" ? "selected" : ""}>NONE</option>
                  <option value="RATE" ${r.ieps_type === "RATE" ? "selected" : ""}>RATE</option>
                  <option value="QUOTA" ${r.ieps_type === "QUOTA" ? "selected" : ""}>QUOTA</option>
                </select>
              </td>
              <td><input class="input bm-inp" data-k="ieps_value" type="number" step="0.0001" value="${r.ieps_value}" style="width:75px; text-align:right;" /></td>
              <td><input class="input bm-inp" data-k="sale_price" type="number" step="0.01" value="${r.sale_price}" style="width:80px; text-align:right;" /></td>
              <td><button class="btn btn-danger btn-sm bm-del" data-idx="${i}">✕</button></td>
            </tr>`
            )
            .join("");

          tb.querySelectorAll(".bm-inp").forEach((el) => {
            el.onchange = () => {
              const idx = Number(el.closest("tr").dataset.idx);
              draftRows[idx][el.dataset.k] = el.value;
            };
          });
          tb.querySelectorAll(".bm-del").forEach((btn) => {
            btn.onclick = () => {
              draftRows.splice(Number(btn.dataset.idx), 1);
              renderRows();
            };
          });
        };

        document.getElementById("bm-dl-tpl").onclick = () => {
          const header = ["SKU", "Codigo_Barras", "Descripcion", "Presentacion", "Presentacion_Recibo", "Piezas_por_Caja", "Categoria", "Proveedor_Codigo_o_ID", "Costo_Inicial", "Existencia_Inicial", "Stock_Minimo", "IVA", "Tipo_IEPS", "Valor_IEPS", "PVP"];
          const sample = ["ART-001", "750100000001", "Producto Ejemplo 500 GR", "500 GR", "Caja", "12", "Abarrotes", suppliers[0]?.code || "1", "10.0000", "20", "5", "0.16", "NONE", "0", "18.00"];
          const csv = "\uFEFF" + [header.join(","), sample.join(",")].join("\r\n");
          const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "plantilla_carga_codigos.csv";
          a.click();
          URL.revokeObjectURL(url);
        };

        document.getElementById("bm-add-row").onclick = () => {
          draftRows.push({
            sku_primary: "",
            primary_barcode: "",
            description: "",
            presentation: "Pieza",
            reception_presentation: "",
            pack_qty: 1,
            category: "General",
            primary_supplier_id: defaultSupId,
            last_unit_cost: 0,
            initial_stock: 0,
            min_stock: 5,
            iva_rate: 0.16,
            ieps_type: "NONE",
            ieps_value: 0,
            sale_price: 0,
          });
          renderRows();
        };

        const parseCsvLine = (line, delim) => {
          const out = [];
          let cur = "";
          let inQuotes = false;
          for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
              if (inQuotes && line[i + 1] === '"') {
                cur += '"';
                i++;
              } else {
                inQuotes = !inQuotes;
              }
            } else if (ch === delim && !inQuotes) {
              out.push(cur.trim());
              cur = "";
            } else {
              cur += ch;
            }
          }
          out.push(cur.trim());
          return out;
        };

        const safeNum = (v, fallback = 0) => {
          const n = Number(String(v ?? "").replace(/[$,\s]/g, ""));
          return Number.isFinite(n) ? n : fallback;
        };

        const normIva = (v) => {
          const n = safeNum(String(v ?? "").replace("%", ""), 0.16);
          if (n > 1) return Math.min(1, n / 100);
          return n >= 0 ? n : 0;
        };

        const normIepsType = (v) => {
          const t = String(v ?? "NONE").trim().toUpperCase();
          return ["NONE", "RATE", "QUOTA"].includes(t) ? t : "NONE";
        };

        document.getElementById("bm-file").onchange = async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const text = await file.text();
          const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
          if (lines.length < 2) {
            showToast("El archivo CSV no contiene filas de datos", "error");
            return;
          }
          const normStr = (v) =>
            String(v ?? "")
              .trim()
              .toUpperCase()
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "");

          const delim = lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
          const missingSuppliers = new Set();
          draftRows = lines.slice(1).map((line) => {
            const cols = parseCsvLine(line, delim);
            const rawSup = (cols[7] || "").trim();
            const supRef = normStr(rawSup);
            const matchedSup = suppliers.find(
              (s) =>
                normStr(s.code) === supRef ||
                String(s.id) === rawSup ||
                normStr(s.business_name) === supRef
            );
            if (!matchedSup) missingSuppliers.add(rawSup || "(vacío)");
            return {
              sku_primary: cols[0] || "",
              primary_barcode: cols[1] || "",
              description: cols[2] || "",
              presentation: cols[3] || "Pieza",
              reception_presentation: cols[4] || "",
              pack_qty: safeNum(cols[5], 1) || 1,
              category: cols[6] || "General",
              raw_supplier: rawSup,
              primary_supplier_id: matchedSup ? matchedSup.id : "",
              last_unit_cost: safeNum(cols[8], 0),
              initial_stock: safeNum(cols[9], 0),
              min_stock: safeNum(cols[10], 0),
              iva_rate: normIva(cols[11]),
              ieps_type: normIepsType(cols[12]),
              ieps_value: safeNum(cols[13], 0),
              sale_price: safeNum(cols[14], 0),
            };
          });
          renderRows();
          if (missingSuppliers.size > 0) {
            showToast(
              `Proveedor(es) no registrado(s): ${Array.from(missingSuppliers).join(", ")}. Regístralos primero o corrígelos antes de guardar.`,
              "error"
            );
          } else {
            showToast(`${draftRows.length} fila(s) cargadas para edición`, "info");
          }
        };

        document.getElementById("bm-save-btn").onclick = async () => {
          if (!draftRows.length) {
            showToast("Agrega o carga al menos un artículo", "error");
            return;
          }
          const seenSkus = new Set();
          for (let i = 0; i < draftRows.length; i++) {
            const sku = draftRows[i].sku_primary.trim().toUpperCase();
            if (!sku) {
              showToast(`Error en fila ${i + 1}: el SKU es obligatorio.`, "error");
              return;
            }
            if (seenSkus.has(sku)) {
              showToast(`SKU duplicado dentro del archivo en fila ${i + 1}: '${sku}'. Elimina o corrige el duplicado antes de guardar.`, "error");
              return;
            }
            seenSkus.add(sku);
          }
          const invalidRow = draftRows.findIndex((r) => !r.primary_supplier_id);
          if (invalidRow !== -1) {
            showToast(
              `Error en fila ${invalidRow + 1}: el proveedor '${draftRows[invalidRow].raw_supplier || ""}' no está registrado. No se permite guardar.`,
              "error"
            );
            return;
          }
          try {
            const items = draftRows.map((r) => ({
              sku_primary: r.sku_primary.trim(),
              primary_barcode: r.primary_barcode.trim() || null,
              description: r.description.trim(),
              presentation: r.presentation.trim() || "Pieza",
              reception_presentation: (r.reception_presentation || "").trim(),
              pack_qty: Number(r.pack_qty || 1),
              category: r.category.trim() || "General",
              primary_supplier_id: Number(r.primary_supplier_id),
              last_unit_cost: Number(r.last_unit_cost || 0),
              initial_stock: Number(r.initial_stock || 0),
              min_stock: Number(r.min_stock || 0),
              iva_rate: Number(r.iva_rate),
              ieps_type: r.ieps_type || "NONE",
              ieps_value: Number(r.ieps_value || 0),
              sale_price: Number(r.sale_price || 0),
            }));
            const res = await api("/api/products/bulk-create", { method: "POST", body: { items } });
            showToast(`Se cargaron ${res.created_count} artículos correctamente`, "success");
            close();
            await loadAll();
          } catch (err) {
            showToast(err.message, "error");
          }
        };

        renderRows();
      }
    );
  }

  function draw() {
    const filtered = products.filter((p) => {
      if (!filterQ) return true;
      const q = filterQ.toLowerCase();
      return (
        p.sku_primary.toLowerCase().includes(q) ||
        (p.primary_barcode || "").toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.codes.some((c) => c.is_active && c.code.toLowerCase().includes(q))
      );
    });

    container.innerHTML = `
      <div class="tabs">
        <button class="tab-btn ${activeTab === "productos" ? "active" : ""}" data-tab="productos">Catálogo de Mercancías</button>
        ${canWritePrices ? `<button class="tab-btn ${activeTab === "precios" ? "active" : ""}" data-tab="precios">Carga Masiva de Precios</button>` : ""}
        <button class="tab-btn ${activeTab === "proveedores" ? "active" : ""}" data-tab="proveedores">Proveedores</button>
        ${canWriteCodes ? `<button class="tab-btn ${activeTab === "eliminados" ? "active" : ""}" data-tab="eliminados">Historial de Códigos Eliminados (${deletedCodes.length})</button>` : ""}
      </div>
      <div id="cat-body"></div>
    `;

    container.querySelectorAll(".tab-btn").forEach((b) => {
      b.onclick = () => {
        activeTab = b.dataset.tab;
        draw();
      };
    });

    const body = document.getElementById("cat-body");
    if (activeTab === "productos") {
      body.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Artículos, Codificación Múltiple, Impuestos y Márgenes</h3>
            <div class="flex-gap">
              <input class="input" id="cat-filter" placeholder="Filtrar por código o descripción..." value="${esc(filterQ)}" style="width:240px;" />
              ${canWriteCatalog ? `<button class="btn btn-secondary" id="bulk-prod-btn">Carga Masiva (Excel/CSV)</button><button class="btn btn-primary" id="new-prod-btn">+ Nuevo Artículo</button>` : ""}
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU / Códigos</th>
                  <th>Descripción y Proveedor</th>
                  <th class="num">Exist.</th>
                  <th class="num">Costo Prom.</th>
                  <th class="num">Base</th>
                  <th class="num">IEPS</th>
                  <th class="num">IVA</th>
                  <th class="num">PVP</th>
                  <th class="num">Margen</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                ${filtered
                  .map(
                    (p) => `
                  <tr>
                    <td>
                      <span class="code-chip">${esc(p.sku_primary)}</span>
                      ${p.primary_barcode ? `<span class="code-chip">${esc(p.primary_barcode)}</span>` : ""}
                      <div class="muted" style="font-size:11px;">${p.codes.filter((c) => c.is_active).length} código(s) activo(s)</div>
                    </td>
                    <td>
                      <strong>${esc(p.description)}</strong>
                      <div class="muted" style="font-size:11.5px;">${esc(p.presentation)}${p.pack_qty > 1 ? ` · Empaque: ${num(p.pack_qty)} pzas` : ""}${p.reception_presentation ? ` (${esc(p.reception_presentation)})` : ""} · Prov: ${esc(p.primary_supplier_name)}</div>
                    </td>
                    <td class="num"><strong>${num(p.current_stock)}</strong></td>
                    <td class="num">${money(p.avg_cost, 4)}</td>
                    <td class="num">${money(p.tax_breakdown.unit_subtotal_base)}</td>
                    <td class="num" style="font-size:11.5px;">
                      ${money(p.tax_breakdown.unit_ieps)}
                      <div class="muted">${iepsLabel(p.ieps_type, p.ieps_value)}</div>
                    </td>
                    <td class="num">${money(p.tax_breakdown.unit_iva)} (${(p.iva_rate * 100).toFixed(0)}%)</td>
                    <td class="num"><strong>${money(p.sale_price)}</strong></td>
                    <td class="num" style="color:var(--success)">${money(p.tax_breakdown.unit_margin_amount)}</td>
                    <td>
                      <div class="flex-gap">
                        <button class="btn btn-secondary btn-sm codes-btn" data-id="${p.id}">Códigos</button>
                        ${canWriteCatalog ? `<button class="btn btn-secondary btn-sm edit-prod-btn" data-id="${p.id}">Editar</button>` : ""}
                        ${canWriteCatalog ? `<button class="btn btn-danger btn-sm del-prod-btn" data-id="${p.id}">Eliminar</button>` : ""}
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

      document.getElementById("cat-filter").oninput = (e) => {
        filterQ = e.target.value;
        draw();
      };
      const newBtn = document.getElementById("new-prod-btn");
      if (newBtn) newBtn.onclick = () => showProductModal(null);
      const bulkBtn = document.getElementById("bulk-prod-btn");
      if (bulkBtn) bulkBtn.onclick = () => showBulkUploadModal();

      body.querySelectorAll(".edit-prod-btn").forEach((b) => {
        b.onclick = () => {
          const p = products.find((x) => x.id === Number(b.dataset.id));
          if (p) showProductModal(p);
        };
      });
      body.querySelectorAll(".codes-btn").forEach((b) => {
        b.onclick = () => {
          const p = products.find((x) => x.id === Number(b.dataset.id));
          if (p) showCodesModal(p);
        };
      });
      body.querySelectorAll(".del-prod-btn").forEach((b) => {
        b.onclick = () => {
          const p = products.find((x) => x.id === Number(b.dataset.id));
          if (!p) return;
          openModal(
            `Eliminar SKU Completo — ${esc(p.sku_primary)}`,
            `
            <div class="alert alert-warn" style="margin-bottom:12px;">
              Se dará de baja el artículo <strong>${esc(p.description)}</strong> junto con sus códigos activos, conservando el historial en Kárdex y en <strong>Historial de Códigos Eliminados</strong>.
            </div>
            <div class="field">
              <label>Motivo de eliminación (opcional)</label>
              <input class="input" id="del-prod-reason" placeholder="Ej. Artículo descontinuado / SKU duplicado" maxlength="200" />
            </div>
            <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
              <button class="btn btn-danger" id="del-prod-confirm">Eliminar SKU</button>
            </div>
            `,
            (close) => {
              document.getElementById("del-prod-confirm").onclick = async () => {
                const reason = (document.getElementById("del-prod-reason").value || "").trim();
                const qs = reason ? `?reason=${encodeURIComponent(reason)}` : "";
                try {
                  await api(`/api/products/${p.id}${qs}`, { method: "DELETE" });
                  showToast(`SKU ${p.sku_primary} eliminado y registrado en el historial`, "success");
                  close();
                  await loadAll();
                } catch (err) {
                  showToast(err.message, "error");
                }
              };
            }
          );
        };
      });
    } else if (activeTab === "precios") {
      body.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Actualización Masiva de Precios e Impuestos</h3>
          </div>
          <p class="muted" style="margin-top:0;">
            Modifica los precios de venta o tasas de IVA directamente en la tabla y guarda toda la lista en una sola transacción ACID con bitácora de cambios.
          </p>
          <div class="field" style="max-width:460px; margin-bottom:12px;">
            <label>Motivo de actualización</label>
            <input class="input" id="bulk-reason" value="Actualización de lista de precios" />
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Artículo</th>
                  <th class="num">Costo Prom.</th>
                  <th class="num">PVP Actual</th>
                  <th class="num">Nuevo PVP ($)</th>
                  <th class="num">IVA</th>
                </tr>
              </thead>
              <tbody>
                ${products
                  .map(
                    (p) => `
                  <tr>
                    <td class="mono">${esc(p.sku_primary)}</td>
                    <td>${esc(p.description)}</td>
                    <td class="num">${money(p.avg_cost, 4)}</td>
                    <td class="num">${money(p.sale_price)}</td>
                    <td class="num">
                      <input class="input bulk-pvp" data-id="${p.id}" data-orig="${p.sale_price}" type="number" step="0.01" value="${p.sale_price}" style="width:110px; text-align:right;" />
                    </td>
                    <td class="num">
                      <select class="input bulk-iva" data-id="${p.id}" style="width:95px;">
                        <option value="0" ${Number(p.iva_rate) === 0 ? "selected" : ""}>0%</option>
                        <option value="0.08" ${Number(p.iva_rate) === 0.08 ? "selected" : ""}>8%</option>
                        <option value="0.16" ${Number(p.iva_rate) === 0.16 ? "selected" : ""}>16%</option>
                      </select>
                    </td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
          <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
            <button class="btn btn-primary" id="save-bulk-btn">Aplicar Carga Masiva</button>
          </div>
        </div>
      `;

      document.getElementById("save-bulk-btn").onclick = async () => {
        const reason = document.getElementById("bulk-reason").value.trim() || "Carga masiva";
        const items = [];
        document.querySelectorAll(".bulk-pvp").forEach((inp) => {
          const id = Number(inp.dataset.id);
          const ivaSel = document.querySelector(`.bulk-iva[data-id="${id}"]`);
          const prod = products.find((x) => x.id === id);
          const newPvp = Number(inp.value);
          const newIva = Number(ivaSel.value);
          if (newPvp !== Number(prod.sale_price) || newIva !== Number(prod.iva_rate)) {
            items.push({ product_id: id, sale_price: newPvp, iva_rate: newIva });
          }
        });
        if (!items.length) {
          showToast("No hay cambios de precio o IVA por aplicar", "info");
          return;
        }
        try {
          const res = await api("/api/products/bulk-prices", {
            method: "POST",
            body: { reason, items },
          });
          showToast(`Se actualizaron ${res.updated_count} artículos en una transacción`, "success");
          await loadAll();
        } catch (err) {
          showToast(err.message, "error");
        }
      };
    } else if (activeTab === "eliminados" && canWriteCodes) {
      const filteredDel = deletedCodes.filter((d) => {
        if (deletedFilterType && d.code_type !== deletedFilterType) return false;
        if (!deletedFilterQ) return true;
        const q = deletedFilterQ.toLowerCase();
        return (
          d.deleted_code.toLowerCase().includes(q) ||
          d.product_sku.toLowerCase().includes(q) ||
          d.product_description.toLowerCase().includes(q) ||
          (d.reason || "").toLowerCase().includes(q) ||
          (d.deleted_by_name || "").toLowerCase().includes(q)
        );
      });

      body.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Historial Aparte de Códigos Eliminados</h3>
              <div class="muted" style="font-size:12px;">Registro independiente de auditoría con fecha, motivo y usuario que eliminó el código.</div>
            </div>
            <div class="flex-gap">
              <input class="input" id="del-codes-filter" placeholder="Buscar código, SKU, artículo, motivo..." value="${esc(deletedFilterQ)}" style="width:260px;" />
              <select class="input" id="del-codes-type" style="width:165px;">
                <option value="">Todos los tipos</option>
                <option value="INTERNAL" ${deletedFilterType === "INTERNAL" ? "selected" : ""}>INTERNAL</option>
                <option value="BARCODE" ${deletedFilterType === "BARCODE" ? "selected" : ""}>BARCODE</option>
                <option value="SUPPLIER" ${deletedFilterType === "SUPPLIER" ? "selected" : ""}>SUPPLIER</option>
              </select>
              <button class="btn btn-secondary btn-sm" id="del-codes-refresh">Actualizar</button>
            </div>
          </div>
          ${
            deletedCodesError
              ? `<div class="alert alert-warn" style="margin-bottom:12px;">No se pudo consultar el historial (${esc(deletedCodesError)}). Si el servidor ya estaba encendido antes de la actualización, reinicia <code>run.py</code> para activar la nueva ruta <code>/api/deleted-codes</code>.</div>`
              : ""
          }
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Fecha / Hora</th>
                  <th>Código Eliminado</th>
                  <th>Tipo</th>
                  <th>Artículo</th>
                  <th>Proveedor</th>
                  <th>Notas del Código</th>
                  <th>Motivo de Eliminación</th>
                  <th>Eliminado por</th>
                </tr>
              </thead>
              <tbody>
                ${
                  filteredDel.length
                    ? filteredDel
                        .map(
                          (d) => `
                  <tr>
                    <td>${fmtDate(d.deleted_at)}</td>
                    <td class="mono">
                      <span class="code-chip">${esc(d.deleted_code)}</span>
                      ${d.was_primary ? `<span class="badge badge-amber">Era principal</span>` : ""}
                    </td>
                    <td>
                      <span class="badge ${d.code_type === "INTERNAL" ? "badge-blue" : d.code_type === "BARCODE" ? "badge-slate" : "badge-amber"}">${esc(d.code_type)}</span>
                    </td>
                    <td>
                      <strong>${esc(d.product_description)}</strong>
                      <div class="muted mono" style="font-size:11.5px;">SKU: ${esc(d.product_sku)}</div>
                    </td>
                    <td>${esc(d.supplier_name || "—")}</td>
                    <td style="font-size:12px;">${esc(d.notes || "—")}</td>
                    <td style="font-size:12.5px;">${esc(d.reason)}</td>
                    <td>${esc(d.deleted_by_name)}</td>
                  </tr>`
                        )
                        .join("")
                    : `<tr><td colspan="8" class="muted" style="text-align:center; padding:18px;">No hay códigos eliminados registrados en el historial.</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </div>
      `;

      const delFilterInp = document.getElementById("del-codes-filter");
      delFilterInp.oninput = (e) => {
        const pos = e.target.selectionStart;
        deletedFilterQ = e.target.value;
        draw();
        const nextInp = document.getElementById("del-codes-filter");
        if (nextInp) {
          nextInp.focus();
          nextInp.setSelectionRange(pos, pos);
        }
      };
      document.getElementById("del-codes-type").onchange = (e) => {
        deletedFilterType = e.target.value;
        draw();
      };
      document.getElementById("del-codes-refresh").onclick = async () => {
        await loadAll();
        showToast("Historial actualizado", "info");
      };
    } else {
      const actionBadge = (t) => {
        const map = {
          SUSPENDED: ["Suspendido", "badge-amber"],
          DEACTIVATED: ["Dado de baja", "badge-slate"],
          DELETED: ["Eliminado", "badge-red"],
          REACTIVATED: ["Reactivado", "badge-green"],
        };
        const [lbl, cls] = map[t] || [t, "badge-slate"];
        return `<span class="badge ${cls}">${lbl}</span>`;
      };

      const openSupplierActionModal = (sup, mode) => {
        const titles = {
          suspend: `Suspender Proveedor — ${esc(sup.business_name)}`,
          deactivate: `Dar de Baja Proveedor — ${esc(sup.business_name)}`,
          reactivate: `Reactivar Proveedor — ${esc(sup.business_name)}`,
          delete: `Eliminar Proveedor — ${esc(sup.business_name)}`,
        };
        const btnLabels = {
          suspend: "Confirmar Suspensión",
          deactivate: "Confirmar Baja",
          reactivate: "Confirmar Reactivación",
          delete: "Eliminar Definitivamente",
        };
        openModal(
          titles[mode],
          `
          <div class="alert ${mode === "delete" ? "alert-warn" : "alert-info"}" style="margin-bottom:12px;">
            ${
              mode === "delete"
                ? "Si el proveedor no tiene artículos, códigos, pedidos ni recepciones asociadas se eliminará del directorio y quedará registrado en el historial."
                : "Esta acción actualizará el estatus del proveedor y quedará registrada en el historial de proveedores."
            }
          </div>
          <div class="field">
            <label>Motivo / Observación (opcional)</label>
            <input class="input" id="sup-action-reason" placeholder="Ej. Incumplimiento de entrega, cambio de razón social, duplicado..." maxlength="200" />
          </div>
          <div class="flex-gap" style="justify-content:flex-end; margin-top:14px;">
            <button class="btn ${mode === "delete" ? "btn-danger" : "btn-primary"}" id="sup-action-confirm">${btnLabels[mode]}</button>
          </div>
          `,
          (close) => {
            document.getElementById("sup-action-confirm").onclick = async () => {
              const reason = (document.getElementById("sup-action-reason").value || "").trim();
              try {
                if (mode === "delete") {
                  const qs = reason ? `?reason=${encodeURIComponent(reason)}` : "";
                  await api(`/api/suppliers/${sup.id}${qs}`, { method: "DELETE" });
                  showToast("Proveedor eliminado y registrado en el historial", "success");
                } else {
                  await api(`/api/suppliers/${sup.id}/${mode}`, {
                    method: "POST",
                    body: { reason },
                  });
                  showToast("Estatus de proveedor actualizado y registrado en el historial", "success");
                }
                close();
                await loadAll();
              } catch (err) {
                showToast(err.message, "error");
              }
            };
          }
        );
      };

      body.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Directorio de Proveedores</h3>
            ${canWriteSuppliers ? `<button class="btn btn-primary" id="new-sup-btn">+ Nuevo Proveedor</button>` : ""}
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Razón Social</th>
                  <th>RFC</th>
                  <th>Contacto</th>
                  <th>Teléfono / Email</th>
                  <th class="num">Crédito</th>
                  <th>Estatus</th>
                  ${canWriteSuppliers ? `<th>Acciones</th>` : ""}
                </tr>
              </thead>
              <tbody>
                ${suppliers
                  .map(
                    (s) => `
                  <tr>
                    <td class="mono"><strong>${esc(s.code)}</strong></td>
                    <td>${esc(s.business_name)}</td>
                    <td class="mono">${esc(s.rfc)}</td>
                    <td>${esc(s.contact_name)}</td>
                    <td>${esc(s.phone)}<div class="muted" style="font-size:11.5px;">${esc(s.email)}</div></td>
                    <td class="num">${s.payment_terms_days} días</td>
                    <td>${s.is_active ? `<span class="badge badge-green">Activo</span>` : `<span class="badge badge-red">Inactivo / Susp.</span>`}</td>
                    ${
                      canWriteSuppliers
                        ? `
                      <td>
                        <div class="flex-gap">
                          ${
                            s.is_active
                              ? `
                            <button class="btn btn-secondary btn-sm sup-act-btn" data-id="${s.id}" data-mode="suspend">Suspender</button>
                            <button class="btn btn-secondary btn-sm sup-act-btn" data-id="${s.id}" data-mode="deactivate">Dar de baja</button>
                          `
                              : `<button class="btn btn-primary btn-sm sup-act-btn" data-id="${s.id}" data-mode="reactivate">Reactivar</button>`
                          }
                          <button class="btn btn-danger btn-sm sup-act-btn" data-id="${s.id}" data-mode="delete">Eliminar</button>
                        </div>
                      </td>
                    `
                        : ""
                    }
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>

        ${
          canWriteSuppliers
            ? `
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">Historial de Proveedores (Bajas, Suspensiones y Eliminaciones)</h3>
                <div class="muted" style="font-size:12px;">Bitácora de cambios de estatus y eliminaciones realizadas por Gerencia de Compras.</div>
              </div>
              <span class="badge badge-slate">${supplierHistory.length} registro(s)</span>
            </div>
            ${
              supplierHistoryError
                ? `<div class="alert alert-warn" style="margin-bottom:12px;">No se pudo consultar el historial de proveedores (${esc(supplierHistoryError)}). Reinicia <code>run.py</code> si el servidor estaba encendido antes de la actualización.</div>`
                : ""
            }
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Fecha / Hora</th>
                    <th>Acción</th>
                    <th>Código</th>
                    <th>Razón Social</th>
                    <th>RFC</th>
                    <th>Motivo</th>
                    <th>Realizado por</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    supplierHistory.length
                      ? supplierHistory
                          .map(
                            (h) => `
                    <tr>
                      <td>${fmtDate(h.performed_at)}</td>
                      <td>${actionBadge(h.action_type)}</td>
                      <td class="mono"><strong>${esc(h.supplier_code)}</strong></td>
                      <td>${esc(h.business_name)}</td>
                      <td class="mono">${esc(h.rfc || "—")}</td>
                      <td style="font-size:12.5px;">${esc(h.reason)}</td>
                      <td>${esc(h.performed_by_name)}</td>
                    </tr>`
                          )
                          .join("")
                      : `<tr><td colspan="7" class="muted" style="text-align:center; padding:16px;">No hay movimientos registrados en el historial de proveedores.</td></tr>`
                  }
                </tbody>
              </table>
            </div>
          </div>
        `
            : ""
        }
      `;
      const ns = document.getElementById("new-sup-btn");
      if (ns) ns.onclick = showSupplierModal;
      body.querySelectorAll(".sup-act-btn").forEach((btn) => {
        btn.onclick = () => {
          const sup = suppliers.find((x) => x.id === Number(btn.dataset.id));
          if (sup) openSupplierActionModal(sup, btn.dataset.mode);
        };
      });
    }
  }

  await loadAll();
}

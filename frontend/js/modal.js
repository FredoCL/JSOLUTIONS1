export function openModal(title, bodyHtml, onMount = null) {
  const root = document.getElementById("modal-root");
  root.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 style="margin:0; font-size:16px;">${title}</h3>
          <button class="btn btn-secondary btn-sm" id="modal-close-btn">Cerrar</button>
        </div>
        <div id="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;
  const close = () => {
    root.innerHTML = "";
  };
  document.getElementById("modal-close-btn").onclick = close;
  document.getElementById("modal-backdrop").onclick = (e) => {
    if (e.target.id === "modal-backdrop") close();
  };
  if (onMount) onMount(close);
  return close;
}

export function closeModal() {
  const root = document.getElementById("modal-root");
  if (root) root.innerHTML = "";
}

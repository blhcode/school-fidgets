let confirmOpen = false;

function askConfirm({ title, message, confirmLabel = "Yes", cancelLabel = "Cancel" } = {}) {
  if (confirmOpen) return Promise.resolve(false);
  confirmOpen = true;
  return new Promise((resolve) => {
    let overlay = document.getElementById("confirm-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "confirm-overlay";
      overlay.className = "confirm-overlay";
      overlay.hidden = true;
      overlay.innerHTML = `
        <div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          <h2 id="confirm-title"></h2>
          <p id="confirm-message"></p>
          <div class="confirm-actions">
            <button type="button" class="secondary" id="confirm-cancel"></button>
            <button type="button" id="confirm-ok"></button>
          </div>
        </div>
      `;
      document.body.append(overlay);
    }

    const titleEl = overlay.querySelector("#confirm-title");
    const messageEl = overlay.querySelector("#confirm-message");
    const cancelBtn = overlay.querySelector("#confirm-cancel");
    const okBtn = overlay.querySelector("#confirm-ok");
    titleEl.textContent = title || "Are you sure?";
    messageEl.textContent = message || "";
    cancelBtn.textContent = cancelLabel;
    okBtn.textContent = confirmLabel;

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      confirmOpen = false;
      overlay.hidden = true;
      overlay.classList.remove("is-ready");
      document.removeEventListener("keydown", onKey);
      overlay.removeEventListener("click", onOverlayClick);
      cancelBtn.removeEventListener("click", onCancel);
      okBtn.removeEventListener("click", onOk);
      resolve(value);
    };

    const ready = () => overlay.classList.contains("is-ready");
    const onCancel = () => {
      if (!ready()) return;
      finish(false);
    };
    const onOk = () => {
      if (!ready()) return;
      finish(true);
    };
    const onOverlayClick = (event) => {
      if (!ready()) return;
      if (event.target === overlay) finish(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") finish(false);
    };

    overlay.hidden = false;
    overlay.classList.remove("is-ready");
    document.addEventListener("keydown", onKey);
    overlay.addEventListener("click", onOverlayClick);
    cancelBtn.addEventListener("click", onCancel);
    okBtn.addEventListener("click", onOk);
    cancelBtn.focus();

    window.setTimeout(() => {
      if (!settled) overlay.classList.add("is-ready");
    }, 400);
  });
}

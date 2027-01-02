const loginCard = document.getElementById("login-card");
const dash = document.getElementById("dash");
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const itemEditor = document.getElementById("item-editor");
const dashError = document.getElementById("dash-error");
const dashOk = document.getElementById("dash-ok");
const shopOk = document.getElementById("shop-ok");
const orderList = document.getElementById("order-list");
const dealList = document.getElementById("deal-list");
const dealOk = document.getElementById("deal-ok");
const dealError = document.getElementById("deal-error");
const itemList = document.getElementById("item-list");
const itemSearch = document.getElementById("item-search");
const searchNote = document.getElementById("search-note");
let catalogItems = [];
let catalogDeals = [];
let editingId = "";
let searchTimer = 0;
let lastCorrected = "";

function showError(el, message) {
  el.hidden = !message;
  el.textContent = message || "";
}

function showOk(el, message) {
  el.hidden = !message;
  el.textContent = message || "";
}

async function api(path, options = {}) {
  const response = await shopFetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== "/api/admin/login") {
      dash.hidden = true;
      loginCard.hidden = false;
      showError(loginError, data.error || "Please log in to the dashboard.");
    }
    throw new Error(data.error || "Request failed.");
  }
  if (data.token) saveAdminToken(data.token);
  return data;
}

function buyOptions(item, selected) {
  const selfValue = item.id || "__self__";
  const selfSelected = selected === selfValue || selected === "__self__" || (item.id && selected === item.id);
  const anySelected = !selected;
  const others = catalogItems
    .filter((entry) => entry.id !== item.id)
    .map(
      (entry) =>
        `<option value="${escapeAttr(entry.id)}" ${entry.id === selected ? "selected" : ""}>${escapeAttr(entry.name)}</option>`
    )
    .join("");
  return `
    <option value="${escapeAttr(selfValue)}" ${selfSelected ? "selected" : ""}>This item</option>
    <option value="" ${anySelected ? "selected" : ""}>Any items in the order</option>
    ${others}
  `;
}

function itemCard(item) {
  const deal = catalogDeals.find((entry) => entry.freeItemId === item.id) || {};
  const dealOn = Boolean(deal.freeItemId);
  const card = document.createElement("article");
  card.className = "card dash-item";
  if (item.id) card.dataset.id = item.id;
  card.innerHTML = `
    <div class="section-head row-head">
      <h3>${item.name || "New item"}</h3>
      <div class="editor-actions">
        <button type="button" class="secondary close-btn">Close</button>
        <button type="button" class="danger delete-btn">Remove</button>
      </div>
    </div>
    <div class="fields">
      <label>Name <input data-field="name" maxlength="60" value="${escapeAttr(item.name || "")}" /></label>
      <label>Price <input data-field="price" type="number" min="0" max="100" step="0.5" value="${item.price ?? 0}" /></label>
      <label>Discount % <input data-field="discountPercent" type="number" min="0" max="90" step="1" value="${item.discountPercent || 0}" /></label>
      <label>Deal badge <input data-field="dealBadge" maxlength="40" value="${escapeAttr(item.dealBadge || "")}" placeholder="30% off" /></label>
      <label class="wide">Description <input data-field="description" maxlength="240" value="${escapeAttr(item.description || "")}" /></label>
    </div>
    <div data-colour-editor>
      ${colourEditorHtml(item)}
    </div>
    <div class="photo-edit">
      ${
        item.image
          ? `<img class="dash-thumb" src="${escapeAttr(assetUrl(item.image))}" alt="${escapeAttr(item.name || "Product photo")}" />`
          : `<div class="dash-thumb photo-fallback">No photo</div>`
      }
      <label>Photo
        <input data-field="photo" type="file" accept="image/jpeg,image/png,image/webp,image/gif" />
      </label>
      <input data-field="image" type="hidden" value="${escapeAttr(item.image || "")}" />
    </div>
    <label class="check">
      <input data-field="showDealBanner" type="checkbox" ${item.showDealBanner ? "checked" : ""} />
      Show this product deal on a banner
    </label>
    <label class="check">
      <input data-field="freeDealEnabled" type="checkbox" ${dealOn ? "checked" : ""} />
      Make this item free with a deal
    </label>
    <div class="fields free-deal-fields" ${dealOn ? "" : "hidden"}>
      <label>They need to buy
        <select data-field="freeDealBuyItemId">${buyOptions(item, deal.buyItemId || "")}</select>
      </label>
      <label>How many they buy <input data-field="freeDealBuyQty" type="number" min="1" max="20" value="${deal.buyQty || 1}" /></label>
      <label>How many of this item are free <input data-field="freeDealFreeQty" type="number" min="1" max="20" value="${deal.freeQty || 1}" /></label>
      <label class="wide">Free deal badge <input data-field="freeDealBadge" maxlength="60" value="${escapeAttr(deal.badge || "")}" placeholder="Buy 5 items, get this free" /></label>
      <label class="check wide">
        <input data-field="freeDealBanner" type="checkbox" ${deal.banner ? "checked" : ""} />
        Show this free deal on a banner
      </label>
    </div>
    <label class="check">
      <input data-field="customDetails" type="checkbox" ${item.customDetails ? "checked" : ""} />
      Custom order card
    </label>
    <div class="fields custom-fields" ${item.customDetails ? "" : "hidden"}>
      <label>Box label <input data-field="customLabel" maxlength="60" value="${escapeAttr(item.customLabel || "Custom details")}" /></label>
      <label>Placeholder <input data-field="customPlaceholder" maxlength="60" value="${escapeAttr(item.customPlaceholder || "")}" /></label>
      <label>Max letters <input data-field="customMaxLength" type="number" min="1" max="80" value="${item.customMaxLength || 24}" /></label>
    </div>
    <button type="button" class="save-btn">Save item</button>
  `;

  const customToggle = card.querySelector('[data-field="customDetails"]');
  const customFields = card.querySelector(".custom-fields");
  customToggle.addEventListener("change", () => {
    customFields.hidden = !customToggle.checked;
  });

  const freeToggle = card.querySelector('[data-field="freeDealEnabled"]');
  const freeFields = card.querySelector(".free-deal-fields");
  freeToggle.addEventListener("change", () => {
    freeFields.hidden = !freeToggle.checked;
  });

  bindColourEditor(card);
  bindProductPriceSync(card);

  const photoInput = card.querySelector('[data-field="photo"]');
  const preview = card.querySelector(".dash-thumb");
  photoInput.addEventListener("change", () => {
    const file = photoInput.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    if (preview.tagName === "IMG") {
      preview.src = url;
    } else {
      const img = document.createElement("img");
      img.className = "dash-thumb";
      img.alt = "Product photo";
      img.src = url;
      preview.replaceWith(img);
    }
  });

  card.querySelector(".save-btn").addEventListener("click", () => saveItem(card));
  card.querySelector(".delete-btn").addEventListener("click", () => removeItem(card));
  card.querySelector(".close-btn").addEventListener("click", () => closeEditor());
  return card;
}

async function uploadPhoto(itemId, file) {
  const response = await shopFetch(`/api/admin/items/${itemId}/photo`, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Could not save that photo.");
  }
  return data;
}

function colourEditorHtml(item) {
  const colours = item.colours || [];
  return `
    <div class="colour-editor">
      <div class="section-head row-head">
        <p class="sold-out-label">Colours</p>
        <button type="button" class="secondary" data-show-add-colour>Add colour</button>
      </div>
      ${colours.length ? `<p class="colour-price-hint">Each colour starts at the product price. Change a colour if it costs more.</p>` : ""}
      <div class="add-colour-form" data-add-colour-form hidden>
        <label>Name
          <input data-new-colour-name maxlength="30" placeholder="e.g. Galaxy" />
        </label>
        <div class="look-kind">
          <label class="check"><input type="radio" name="new-colour-kind" value="solid" checked data-new-kind /> Solid</label>
          <label class="check"><input type="radio" name="new-colour-kind" value="gradient" data-new-kind /> Gradient</label>
        </div>
        <div class="look-fields" data-new-solid>
          <label>Colour <input type="color" data-new-color value="#7b4dff" /></label>
        </div>
        <div class="look-fields" data-new-gradient hidden>
          <label>From <input type="color" data-new-from value="#ff8a00" /></label>
          <label>To <input type="color" data-new-to value="#7b4dff" /></label>
          <label>Angle <input type="range" min="0" max="360" value="135" data-new-angle /></label>
        </div>
        <span class="dot look-preview" data-new-preview></span>
        <div class="editor-actions">
          <button type="button" data-confirm-colour>Add</button>
          <button type="button" class="secondary" data-cancel-colour>Cancel</button>
        </div>
      </div>
      <div class="colour-stock-rows">
        ${colours.map((colour, index) => colourCardHtml(item, colour, index)).join("")}
        ${colours.length ? "" : plainStockHtml(item)}
      </div>
      ${colours.length ? "" : `<p class="muted">Add a colour when this item comes in more than one.</p>`}
    </div>
  `;
}

function colourCardHtml(item, colour, index) {
  const look = colourLook(item, colour);
  const stock = colourStockValue(item, colour);
  const soldOut = colourSoldOutChecked(item, colour);
  const gradient = look.kind === "gradient";
  return `
    <div class="colour-card" data-colour-row="${escapeAttr(colour)}">
      <div class="colour-card-head">
        <span class="dot look-preview" data-colour-preview></span>
        <strong>${escapeAttr(colour)}</strong>
        <button type="button" class="danger" data-remove-colour>Remove</button>
      </div>
      <div class="look-controls">
        <label class="check"><input type="radio" name="look-${index}" value="solid" data-look-kind ${gradient ? "" : "checked"} /> Solid</label>
        <label class="check"><input type="radio" name="look-${index}" value="gradient" data-look-kind ${gradient ? "checked" : ""} /> Gradient</label>
        <label data-solid-fields ${gradient ? "hidden" : ""}>Colour
          <input type="color" data-look-color value="${escapeAttr(look.color || look.from || "#8a8f99")}" />
        </label>
        <label data-gradient-fields ${gradient ? "" : "hidden"}>From
          <input type="color" data-look-from value="${escapeAttr(look.from || "#ff8a00")}" />
        </label>
        <label data-gradient-fields ${gradient ? "" : "hidden"}>To
          <input type="color" data-look-to value="${escapeAttr(look.to || "#7b4dff")}" />
        </label>
        <label data-gradient-fields ${gradient ? "" : "hidden"}>Angle
          <input type="range" min="0" max="360" value="${Number.isFinite(look.angle) ? look.angle : 135}" data-look-angle />
        </label>
      </div>
      <div class="colour-stock-fields">
        <label>Price
          <input data-colour-price="${escapeAttr(colour)}" type="number" min="0" max="100" step="0.5" value="${colourPriceValue(item, colour)}" />
        </label>
        <label>How many left
          <input data-colour-stock-value="${escapeAttr(colour)}" type="number" min="0" max="9999" step="1" value="${stock}" placeholder="No limit" />
        </label>
        <label>Add
          <input data-colour-add="${escapeAttr(colour)}" type="number" min="1" max="9999" step="1" placeholder="e.g. 10" />
        </label>
        <button type="button" class="secondary" data-colour-add-btn="${escapeAttr(colour)}">Add stock</button>
        <label class="check">
          <input type="checkbox" data-colour-sold-out="${escapeAttr(colour)}" ${soldOut ? "checked" : ""} />
          Sold out
        </label>
      </div>
    </div>
  `;
}

function colourPriceValue(item, colour) {
  const entry = colourEntry(item, colour);
  if (entry && typeof entry === "object" && entry.price !== undefined && entry.price !== null && entry.price !== "") {
    return entry.price;
  }
  return item.price ?? "";
}

function samePrice(left, right) {
  if (left === "" || right === "" || left == null || right == null) return String(left ?? "") === String(right ?? "");
  return Number(left) === Number(right);
}

function bindProductPriceSync(card) {
  const priceInput = card.querySelector('[data-field="price"]');
  if (!priceInput || priceInput.dataset.priceSyncBound) return;
  priceInput.dataset.priceSyncBound = "1";
  let lastPrice = priceInput.value;
  const syncColourPrices = () => {
    const next = priceInput.value;
    card.querySelectorAll("[data-colour-price]").forEach((input) => {
      if (input.value === "" || samePrice(input.value, lastPrice)) {
        input.value = next;
      }
    });
    lastPrice = next;
  };
  priceInput.addEventListener("input", syncColourPrices);
  priceInput.addEventListener("change", syncColourPrices);
}

function plainStockHtml(item) {
  const stock = colourStockValue(item, "");
  const soldOut = colourSoldOutChecked(item, "");
  return `
    <div class="colour-card" data-colour-row="">
      <strong>This item</strong>
      <div class="colour-stock-fields">
        <label>How many left
          <input data-colour-stock-value="" type="number" min="0" max="9999" step="1" value="${stock}" placeholder="No limit" />
        </label>
        <label>Add
          <input data-colour-add="" type="number" min="1" max="9999" step="1" placeholder="e.g. 10" />
        </label>
        <button type="button" class="secondary" data-colour-add-btn="">Add stock</button>
        <label class="check">
          <input type="checkbox" data-colour-sold-out="" ${soldOut ? "checked" : ""} />
          Sold out
        </label>
      </div>
    </div>
  `;
}

function paintPreview(target, look) {
  if (!target) return;
  const fake = { colourLooks: { Preview: look } };
  target.style.background = colourBackground(fake, "Preview");
}

function lookFromCard(row) {
  const gradient = Boolean(row.querySelector('[data-look-kind][value="gradient"]:checked'));
  return gradient
    ? {
        kind: "gradient",
        from: (row.querySelector("[data-look-from]") || {}).value || "#ff8a00",
        to: (row.querySelector("[data-look-to]") || {}).value || "#7b4dff",
        angle: Number((row.querySelector("[data-look-angle]") || {}).value || 135),
      }
    : {
        kind: "solid",
        color: (row.querySelector("[data-look-color]") || {}).value || "#8a8f99",
      };
}

function refreshRowPreview(row) {
  paintPreview(row.querySelector("[data-colour-preview]"), lookFromCard(row));
  const gradient = lookFromCard(row).kind === "gradient";
  row.querySelectorAll("[data-solid-fields]").forEach((field) => {
    field.hidden = gradient;
  });
  row.querySelectorAll("[data-gradient-fields]").forEach((field) => {
    field.hidden = !gradient;
  });
}

function readColourLooks(card) {
  const looks = {};
  card.querySelectorAll("[data-colour-row]").forEach((row) => {
    const colour = row.dataset.colourRow || "";
    if (!colour) return;
    looks[colour] = lookFromCard(row);
  });
  return looks;
}

function editorState(card) {
  return {
    id: card.dataset.id || "",
    colours: [...card.querySelectorAll("[data-colour-row]")]
      .map((row) => row.dataset.colourRow || "")
      .filter(Boolean),
    colourLooks: readColourLooks(card),
    colourStock: readColourStock(card),
    stock: (card.querySelector('[data-colour-stock-value=""]') || {}).value,
    inStock: !(card.querySelector('[data-colour-sold-out=""]') || {}).checked,
    price: (card.querySelector('[data-field="price"]') || {}).value,
  };
}

function renderColourEditor(card, item) {
  const box = card.querySelector("[data-colour-editor]");
  box.innerHTML = colourEditorHtml(item);
  bindColourEditor(card);
}

function applyNamedLook(form, name) {
  const look = namedColourLook(name);
  if (!form || !look) return;
  const gradient = look.kind === "gradient";
  const solidRadio = form.querySelector('[data-new-kind][value="solid"]');
  const gradientRadio = form.querySelector('[data-new-kind][value="gradient"]');
  if (solidRadio) solidRadio.checked = !gradient;
  if (gradientRadio) gradientRadio.checked = gradient;
  if (gradient) {
    form.querySelector("[data-new-from]").value = look.from;
    form.querySelector("[data-new-to]").value = look.to;
    form.querySelector("[data-new-angle]").value = String(look.angle || 135);
  } else if (look.color) {
    form.querySelector("[data-new-color]").value = look.color;
  }
}

function replaceColourName(input, next) {
  if (!input || !next || input.value === next) return;
  input.value = next;
  input.setSelectionRange(next.length, next.length);
}

async function correctedColourName(value, complete = true) {
  const typed = String(value || "").trim().replace(/\s+/g, " ");
  if (!typed) return "";
  try {
    const flag = complete ? "1" : "0";
    const result = await api(`/api/admin/spell?q=${encodeURIComponent(typed)}&kind=colour&complete=${flag}`);
    return titleColourName(result.corrected || typed);
  } catch {
    return knownColourName(typed) || typed;
  }
}

function newColourLook(form) {
  const gradient = Boolean(form.querySelector('[data-new-kind][value="gradient"]:checked'));
  return gradient
    ? {
        kind: "gradient",
        from: form.querySelector("[data-new-from]").value,
        to: form.querySelector("[data-new-to]").value,
        angle: Number(form.querySelector("[data-new-angle]").value || 135),
      }
    : { kind: "solid", color: form.querySelector("[data-new-color]").value };
}

function bindColourEditor(card) {
  const form = card.querySelector("[data-add-colour-form]");
  const showButton = card.querySelector("[data-show-add-colour]");
  const preview = form && form.querySelector("[data-new-preview]");
  const syncNewPreview = () => {
    if (!form) return;
    const look = newColourLook(form);
    const gradient = look.kind === "gradient";
    form.querySelector("[data-new-solid]").hidden = gradient;
    form.querySelector("[data-new-gradient]").hidden = !gradient;
    paintPreview(preview, look);
  };
  if (showButton) {
    showButton.addEventListener("click", () => {
      form.hidden = false;
      showButton.hidden = true;
      form.querySelector("[data-new-colour-name]").focus();
      syncNewPreview();
    });
  }
  if (form) {
    const nameInput = form.querySelector("[data-new-colour-name]");
    let colourTimer = 0;
    const finishName = async (complete = false) => {
      const started = nameInput.value;
      const next = await correctedColourName(started, complete);
      if (nameInput.value !== started) return;
      replaceColourName(nameInput, next);
      applyNamedLook(form, next);
      syncNewPreview();
    };
    nameInput.addEventListener("input", () => {
      applyNamedLook(form, nameInput.value);
      syncNewPreview();
      clearTimeout(colourTimer);
      colourTimer = setTimeout(() => finishName(false), 280);
    });
    nameInput.addEventListener("blur", () => finishName(true));
    form.querySelectorAll("[data-new-kind], [data-new-color], [data-new-from], [data-new-to], [data-new-angle]").forEach((input) => {
      input.addEventListener("input", syncNewPreview);
      input.addEventListener("change", syncNewPreview);
    });
    form.querySelector("[data-cancel-colour]").addEventListener("click", () => {
      form.hidden = true;
      showButton.hidden = false;
      nameInput.value = "";
    });
    form.querySelector("[data-confirm-colour]").addEventListener("click", async () => {
      const name = await correctedColourName(nameInput.value, true);
      replaceColourName(nameInput, name);
      applyNamedLook(form, name);
      syncNewPreview();
      showError(dashError, "");
      if (!name) {
        showError(dashError, "Enter a name for the colour.");
        return;
      }
      if (name.length > 30) {
        showError(dashError, "Colour names can be up to 30 letters.");
        return;
      }
      const state = editorState(card);
      if (state.colours.some((colour) => colour.toLowerCase() === name.toLowerCase())) {
        showError(dashError, `${name} is already a colour on this item.`);
        return;
      }
      const firstColour = !state.colours.length;
      state.colours.push(name);
      state.colourLooks[name] = newColourLook(form);
      state.colourStock[name] = firstColour
        ? { stock: state.stock ?? "", soldOut: state.inStock === false, price: state.price ?? "" }
        : { stock: "", soldOut: false, price: state.price ?? "" };
      renderColourEditor(card, state);
      showOk(dashOk, "");
    });
  }
  card.querySelectorAll("[data-colour-row]").forEach((row) => {
    if (row.dataset.colourRow) refreshRowPreview(row);
    row.querySelectorAll("[data-look-kind], [data-look-color], [data-look-from], [data-look-to], [data-look-angle]").forEach((input) => {
      const update = () => refreshRowPreview(row);
      input.addEventListener("input", update);
      input.addEventListener("change", update);
    });
    const remove = row.querySelector("[data-remove-colour]");
    if (remove) {
      remove.addEventListener("click", async () => {
        const colour = row.dataset.colourRow || "";
        const confirmed = await askConfirm({
          title: `Remove ${colour}?`,
          message: "This colour comes off the item when you save.",
          confirmLabel: "Remove",
        });
        if (!confirmed) return;
        const state = editorState(card);
        const removed = state.colourStock[colour];
        state.colours = state.colours.filter((entry) => entry !== colour);
        delete state.colourLooks[colour];
        delete state.colourStock[colour];
        if (!state.colours.length) {
          state.stock = removed ? removed.stock : "";
          state.inStock = !(removed && removed.soldOut);
          state.colourLooks = {};
          state.colourStock = {};
        }
        renderColourEditor(card, state);
      });
    }
  });
  bindColourStockButtons(card);
}

function colourStockValue(item, colour) {
  const entry = colourEntry(item, colour);
  if (entry && typeof entry === "object") return entry.stock ?? "";
  if (!colour) return item.stock ?? "";
  return item.stock ?? "";
}

function colourSoldOutChecked(item, colour) {
  if (!colour) return item.inStock === false || colourStockLeft(item, "") === 0;
  const entry = colourEntry(item, colour);
  if (entry && typeof entry === "object") return Boolean(entry.soldOut) || colourStockLeft(item, colour) === 0;
  return colourSoldOut(item, colour);
}

function readColourStock(card) {
  const colourStock = {};
  card.querySelectorAll("[data-colour-row]").forEach((row) => {
    const colour = row.dataset.colourRow || "";
    if (!colour) return;
    const stockInput = row.querySelector("[data-colour-stock-value]");
    const soldInput = row.querySelector("[data-colour-sold-out]");
    const priceInput = row.querySelector("[data-colour-price]");
    const productPrice = (card.querySelector('[data-field="price"]') || {}).value;
    const colourPrice = priceInput ? priceInput.value : "";
    colourStock[colour] = {
      stock: stockInput ? stockInput.value : "",
      soldOut: Boolean(soldInput && soldInput.checked),
      price: colourPrice !== "" && !samePrice(colourPrice, productPrice) ? colourPrice : "",
    };
  });
  return colourStock;
}

function bindColourStockButtons(card) {
  card.querySelectorAll("[data-colour-add-btn]").forEach((button) => {
    button.addEventListener("click", () => addStock(card, button.dataset.colourAddBtn || ""));
  });
}

function escapeAttr(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

function readCard(card) {
  const get = (field) => card.querySelector(`[data-field="${field}"]`);
  return {
    name: get("name").value,
    price: get("price").value,
    discountPercent: get("discountPercent").value,
    dealBadge: get("dealBadge").value,
    showDealBanner: get("showDealBanner").checked,
    description: get("description").value,
    colours: editorState(card).colours,
    colourLooks: readColourLooks(card),
    colourStock: readColourStock(card),
    image: get("image").value,
    inStock: !(card.querySelector('[data-colour-sold-out=""]') || {}).checked,
    stock: (card.querySelector('[data-colour-stock-value=""]') || {}).value,
    customDetails: get("customDetails").checked,
    customLabel: get("customLabel").value,
    customPlaceholder: get("customPlaceholder").value,
    customMaxLength: get("customMaxLength").value,
    freeDealEnabled: get("freeDealEnabled").checked,
    freeDealBuyItemId: get("freeDealBuyItemId").value,
    freeDealBuyQty: get("freeDealBuyQty").value,
    freeDealFreeQty: get("freeDealFreeQty").value,
    freeDealBadge: get("freeDealBadge").value,
    freeDealBanner: get("freeDealBanner").checked,
  };
}

function itemHaystack(item) {
  return [item.name, item.description, item.dealBadge, ...(item.colours || [])]
    .join(" ")
    .toLowerCase();
}

function matchesQuery(item, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = itemHaystack(item);
  return words.every((word) => haystack.includes(word));
}

function miniCardPrice(item) {
  const colours = item.colours || [];
  if (!colours.length) return `$${Number(item.price || 0)}`;
  const prices = colours.map((colour) => colourPrice(item, colour));
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? `$${min}` : `$${min}–$${max}`;
}

function miniCard(item) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `mini-card${item.id === editingId ? " is-active" : ""}`;
  button.dataset.id = item.id;
  const photo = item.image
    ? `<img src="${escapeAttr(assetUrl(item.image))}" alt="" />`
    : `<div class="photo-fallback">${escapeAttr((item.name || "?").slice(0, 1))}</div>`;
  const colours = item.colours || [];
  const soldOutCount = colours.filter((colour) => colourSoldOut(item, colour)).length;
  const left = colours.length ? null : stockLeft(item);
  const stock = !itemAvailable(item)
    ? "Out of stock"
    : soldOutCount
      ? `${soldOutCount} colour${soldOutCount === 1 ? "" : "s"} sold out`
      : left === null
        ? "In stock"
        : `${left} left`;
  button.innerHTML = `
    ${photo}
    <div>
      <strong>${escapeAttr(item.name || "Untitled")}</strong>
      <span>${stock}</span>
    </div>
    <span>${miniCardPrice(item)}</span>
  `;
  button.addEventListener("click", () => openEditor(item.id));
  return button;
}

function detachEditor() {
  if (itemEditor.parentElement === itemList) itemEditor.remove();
}

function placeEditor() {
  detachEditor();
  if (!itemEditor.childElementCount) return;
  if (editingId) {
    const mini = [...itemList.querySelectorAll(".mini-card")].find((el) => el.dataset.id === editingId);
    if (mini) {
      mini.after(itemEditor);
      return;
    }
  }
  if (!editingId) {
    itemList.prepend(itemEditor);
    return;
  }
  itemList.append(itemEditor);
}

function closeEditor() {
  editingId = "";
  itemEditor.replaceChildren();
  detachEditor();
  renderItemList();
}

function openEditor(itemId) {
  if (editingId === itemId && itemEditor.childElementCount) {
    closeEditor();
    return;
  }
  editingId = itemId || "";
  const item = catalogItems.find((entry) => entry.id === itemId);
  itemEditor.replaceChildren();
  if (item) itemEditor.append(itemCard(item));
  renderItemList();
  itemEditor.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderItemList(query = itemSearch.value, corrected = lastCorrected) {
  const needle = (corrected || query || "").trim();
  const visible = catalogItems.filter(
    (item) => matchesQuery(item, query) || (corrected && matchesQuery(item, corrected))
  );
  detachEditor();
  itemList.replaceChildren();
  if (!visible.length) {
    itemList.innerHTML = `<p class="muted">No products match that search.</p>`;
  } else {
    for (const item of visible) itemList.append(miniCard(item));
  }
  if (corrected && corrected.toLowerCase() !== query.trim().toLowerCase()) {
    searchNote.hidden = false;
    searchNote.textContent = `Showing results for “${corrected}”.`;
  } else {
    searchNote.hidden = true;
    searchNote.textContent = "";
  }
  if (needle && editingId && !visible.some((item) => item.id === editingId)) {
    itemEditor.replaceChildren();
    editingId = "";
  }
  placeEditor();
}

async function runSearch() {
  const query = itemSearch.value.trim();
  if (!query) {
    lastCorrected = "";
    renderItemList("", "");
    return;
  }
  try {
    const result = await api(`/api/admin/spell?q=${encodeURIComponent(query)}`);
    lastCorrected = result.corrected || query;
    renderItemList(query, lastCorrected);
  } catch (error) {
    lastCorrected = "";
    renderItemList(query, "");
  }
}

function renderItems(items) {
  catalogItems = items;
  if (editingId) {
    const item = items.find((entry) => entry.id === editingId);
    itemEditor.replaceChildren();
    if (item) itemEditor.append(itemCard(item));
    else editingId = "";
  }
  renderItemList();
}

function money(value) {
  return `$${Number(value).toFixed(value % 1 ? 2 : 0)}`;
}

function renderOrders(orders) {
  orderList.replaceChildren();
  if (!orders.length) {
    orderList.innerHTML = `<article class="card order"><p class="muted">No orders yet.</p></article>`;
    return;
  }
  for (const order of orders) {
    const card = document.createElement("article");
    card.className = "card order";
    const lines = (order.lines || [])
      .map((line) => {
        const colour = line.colour ? ` · ${line.colour}` : "";
        const details = line.details ? ` · "${line.details}"` : "";
        const free = line.freeQuantity ? ` · ${line.freeQuantity} free` : "";
        return `<li>${line.quantity} × ${line.name}${colour}${details}${free}</li>`;
      })
      .join("");
    card.innerHTML = `
      <div class="section-head row-head">
        <h3>${order.name} · ${order.studentClass}</h3>
        <button type="button" class="secondary deliver-btn">Mark as delivered</button>
      </div>
      <p class="muted">Pay ${money(order.total)}${order.savings ? ` · saved ${money(order.savings)}` : ""} · ${order.paymentMethod === "cash" || !order.paymentMethod ? "Cash" : order.paymentMethod}</p>
      ${order.notes ? `<p class="muted">Notes: ${escapeAttr(order.notes)}</p>` : ""}
      <ul class="order-lines">${lines}</ul>
    `;
    card.querySelector(".deliver-btn").addEventListener("click", () => markDelivered(order));
    orderList.append(card);
  }
}

async function markDelivered(order) {
  const confirmed = await askConfirm({
    title: "Mark as delivered?",
    message: `${order.name} · ${order.studentClass} will be hidden from the open orders list.`,
    confirmLabel: "Yes, mark delivered",
    cancelLabel: "Keep order",
  });
  if (!confirmed) return;
  showError(dashError, "");
  try {
    const orderId = order.id;
    const result = await api(`/api/admin/orders/${orderId}/delivered`, {
      method: "PUT",
      body: "{}",
    });
    renderOrders(result.orders || []);
  } catch (error) {
    showError(dashError, error.message);
  }
}

async function loadDashboard() {
  const catalog = await api("/api/items");
  catalogItems = catalog.items || [];
  catalogDeals = catalog.deals || [];
  document.getElementById("shop-name").value = catalog.shopName || "";
  document.getElementById("tagline").value = catalog.tagline || "";
  document.getElementById("about").value = catalog.about || "";
  document.getElementById("pickup").value = catalog.pickup || "";
  document.getElementById("logo-color").value = catalog.logoColor || "#0f7a62";
  renderLogoPreview(catalog);
  applyBrand(catalog);
  if (catalog.heroImage) {
    document.getElementById("hero-preview").src = assetUrl(catalog.heroImage);
  }
  renderItems(catalogItems);
  renderDeals();
  const orders = await api("/api/orders");
  renderOrders(orders.orders || []);
  const suggestions = await api("/api/suggestions");
  renderSuggestions(suggestions.groups || []);
}

function renderSuggestions(groups) {
  const list = document.getElementById("suggest-list");
  list.replaceChildren();
  if (!groups.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No suggestions yet.";
    list.append(empty);
    return;
  }
  for (const group of groups) {
    const card = document.createElement("article");
    card.className = "suggest-card";
    const label = document.createElement("span");
    label.textContent = group.label;
    const count = document.createElement("strong");
    count.textContent = group.count === 1 ? "1 person" : `${group.count} people`;
    card.append(label, count);
    if ((group.examples || []).length) {
      const examples = document.createElement("p");
      examples.className = "muted";
      examples.textContent = `Typed as: ${group.examples.join(", ")}`;
      card.append(examples);
    }
    list.append(card);
  }
}

async function clearSuggestions() {
  const confirmed = await askConfirm({
    title: "Clear all suggestions?",
    message: "This removes every suggestion and count. Use this when you want a fresh list.",
    confirmLabel: "Yes, clear them",
    cancelLabel: "Keep suggestions",
  });
  if (!confirmed) return;
  const okEl = document.getElementById("suggest-ok");
  const errorEl = document.getElementById("suggest-error");
  showError(errorEl, "");
  showOk(okEl, "");
  try {
    const result = await api("/api/admin/suggestions", { method: "DELETE" });
    renderSuggestions(result.groups || []);
    showOk(okEl, "All suggestions cleared.");
  } catch (error) {
    showError(errorEl, error.message);
  }
}

function shopDeals() {
  return catalogDeals.filter((deal) => deal.freeMode === "any" || deal.freeMode === "list");
}

function dealItemOptions(selected) {
  return catalogItems
    .map(
      (item) =>
        `<option value="${escapeAttr(item.id)}" ${item.id === selected ? "selected" : ""}>${escapeAttr(item.name)}</option>`
    )
    .join("");
}

function dealCard(deal = {}) {
  const card = document.createElement("article");
  card.className = "card deal-card";
  if (deal.id) card.dataset.id = deal.id;
  const mode = deal.freeMode === "list" ? "list" : "any";
  const selected = new Set(deal.freeItemIds || []);
  const checks = catalogItems
    .map(
      (item) => `
        <label class="check">
          <input data-free-item="${escapeAttr(item.id)}" type="checkbox" ${selected.has(item.id) ? "checked" : ""} />
          ${escapeAttr(item.name)}
        </label>`
    )
    .join("");
  card.innerHTML = `
    <div class="section-head row-head">
      <h3>${escapeAttr(deal.badge || "New deal")}</h3>
      <button type="button" class="danger delete-deal-btn">Remove</button>
    </div>
    <div class="fields">
      <label>They need to buy
        <select data-deal="buyItemId">
          <option value="" ${deal.buyItemId ? "" : "selected"}>Any items</option>
          ${dealItemOptions(deal.buyItemId || "")}
        </select>
      </label>
      <label>How many they buy <input data-deal="buyQty" type="number" min="1" max="20" value="${deal.buyQty || 5}" /></label>
      <label>They get free
        <select data-deal="freeMode">
          <option value="any" ${mode === "any" ? "selected" : ""}>Any item</option>
          <option value="list" ${mode === "list" ? "selected" : ""}>One item from a list</option>
        </select>
      </label>
      <label>How many are free <input data-deal="freeQty" type="number" min="1" max="20" value="${deal.freeQty || 1}" /></label>
      <div class="wide check-list" data-deal-list ${mode === "list" ? "" : "hidden"}>${checks}</div>
      <label class="wide">Deal badge <input data-deal="badge" maxlength="60" value="${escapeAttr(deal.badge || "")}" placeholder="Buy 5 items, get any item free" /></label>
      <label class="check wide">
        <input data-deal="banner" type="checkbox" ${deal.banner ? "checked" : ""} />
        Show this deal on a banner
      </label>
    </div>
    <button type="button" class="save-deal-btn">Save deal</button>
  `;
  const modeSelect = card.querySelector('[data-deal="freeMode"]');
  const list = card.querySelector("[data-deal-list]");
  modeSelect.addEventListener("change", () => {
    list.hidden = modeSelect.value !== "list";
  });
  card.querySelector(".save-deal-btn").addEventListener("click", () => saveDeal(card));
  card.querySelector(".delete-deal-btn").addEventListener("click", () => removeDeal(card));
  return card;
}

function renderDeals() {
  dealList.replaceChildren();
  const deals = shopDeals();
  if (!deals.length) {
    dealList.innerHTML = `<p class="muted">No shop deals yet. Add one to give a free item.</p>`;
    return;
  }
  for (const deal of deals) dealList.append(dealCard(deal));
}

function readDeal(card) {
  const get = (field) => card.querySelector(`[data-deal="${field}"]`);
  return {
    buyItemId: get("buyItemId").value,
    buyQty: get("buyQty").value,
    freeMode: get("freeMode").value,
    freeQty: get("freeQty").value,
    badge: get("badge").value,
    banner: get("banner").checked,
    bannerText: get("badge").value,
    freeItemIds: [...card.querySelectorAll("[data-free-item]:checked")].map((input) => input.dataset.freeItem),
  };
}

async function saveDeal(card) {
  showError(dashError, "");
  showError(dealError, "");
  showOk(dealOk, "");
  const payload = readDeal(card);
  if (payload.freeMode === "list" && !payload.freeItemIds.length) {
    showError(dealError, "Tick at least one item that can be free.");
    dealError.scrollIntoView({ behavior: "smooth", block: "nearest" });
    return;
  }
  if (!payload.badge) {
    const buyItem = catalogItems.find((item) => item.id === payload.buyItemId);
    const buyName = buyItem ? buyItem.name : "items";
    payload.badge =
      payload.freeMode === "list"
        ? `Buy ${payload.buyQty} ${buyName}, get a free item from the list`
        : `Buy ${payload.buyQty} ${buyName}, get any item free`;
    payload.bannerText = payload.badge;
  }
  try {
    if (card.dataset.id) {
      await api(`/api/admin/deals/${card.dataset.id}`, { method: "PUT", body: JSON.stringify(payload) });
    } else {
      await api("/api/admin/deals", { method: "POST", body: JSON.stringify(payload) });
    }
    await loadDashboard();
    showOk(dealOk, "Deal saved.");
  } catch (error) {
    showError(dealError, error.message);
    dealError.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

async function removeDeal(card) {
  const id = card.dataset.id || "";
  if (!id) {
    card.remove();
    if (!dealList.children.length) renderDeals();
    return;
  }
  if (!confirm("Remove this deal?")) return;
  showError(dashError, "");
  showError(dealError, "");
  try {
    await api(`/api/admin/deals/${id}`, { method: "DELETE" });
    await loadDashboard();
    showOk(dealOk, "Deal removed.");
  } catch (error) {
    showError(dealError, error.message);
    dealError.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function stockField(card, colour, kind) {
  const attribute = kind === "sold" ? "colourSoldOut" : "colourStockValue";
  const selector = kind === "sold" ? "[data-colour-sold-out]" : "[data-colour-stock-value]";
  return [...card.querySelectorAll(selector)].find((input) => (input.dataset[attribute] || "") === colour);
}

function addStockLocally(card, colour, add) {
  const stockInput = stockField(card, colour, "stock");
  if (!stockInput) return false;
  const current = Number(stockInput.value);
  const base = stockInput.value !== "" && Number.isInteger(current) ? current : 0;
  const next = base + add;
  if (next > 9999) {
    showError(dashError, "Stock cannot go above 9999.");
    return false;
  }
  stockInput.value = String(next);
  const sold = stockField(card, colour, "sold");
  if (sold) sold.checked = false;
  return true;
}

async function addStock(card, colour = "") {
  const id = card.dataset.id || "";
  const addInput = [...card.querySelectorAll("[data-colour-add]")].find(
    (input) => (input.dataset.colourAdd || "") === colour
  );
  const add = Number(addInput && addInput.value);
  showError(dashError, "");
  showOk(dashOk, "");
  if (!Number.isInteger(add) || add < 1) {
    showError(dashError, "Enter how many to add.");
    return;
  }
  const saved = catalogItems.find((item) => item.id === id);
  const editorColours = editorState(card).colours;
  const savedColours = (saved && saved.colours) || [];
  const colourOnSaved = savedColours.some((entry) => entry.toLowerCase() === colour.toLowerCase());
  const useLocal =
    !id ||
    (colour && !colourOnSaved) ||
    (!colour && editorColours.length === 0 && savedColours.length > 0);
  if (useLocal) {
    if (!addStockLocally(card, colour, add)) return;
    if (addInput) addInput.value = "";
    showOk(dashOk, id ? "Added to how many left. Save the item to keep it." : "Added to how many left. Save the item to keep it.");
    return;
  }
  try {
    await api(`/api/admin/items/${id}/stock`, {
      method: "PUT",
      body: JSON.stringify(colour ? { add, colour } : { add }),
    });
    editingId = id;
    await loadDashboard();
    showOk(dashOk, "Stock added.");
  } catch (error) {
    showError(dashError, error.message);
  }
}

async function saveItem(card) {
  showError(dashError, "");
  showOk(dashOk, "");
  const id = card.dataset.id || "";
  const payload = readCard(card);
  const photoInput = card.querySelector('[data-field="photo"]');
  const photo = photoInput && photoInput.files[0];
  try {
    const saved = id
      ? await api(`/api/admin/items/${id}`, { method: "PUT", body: JSON.stringify(payload) })
      : await api("/api/admin/items", { method: "POST", body: JSON.stringify(payload) });
    if (photo) {
      await uploadPhoto(saved.item.id, photo);
    }
    editingId = saved.item.id;
    await loadDashboard();
    showOk(dashOk, "Item saved. Refresh the shop page to see it.");
  } catch (error) {
    showError(dashError, error.message);
  }
}

async function removeItem(card) {
  const id = card.dataset.id || "";
  if (!id) {
    closeEditor();
    return;
  }
  if (!confirm("Remove this item from the shop?")) return;
  showError(dashError, "");
  try {
    await api(`/api/admin/items/${id}`, { method: "DELETE" });
    editingId = "";
    itemEditor.replaceChildren();
    detachEditor();
    await loadDashboard();
    showOk(dashOk, "Item removed.");
  } catch (error) {
    showError(dashError, error.message);
  }
}

async function boot() {
  const session = await api("/api/admin/session");
  if (session.ok) {
    loginCard.hidden = true;
    dash.hidden = false;
    await loadDashboard();
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showError(loginError, "");
  try {
    await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: document.getElementById("password").value }),
    });
    loginCard.hidden = true;
    dash.hidden = false;
    await loadDashboard();
  } catch (error) {
    showError(loginError, error.message);
  }
});

document.getElementById("logout-btn").addEventListener("click", async () => {
  await api("/api/admin/logout", { method: "POST", body: "{}" });
  clearAdminToken();
  dash.hidden = true;
  loginCard.hidden = false;
  document.getElementById("password").value = "";
});

function renderLogoPreview(catalog, fileUrl) {
  const preview = document.getElementById("logo-preview");
  const image = fileUrl || catalog.logoImage || "";
  preview.replaceChildren();
  preview.style.background = image ? "transparent" : catalog.logoColor || "#0f7a62";
  if (image) {
    const img = document.createElement("img");
    img.src = fileUrl ? image : assetUrl(image);
    img.alt = "Logo";
    preview.append(img);
  } else {
    preview.textContent = shopInitials(catalog.shopName || document.getElementById("shop-name").value);
  }
}

document.getElementById("hero-photo").addEventListener("change", () => {
  const file = document.getElementById("hero-photo").files[0];
  if (file) document.getElementById("hero-preview").src = URL.createObjectURL(file);
});

document.getElementById("logo-photo").addEventListener("change", () => {
  const file = document.getElementById("logo-photo").files[0];
  if (!file) return;
  renderLogoPreview({ shopName: document.getElementById("shop-name").value, logoColor: document.getElementById("logo-color").value }, URL.createObjectURL(file));
});

document.getElementById("logo-color").addEventListener("input", () => {
  const preview = document.getElementById("logo-preview");
  if (!preview.querySelector("img")) {
    preview.style.background = document.getElementById("logo-color").value;
  }
});

document.getElementById("shop-name").addEventListener("input", () => {
  const preview = document.getElementById("logo-preview");
  if (!preview.querySelector("img")) {
    preview.textContent = shopInitials(document.getElementById("shop-name").value);
  }
});

document.getElementById("remove-logo-btn").addEventListener("click", async () => {
  showOk(shopOk, "");
  try {
    const result = await api("/api/admin/logo", { method: "DELETE" });
    document.getElementById("logo-photo").value = "";
    renderLogoPreview(result.catalog);
    applyBrand(result.catalog);
    showOk(shopOk, "Logo photo removed. The initials box is showing.");
  } catch (error) {
    showError(dashError, error.message);
  }
});

document.getElementById("shop-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  showOk(shopOk, "");
  try {
    await api("/api/admin/shop", {
      method: "PUT",
      body: JSON.stringify({
        shopName: document.getElementById("shop-name").value,
        tagline: document.getElementById("tagline").value,
        about: document.getElementById("about").value,
        pickup: document.getElementById("pickup").value,
        logoColor: document.getElementById("logo-color").value,
      }),
    });
    const logo = document.getElementById("logo-photo").files[0];
    if (logo) {
      const response = await shopFetch("/api/admin/logo", {
        method: "POST",
        headers: { "Content-Type": logo.type || "application/octet-stream" },
        body: logo,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not save the logo photo.");
    }
    const photo = document.getElementById("hero-photo").files[0];
    if (photo) {
      const response = await shopFetch("/api/admin/hero", {
        method: "POST",
        headers: { "Content-Type": photo.type || "application/octet-stream" },
        body: photo,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not save the front page photo.");
      if (data.image) document.getElementById("hero-preview").src = assetUrl(data.image);
    }
    await loadDashboard();
    showOk(shopOk, "Shop text, pickup instructions, logo, and photo saved.");
  } catch (error) {
    showError(dashError, error.message);
  }
});

itemSearch.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 180);
});

document.getElementById("add-deal-btn").addEventListener("click", () => {
  showOk(dealOk, "");
  showError(dealError, "");
  if (dealList.querySelector(".muted")) dealList.replaceChildren();
  dealList.prepend(dealCard({ freeMode: "any", buyQty: 5, freeQty: 1, banner: true }));
});

document.getElementById("clear-suggestions-btn").addEventListener("click", () => {
  clearSuggestions();
});

document.getElementById("add-btn").addEventListener("click", () => {
  showOk(dashOk, "");
  editingId = "";
  itemEditor.replaceChildren(
    itemCard({
      name: "",
      price: 3,
      discountPercent: 0,
      dealBadge: "",
      showDealBanner: false,
      description: "",
      colours: [],
      colourStock: {},
      customDetails: false,
      inStock: true,
      image: "",
    })
  );
  renderItemList();
  itemEditor.scrollIntoView({ behavior: "smooth", block: "nearest" });
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && itemEditor.childElementCount) closeEditor();
});

boot().catch((error) => showError(loginError, error.message));

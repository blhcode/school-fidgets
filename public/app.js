function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

const state = {
  catalog: null,
  qty: {},
  details: {},
  freePicks: {},
};

const freePicksCard = document.getElementById("free-picks");
const freePickList = document.getElementById("free-pick-list");

const itemList = document.getElementById("item-list");
const form = document.getElementById("order-form");
const errorEl = document.getElementById("form-error");
const totalEl = document.getElementById("order-total");
const successEl = document.getElementById("success");
const successCopy = document.getElementById("success-copy");
const savingsEl = document.getElementById("order-savings");
const dealsEl = document.getElementById("order-deals");
const shopStep = document.getElementById("shop-step");
const detailsStep = document.getElementById("details-step");
const pageTitle = document.getElementById("page-title");
const taglineEl = document.getElementById("tagline");

function keyFor(itemId, colour) {
  return `${itemId}::${colour || ""}`;
}

function setError(message) {
  errorEl.hidden = !message;
  errorEl.textContent = message || "";
}

function currentLines() {
  const lines = [];
  for (const item of state.catalog.items) {
    const colours = item.colours && item.colours.length ? item.colours : [""];
    for (const colour of colours) {
      const quantity = state.qty[keyFor(item.id, colour)] || 0;
      if (quantity > 0 && !colourSoldOut(item, colour)) {
        lines.push({
          itemId: item.id,
          colour,
          quantity,
          details: (state.details[item.id] || "").trim(),
          unitPrice: salePrice(item, colour),
          customDetails: Boolean(item.customDetails),
          name: item.name,
        });
      }
    }
  }
  return lines;
}

function currentFreePicks() {
  const picks = [];
  for (const offer of choiceDealOffers(state.catalog, currentLines())) {
    for (let index = 0; index < offer.count; index += 1) {
      const key = `${offer.deal.id}:${index}`;
      const pick = state.freePicks[key];
      if (pick && pick.itemId) picks.push({ dealId: offer.deal.id, ...pick });
    }
  }
  return picks;
}

function renderFreePicks() {
  const offers = choiceDealOffers(state.catalog, currentLines());
  freePicksCard.hidden = !offers.length;
  const keep = {};
  freePickList.replaceChildren();
  for (const offer of offers) {
    for (let index = 0; index < offer.count; index += 1) {
      const key = `${offer.deal.id}:${index}`;
      const current = state.freePicks[key] || {};
      keep[key] = current;
      const wrap = document.createElement("div");
      wrap.className = "free-pick";
      const itemOptions = offer.items
        .map(
          (item) =>
            `<option value="${item.id}" ${item.id === current.itemId ? "selected" : ""}>${item.name}</option>`
        )
        .join("");
      wrap.innerHTML = `
        <label>
          ${offer.deal.badge || "Free item"} ${offer.count > 1 ? `(${index + 1} of ${offer.count})` : ""}
          <select data-pick-item="${key}">
            <option value="">Choose a free item</option>
            ${itemOptions}
          </select>
        </label>
        <div data-pick-extra="${key}"></div>
      `;
      freePickList.append(wrap);
      fillPickExtra(key, current);
    }
  }
  state.freePicks = keep;
  freePickList.querySelectorAll("[data-pick-item]").forEach((select) => {
    select.addEventListener("change", () => {
      const key = select.dataset.pickItem;
      state.freePicks[key] = { itemId: select.value, colour: "", details: "" };
      fillPickExtra(key, state.freePicks[key]);
      updateTotal();
    });
  });
}

function fillPickExtra(key, current) {
  const extra = freePickList.querySelector(`[data-pick-extra="${key}"]`);
  if (!extra) return;
  extra.replaceChildren();
  const item = (state.catalog.items || []).find((entry) => entry.id === current.itemId);
  if (!item) return;
  const colours = item.colours && item.colours.length ? item.colours : [];
  if (colours.length) {
    const label = document.createElement("label");
    label.innerHTML = `Colour
      <select data-pick-colour="${key}">
        <option value="">Choose a colour</option>
        ${colours
          .map((colour) => {
            const soldOut = colourSoldOut(item, colour);
            const left = colourStockLeft(item, colour);
            const extra = soldOut ? " · sold out" : left === null ? "" : ` · ${left} left`;
            return `<option value="${escapeHtml(colour)}" ${colour === current.colour ? "selected" : ""} ${soldOut ? "disabled" : ""}>${escapeHtml(colour)}${extra}</option>`;
          })
          .join("")}
      </select>`;
    extra.append(label);
    label.querySelector("select").addEventListener("change", (event) => {
      state.freePicks[key] = { ...(state.freePicks[key] || {}), colour: event.target.value };
    });
  }
  if (item.customDetails) {
    const label = document.createElement("label");
    label.innerHTML = `${item.customLabel || "Custom details"}
      <input data-pick-details="${key}" maxlength="${item.customMaxLength || 24}" placeholder="${item.customPlaceholder || ""}" value="${current.details || ""}" />`;
    extra.append(label);
    label.querySelector("input").addEventListener("input", (event) => {
      state.freePicks[key] = { ...(state.freePicks[key] || {}), details: event.target.value };
    });
  }
}

function updateTotal() {
  renderFreePicks();
  const priced = priceCart(state.catalog, currentLines(), currentFreePicks());
  totalEl.textContent = money(priced.total);
  savingsEl.hidden = !priced.savings;
  savingsEl.textContent = priced.savings ? `You save ${money(priced.savings)}` : "";
  dealsEl.hidden = !priced.dealsApplied.length;
  dealsEl.textContent = priced.dealsApplied.length
    ? `Deals applied: ${priced.dealsApplied.join(", ")}`
    : "";
}

function changeQty(itemId, colour, delta) {
  const key = keyFor(itemId, colour);
  const item = (state.catalog.items || []).find((entry) => entry.id === itemId);
  if (delta > 0 && colourSoldOut(item, colour)) return;
  const left = colourStockLeft(item, colour);
  let next = Math.max(0, Math.min(20, (state.qty[key] || 0) + delta));
  if (delta > 0 && left !== null) {
    next = Math.min(next, Math.max(0, left));
  }
  state.qty[key] = next;
  const label = document.querySelector(`[data-qty="${key}"]`);
  if (label) label.textContent = String(next);
  updateTotal();
}

function renderItems() {
  itemList.innerHTML = "";
  for (const item of state.catalog.items) {
    const card = document.createElement("article");
    const outOfStock = !itemAvailable(item);
    card.className = `item${outOfStock ? " is-out" : ""}`;

    const colours = item.colours && item.colours.length ? item.colours : [""];
    const colourRows = outOfStock
      ? `<p class="sold-out">Out of stock</p>`
      : colours
          .map((colour) => {
            const key = keyFor(item.id, colour);
            const soldOut = colourSoldOut(item, colour);
            const left = colourStockLeft(item, colour);
            const swatch = colour
              ? `<span class="swatch"><span class="dot" style="background:${colourBackground(
                  item,
                  colour
                )}"></span>${escapeHtml(colour)}</span>`
              : `<span class="swatch">Quantity</span>`;
            if (soldOut) {
              return `
          <div class="colour-row is-sold-out">
            ${swatch}
            <p class="sold-out">Sold out</p>
          </div>
        `;
            }
            return `
          <div class="colour-row">
            ${swatch}
            ${colour ? priceHtml(item, colour) : ""}
            ${left === null ? "" : `<p class="stock-left">${left} left</p>`}
            <div class="stepper">
              <button type="button" data-minus="${key}" aria-label="Fewer ${item.name} ${colour}">−</button>
              <span data-qty="${key}">0</span>
              <button type="button" data-plus="${key}" aria-label="More ${item.name} ${colour}">+</button>
            </div>
          </div>
        `;
          })
          .join("");

    const custom =
      item.customDetails && !outOfStock
        ? `
        <div class="custom-block">
          <label>
            ${item.customLabel || "Custom details"}
            <input
              type="text"
              maxlength="${item.customMaxLength || 24}"
              placeholder="${item.customPlaceholder || ""}"
              data-details="${item.id}"
            />
          </label>
        </div>
      `
        : "";

    const photo = item.image
      ? `<img class="order-thumb" src="${assetUrl(item.image)}" alt="${item.name}" />`
      : `<div class="order-thumb photo-fallback">${item.name}</div>`;
    const badges = productBadges(item, state.catalog.deals || []);

    card.innerHTML = `
      <div class="item-layout">
        ${photo}
        <div>
          <div class="item-top">
            <h3>${item.name}</h3>
            ${priceHtml(item)}
          </div>
          ${badgeHtml(badges)}
          <div class="item-copy"><p>${item.description || ""}</p></div>
          <div class="colour-rows">${colourRows}</div>
          ${custom}
        </div>
      </div>
    `;
    itemList.appendChild(card);
  }

  itemList.querySelectorAll("[data-plus]").forEach((button) => {
    button.addEventListener("click", () => {
      const [itemId, colour] = button.dataset.plus.split("::");
      changeQty(itemId, colour, 1);
    });
  });
  itemList.querySelectorAll("[data-minus]").forEach((button) => {
    button.addEventListener("click", () => {
      const [itemId, colour] = button.dataset.minus.split("::");
      changeQty(itemId, colour, -1);
    });
  });
  itemList.querySelectorAll("[data-details]").forEach((input) => {
    input.addEventListener("input", () => {
      state.details[input.dataset.details] = input.value;
    });
  });
}

async function loadCatalog() {
  const response = await shopFetch("/api/items");
  state.catalog = await response.json();
  document.getElementById("shop-name").textContent = state.catalog.shopName;
  taglineEl.textContent = state.catalog.tagline || "";
  const pickup =
    state.catalog.pickup ||
    "Collect your order at school. Bring the amount shown, and say your name and class when you pick it up.";
  document.getElementById("pickup-copy").textContent = pickup;
  document.getElementById("checkout-pickup").textContent = pickup;
  document.title = state.catalog.shopName;
  renderBanners(state.catalog, document.getElementById("deal-banners"));
  renderItems();
  updateTotal();
}

function validateCart() {
  const lines = currentLines();
  if (!lines.length) {
    setError("Add at least one item.");
    return null;
  }
  const needed = {};
  for (const line of lines) {
    const key = `${line.itemId}::${line.colour || ""}`;
    needed[key] = (needed[key] || 0) + line.quantity;
  }
  for (const pick of currentFreePicks()) {
    const key = `${pick.itemId}::${pick.colour || ""}`;
    needed[key] = (needed[key] || 0) + 1;
  }
  for (const [key, quantity] of Object.entries(needed)) {
    const splitAt = key.indexOf("::");
    const itemId = key.slice(0, splitAt);
    const colour = key.slice(splitAt + 2);
    const item = (state.catalog.items || []).find((entry) => entry.id === itemId);
    const left = colourStockLeft(item, colour);
    if (left !== null && quantity > left) {
      const label = colour ? `${item.name} in ${colour}` : item.name;
      setError(left <= 0 ? `${label} is sold out.` : `Only ${left} ${label} left.`);
      return null;
    }
  }
  for (const line of lines) {
    if (line.customDetails && !line.details) {
      setError(`Fill in the custom details for ${line.name}.`);
      return null;
    }
  }
  const offers = choiceDealOffers(state.catalog, lines);
  const freePicks = currentFreePicks();
  for (const offer of offers) {
    const picks = freePicks.filter((pick) => pick.dealId === offer.deal.id);
    if (picks.length !== offer.count) {
      setError("Choose your free item for the deal.");
      return null;
    }
    for (const pick of picks) {
      const item = state.catalog.items.find((entry) => entry.id === pick.itemId);
      if (!item) {
        setError("Choose your free item for the deal.");
        return null;
      }
      if ((item.colours || []).length && !pick.colour) {
        setError(`Pick a colour for the free ${item.name}.`);
        return null;
      }
      if (colourSoldOut(item, pick.colour)) {
        setError(`${item.name} in ${pick.colour} is sold out.`);
        return null;
      }
      if (item.customDetails && !(pick.details || "").trim()) {
        setError(`Fill in the custom details for the free ${item.name}.`);
        return null;
      }
    }
  }
  return { lines, freePicks };
}

function lineSummary(line) {
  const colour = line.colour ? ` · ${line.colour}` : "";
  const details = line.details ? ` · "${line.details}"` : "";
  const free = line.freeQuantity ? ` · ${line.freeQuantity} free` : "";
  return `${line.quantity} × ${line.name}${colour}${details}${free}`;
}

function renderCheckoutSummary() {
  const lines = currentLines();
  const freePicks = currentFreePicks();
  const priced = priceCart(state.catalog, lines, freePicks);
  const checkoutLines = document.getElementById("checkout-lines");
  checkoutLines.replaceChildren();
  for (const line of priced.lines) {
    const item = document.createElement("li");
    item.textContent = lineSummary(line);
    checkoutLines.append(item);
  }
  for (const pick of freePicks) {
    const item = (state.catalog.items || []).find((entry) => entry.id === pick.itemId);
    if (!item) continue;
    const row = document.createElement("li");
    row.textContent = lineSummary({
      quantity: 1,
      name: item.name,
      colour: pick.colour || "",
      details: (pick.details || "").trim(),
      freeQuantity: 1,
    });
    checkoutLines.append(row);
  }
  document.getElementById("checkout-total").textContent = money(priced.total);
  const checkoutSavings = document.getElementById("checkout-savings");
  const checkoutDeals = document.getElementById("checkout-deals");
  checkoutSavings.hidden = !priced.savings;
  checkoutSavings.textContent = priced.savings ? `You save ${money(priced.savings)}` : "";
  checkoutDeals.hidden = !priced.dealsApplied.length;
  checkoutDeals.textContent = priced.dealsApplied.length
    ? `Deals applied: ${priced.dealsApplied.join(", ")}`
    : "";
}

function showDetailsStep() {
  shopStep.hidden = true;
  detailsStep.hidden = false;
  pageTitle.textContent = "Your details";
  taglineEl.textContent = "Check your order, then add your name and class.";
  document.getElementById("deal-banners").hidden = true;
  renderCheckoutSummary();
  window.scrollTo(0, 0);
}

function showShopStep() {
  detailsStep.hidden = true;
  shopStep.hidden = false;
  pageTitle.textContent = "Place an order";
  taglineEl.textContent = (state.catalog && state.catalog.tagline) || "";
  renderBanners(state.catalog, document.getElementById("deal-banners"));
  window.scrollTo(0, 0);
}

document.getElementById("to-details-btn").addEventListener("click", () => {
  setError("");
  if (!validateCart()) return;
  showDetailsStep();
});

document.getElementById("back-btn").addEventListener("click", () => {
  setError("");
  showShopStep();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setError("");
  if (detailsStep.hidden) {
    if (!validateCart()) return;
    showDetailsStep();
    return;
  }

  const name = document.getElementById("name").value.trim();
  const studentClass = document.getElementById("student-class").value.trim();
  const notes = document.getElementById("order-notes").value.trim();
  const paymentMethod = (form.querySelector('input[name="paymentMethod"]:checked') || {}).value || "";
  const cart = validateCart();

  if (!cart) {
    showShopStep();
    return;
  }
  if (name.length < 2) {
    setError("Please enter your name.");
    return;
  }
  if (!studentClass) {
    setError("Please enter your class.");
    return;
  }
  if (paymentMethod !== "cash") {
    setError("Please choose a payment method.");
    return;
  }

  const submitBtn = document.getElementById("submit-btn");
  submitBtn.disabled = true;
  try {
    const response = await shopFetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        studentClass,
        paymentMethod,
        notes,
        lines: cart.lines.map(({ itemId, colour, quantity, details }) => ({
          itemId,
          colour,
          quantity,
          details,
        })),
        freePicks: cart.freePicks.map((pick) => ({
          dealId: pick.dealId,
          itemId: pick.itemId,
          colour: pick.colour || "",
          details: (pick.details || "").trim(),
        })),
      }),
    });
    const result = await response.json();
    if (!response.ok) {
      setError(result.error || "Could not send that order.");
      return;
    }
    form.hidden = true;
    successEl.hidden = false;
    const pay = money(result.order.total);
    const saved = result.order.savings
      ? ` You saved ${money(result.order.savings)}.`
      : "";
    successCopy.textContent = `Thanks ${result.order.name}. Your order for class ${result.order.studentClass} is in. Please pay ${pay} when you collect it.${saved}`;
  } catch (error) {
    setError("Could not send that order. Try again.");
  } finally {
    submitBtn.disabled = false;
  }
});

document.getElementById("again-btn").addEventListener("click", () => {
  window.location.reload();
});

loadCatalog().catch(() => {
  setError("Could not load the shop items.");
});

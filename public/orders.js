const packList = document.getElementById("pack-list");
const ordersEl = document.getElementById("orders");
const loginCard = document.getElementById("login-card");
const ordersPage = document.getElementById("orders-page");
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");

function money(value) {
  return `$${Number(value).toFixed(value % 1 ? 2 : 0)}`;
}

function lineText(line) {
  const colour = line.colour ? ` · ${line.colour}` : "";
  const details = line.details ? ` · "${line.details}"` : "";
  const free = line.freeQuantity ? ` · ${line.freeQuantity} free` : "";
  return `${line.quantity} × ${line.name}${colour}${details}${free}`;
}

function render(orders) {
  const pack = new Map();
  for (const order of orders) {
    for (const line of order.lines) {
      const key = `${line.name} | ${line.colour || "no colour"} | ${line.details || ""}`;
      pack.set(key, (pack.get(key) || 0) + line.quantity);
    }
  }

  packList.innerHTML = "";
  if (!pack.size) {
    packList.innerHTML = "<li>No orders yet.</li>";
  } else {
    for (const [key, quantity] of pack.entries()) {
      const [name, colour, details] = key.split(" | ");
      const extra = details ? ` · "${details}"` : "";
      const colourText = colour === "no colour" ? "" : ` · ${colour}`;
      const item = document.createElement("li");
      item.textContent = `${quantity} × ${name}${colourText}${extra}`;
      packList.appendChild(item);
    }
  }

  ordersEl.innerHTML = "";
  if (!orders.length) {
    ordersEl.innerHTML = `<article class="card order"><p class="muted">No orders yet.</p></article>`;
    return;
  }

  for (const order of orders) {
    const card = document.createElement("article");
    card.className = "card order";
    const lines = order.lines.map((line) => `<li>${lineText(line)}</li>`).join("");
    card.innerHTML = `
      <div class="section-head row-head">
        <h3>${order.name} · ${order.studentClass}</h3>
        <button type="button" class="secondary deliver-btn">Mark as delivered</button>
      </div>
      <p class="muted">Pay ${money(order.total)}${
        order.savings ? ` · saved ${money(order.savings)}` : ""
      } · ${order.paymentMethod === "cash" || !order.paymentMethod ? "Cash" : order.paymentMethod}</p>
      <ul class="order-lines">${lines}</ul>
    `;
    if (order.notes) {
      const notes = document.createElement("p");
      notes.className = "muted";
      notes.textContent = `Notes: ${order.notes}`;
      card.insertBefore(notes, card.querySelector(".order-lines"));
    }
    card.querySelector(".deliver-btn").addEventListener("click", () => markDelivered(order));
    ordersEl.appendChild(card);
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
  const orderId = order.id;
  const response = await shopFetch(`/api/admin/orders/${orderId}/delivered`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    ordersEl.insertAdjacentHTML(
      "afterbegin",
      `<p class="form-error">${data.error || "Could not mark that order as delivered."}</p>`
    );
    return;
  }
  render(data.orders || []);
}

async function loadOrders() {
  const response = await shopFetch("/api/orders");
  if (response.status === 401) {
    loginCard.hidden = false;
    ordersPage.hidden = true;
    return;
  }
  const data = await response.json();
  loginCard.hidden = true;
  ordersPage.hidden = false;
  render(data.orders || []);
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginError.hidden = true;
  try {
    const response = await shopFetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: document.getElementById("password").value }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      loginError.hidden = false;
      loginError.textContent = data.error || "Wrong password.";
      return;
    }
    if (data.token) saveAdminToken(data.token);
    await loadOrders();
  } catch (error) {
    loginError.hidden = false;
    loginError.textContent = "Could not log in.";
  }
});

loadOrders().catch(() => {
  ordersEl.innerHTML = `<article class="card order"><p class="form-error">Could not load orders.</p></article>`;
});

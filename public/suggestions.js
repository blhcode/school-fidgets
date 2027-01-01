const form = document.getElementById("suggest-form");
const textEl = document.getElementById("suggest-text");
const errorEl = document.getElementById("suggest-error");
const okEl = document.getElementById("suggest-ok");
const listEl = document.getElementById("suggest-list");
let sending = false;

function showError(message) {
  errorEl.hidden = !message;
  errorEl.textContent = message || "";
}

function showOk(message) {
  okEl.hidden = !message;
  okEl.textContent = message || "";
}

function renderGroups(groups) {
  listEl.replaceChildren();
  if (!groups.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No suggestions yet. Be the first to ask for something.";
    listEl.append(empty);
    return;
  }
  for (const group of groups) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "suggest-card";
    button.dataset.text = group.label;
    const count = document.createElement("strong");
    count.textContent = group.count === 1 ? "1 person" : `${group.count} people`;
    const label = document.createElement("span");
    label.textContent = group.label;
    button.append(label, count);
    if (group.voted) {
      button.disabled = true;
      button.classList.add("is-voted");
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "You already asked for this.";
      button.append(note);
    } else {
      button.addEventListener("click", () => sendSuggestion(group.label));
    }
    listEl.append(button);
  }
}

async function loadSuggestions() {
  const deviceId = shopDeviceId();
  const response = await shopFetch(`/api/suggestions?deviceId=${encodeURIComponent(deviceId)}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not load suggestions.");
  renderGroups(data.groups || []);
}

async function loadShopName() {
  try {
    const response = await shopFetch("/api/items");
    const catalog = await response.json();
    if (catalog.shopName) {
      document.getElementById("shop-name").textContent = catalog.shopName;
      document.title = `Suggestions · ${catalog.shopName}`;
    }
  } catch (error) {
    return;
  }
}

async function sendSuggestion(text) {
  if (sending) return;
  showError("");
  showOk("");
  const value = String(text || "").trim();
  if (value.length < 2) {
    showError("Type what you want the shop to offer.");
    return;
  }
  sending = true;
  try {
    const response = await shopFetch("/api/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: value, deviceId: shopDeviceId() }),
    });
    const data = await response.json().catch(() => ({}));
    if (data.groups) renderGroups(data.groups);
    if (response.status === 409 || data.alreadyVoted) {
      textEl.value = "";
      showError(data.error || "You already asked for that.");
      return;
    }
    if (!response.ok) {
      showError(data.error || "Could not send that suggestion.");
      return;
    }
    textEl.value = "";
    const corrected = data.corrected && data.corrected !== value.toLowerCase() ? ` Counted as “${data.corrected}”.` : "";
    showOk(`Thanks. Your suggestion is in.${corrected}`);
  } catch (error) {
    showError("Could not send that suggestion. Try again.");
  } finally {
    sending = false;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  sendSuggestion(textEl.value);
});

loadShopName();
loadSuggestions().catch(() => {
  showError("Could not load suggestions.");
});

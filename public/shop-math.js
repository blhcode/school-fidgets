const DEFAULT_COLOUR_LOOKS = {
  Red: { kind: "solid", color: "#d64545" },
  Blue: { kind: "solid", color: "#2f6fed" },
  Black: { kind: "solid", color: "#222831" },
  Lime: { kind: "solid", color: "#7cb518" },
  Gold: { kind: "solid", color: "#d4a017" },
  Purple: { kind: "solid", color: "#7b4dff" },
  Teal: { kind: "solid", color: "#1f9d8a" },
  Pink: { kind: "solid", color: "#e36bae" },
  Orange: { kind: "solid", color: "#ef7d32" },
  Green: { kind: "solid", color: "#2f9e44" },
  White: { kind: "solid", color: "#f4f1ea" },
  Navy: { kind: "solid", color: "#1d3557" },
  Multicolour: { kind: "gradient", from: "#ef7d32", to: "#7b4dff", angle: 135 },
  Yellow: { kind: "solid", color: "#e6b800" },
  Brown: { kind: "solid", color: "#8b5a2b" },
  Grey: { kind: "solid", color: "#8a8f99" },
  Silver: { kind: "solid", color: "#c0c4cc" },
};

const COLOUR_NAME_ALIASES = {
  multicolor: "Multicolour",
  multicolour: "Multicolour",
  gray: "Grey",
  grey: "Grey",
  color: "Colour",
  colour: "Colour",
};

function titleColourName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function knownColourName(value) {
  const titled = titleColourName(value);
  const key = titled.toLowerCase();
  const compact = key.replace(/\s+/g, "");
  if (COLOUR_NAME_ALIASES[key] || COLOUR_NAME_ALIASES[compact]) {
    return COLOUR_NAME_ALIASES[key] || COLOUR_NAME_ALIASES[compact];
  }
  return Object.keys(DEFAULT_COLOUR_LOOKS).find((name) => name.toLowerCase() === key) || "";
}

function colourEditDistance(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
    }
  }
  return rows[a.length][b.length];
}

function closestKnownColour(value) {
  const key = titleColourName(value).toLowerCase();
  if (key.length < 3) return "";
  const limit = key.length <= 5 ? 1 : 2;
  let best = "";
  let bestDistance = limit + 1;
  for (const name of Object.keys(DEFAULT_COLOUR_LOOKS)) {
    const distance = colourEditDistance(key, name.toLowerCase());
    if (distance > 0 && distance <= limit && distance < bestDistance) {
      best = name;
      bestDistance = distance;
    }
  }
  return best;
}

function cssNamedHex(name) {
  if (typeof document === "undefined") return "";
  const text = String(name || "").trim();
  if (!text) return "";
  const probe = document.createElement("span");
  probe.style.color = "rgb(1, 2, 3)";
  probe.style.color = text;
  if (!probe.style.color || probe.style.color === "rgb(1, 2, 3)") {
    probe.style.color = text.replace(/\s+/g, "");
  }
  if (!probe.style.color || probe.style.color === "rgb(1, 2, 3)") return "";
  probe.hidden = true;
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  const match = computed.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!match) return "";
  return `#${[match[1], match[2], match[3]]
    .map((part) => Number(part).toString(16).padStart(2, "0"))
    .join("")}`;
}

function namedColourLook(name) {
  const known = knownColourName(name);
  if (known && DEFAULT_COLOUR_LOOKS[known]) return { ...DEFAULT_COLOUR_LOOKS[known] };
  const hex = cssNamedHex(name) || cssNamedHex(knownColourName(name) || titleColourName(name));
  return hex ? { kind: "solid", color: hex } : null;
}

function cleanHex(value) {
  const text = String(value || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text.toLowerCase() : "";
}

function colourLook(item, name) {
  const looks = (item && item.colourLooks) || {};
  const storedKey = Object.keys(looks).find((key) => key.toLowerCase() === String(name || "").toLowerCase());
  const stored = (storedKey && looks[storedKey]) || namedColourLook(name) || {};
  const parsedAngle = Number(stored.angle);
  const angle = Math.max(0, Math.min(360, Math.round(Number.isFinite(parsedAngle) ? parsedAngle : 135)));
  if (stored.kind === "gradient") {
    return {
      kind: "gradient",
      from: cleanHex(stored.from) || "#888888",
      to: cleanHex(stored.to) || "#cccccc",
      angle,
    };
  }
  return {
    kind: "solid",
    color: cleanHex(stored.color) || "#8a8f99",
  };
}

function colourBackground(item, name) {
  const look = colourLook(item, name);
  if (look.kind === "gradient") {
    return `linear-gradient(${look.angle}deg, ${look.from}, ${look.to})`;
  }
  return look.color;
}

function money(value) {
  return `$${Number(value).toFixed(value % 1 ? 2 : 0)}`;
}

function discountPercent(item) {
  const percent = Number(item && item.discountPercent) || 0;
  return Math.max(0, Math.min(90, percent));
}

function colourPrice(item, colour) {
  if (colour) {
    const entry = colourEntry(item, colour);
    if (entry && typeof entry === "object" && entry.price !== undefined && entry.price !== null && entry.price !== "") {
      const price = Number(entry.price);
      if (Number.isFinite(price)) return price;
    }
  }
  return Number(item && item.price) || 0;
}

function salePrice(item, colour) {
  const cents = Math.round(colourPrice(item, colour) * 100);
  const percent = discountPercent(item);
  if (!percent) return cents / 100;
  return Math.floor((cents * (100 - percent) + 50) / 100) / 100;
}

function itemPriceBounds(item) {
  const colours = (item && item.colours) || [];
  if (!colours.length) {
    const price = Number(item && item.price) || 0;
    return [price, price];
  }
  const prices = colours.map((colour) => colourPrice(item, colour));
  return [Math.min(...prices), Math.max(...prices)];
}

function priceHtml(item, colour) {
  if (colour) {
    const regular = colourPrice(item, colour);
    const sale = salePrice(item, colour);
    if (discountPercent(item) && sale < regular) {
      return `<span class="price-stack"><s class="old-price">${money(regular)}</s><span class="price">${money(sale)}</span></span>`;
    }
    return `<span class="price">${money(regular)}</span>`;
  }
  const [min, max] = itemPriceBounds(item);
  if (min !== max) {
    const saleMin = salePrice({ ...item, price: min, colours: [] });
    const saleMax = salePrice({ ...item, price: max, colours: [] });
    if (discountPercent(item) && (saleMin < min || saleMax < max)) {
      return `<span class="price-stack"><s class="old-price">${money(min)}–${money(max)}</s><span class="price">${money(saleMin)}–${money(saleMax)}</span></span>`;
    }
    return `<span class="price">${money(min)}–${money(max)}</span>`;
  }
  const regular = min;
  const sale = salePrice({ ...item, price: min, colours: [] });
  if (discountPercent(item) && sale < regular) {
    return `<span class="price-stack"><s class="old-price">${money(regular)}</s><span class="price">${money(sale)}</span></span>`;
  }
  return `<span class="price">${money(regular)}</span>`;
}

function productBadges(item, deals) {
  const badges = [];
  const custom = (item && item.dealBadge) || "";
  const percent = discountPercent(item);
  if (custom) badges.push(custom);
  else if (percent) badges.push(`${percent}% off`);
  for (const deal of deals || []) {
    const mode = dealFreeMode(deal);
    const onList = (deal.freeItemIds || []).includes(item.id);
    if (
      deal.buyItemId === item.id ||
      deal.freeItemId === item.id ||
      mode === "any" ||
      onList
    ) {
      if (deal.badge && !badges.includes(deal.badge)) badges.push(deal.badge);
    }
  }
  return badges;
}

function badgeHtml(badges) {
  if (!badges.length) return "";
  return `<div class="deal-badges">${badges
    .map((badge) => `<span class="deal-badge">${badge}</span>`)
    .join("")}</div>`;
}

function bannerMessages(catalog) {
  const messages = [];
  for (const item of catalog.items || []) {
    if (!item.showDealBanner) continue;
    const badges = productBadges(item, []);
    const label = item.dealBadge || badges[0];
    if (label) messages.push(`${item.name}: ${label}`);
  }
  for (const deal of catalog.deals || []) {
    if (deal.banner) messages.push(deal.bannerText || deal.badge);
  }
  return messages;
}

function renderBanners(catalog, target) {
  if (!target) return;
  const messages = bannerMessages(catalog);
  if (!messages.length) {
    target.hidden = true;
    target.replaceChildren();
    return;
  }
  target.hidden = false;
  target.innerHTML = messages
    .map((message) => `<p class="deal-banner">${message}</p>`)
    .join("");
}

function itemQuantity(lines, itemId) {
  return lines.reduce(
    (sum, line) => sum + (line.itemId === itemId ? Number(line.quantity) || 0 : 0),
    0
  );
}

function dealFreeMode(deal) {
  if (deal && (deal.freeMode === "any" || deal.freeMode === "list" || deal.freeMode === "item")) {
    return deal.freeMode;
  }
  if (deal && (deal.freeItemIds || []).length) return "list";
  return "item";
}

function dealChoiceMode(deal) {
  const mode = dealFreeMode(deal);
  return mode === "any" || mode === "list";
}

function parseStockValue(value) {
  if (value === undefined || value === null || value === "") return null;
  const left = Number(value);
  if (!Number.isFinite(left)) return 0;
  return Math.max(0, Math.floor(left));
}

function productStockLeft(item) {
  if (!item || item.inStock === false) return 0;
  return parseStockValue(item.stock);
}

function colourEntry(item, colour) {
  const stockMap = item && item.colourStock;
  if (!stockMap || !colour) return null;
  if (stockMap[colour]) return stockMap[colour];
  const key = Object.keys(stockMap).find((entry) => entry.toLowerCase() === String(colour).toLowerCase());
  return key ? stockMap[key] : null;
}

function colourStockLeft(item, colour) {
  if (!item) return 0;
  const colours = item.colours || [];
  if (!colours.length || !colour) return productStockLeft(item);
  if (item.colourStock) {
    const entry = colourEntry(item, colour) || {};
    if (entry.soldOut) return 0;
    return parseStockValue(entry.stock);
  }
  if (item.inStock === false) return 0;
  const sold = Array.isArray(item.soldOutColours) ? item.soldOutColours : [];
  if (sold.some((entry) => String(entry).toLowerCase() === String(colour).toLowerCase())) return 0;
  return productStockLeft(item);
}

function stockLeft(item) {
  const colours = (item && item.colours) || [];
  if (!colours.length) return productStockLeft(item);
  let total = 0;
  for (const colour of colours) {
    const left = colourStockLeft(item, colour);
    if (left === null) return null;
    total += left;
  }
  return total;
}

function colourSoldOut(item, colour) {
  if (!colour) return !itemAvailable(item);
  const left = colourStockLeft(item, colour);
  return !(left === null || left > 0);
}

function availableColours(item) {
  return (item && item.colours ? item.colours : []).filter((colour) => !colourSoldOut(item, colour));
}

function itemAvailable(item) {
  const colours = (item && item.colours) || [];
  if (!colours.length) {
    const left = productStockLeft(item);
    return left === null || left > 0;
  }
  return availableColours(item).length > 0;
}

function allowedFreeItems(deal, catalog) {
  const items = (catalog.items || []).filter((item) => itemAvailable(item));
  const mode = dealFreeMode(deal);
  if (mode === "any") return items;
  if (mode === "list") {
    const allowed = new Set(deal.freeItemIds || []);
    return items.filter((item) => allowed.has(item.id));
  }
  return items.filter((item) => item.id === deal.freeItemId);
}

function dealTimes(deal, lines) {
  const buyId = deal.buyItemId || "";
  const freeId = deal.freeItemId || "";
  const buyQty = Number(deal.buyQty) || 1;
  const freeQty = Number(deal.freeQty) || 1;
  if (dealFreeMode(deal) === "item" && buyId && buyId === freeId) {
    return Math.floor(itemQuantity(lines, buyId) / (buyQty + freeQty));
  }
  if (buyId) return Math.floor(itemQuantity(lines, buyId) / buyQty);
  const qualifying = lines.reduce((sum, line) => {
    if (dealFreeMode(deal) === "item" && line.itemId === freeId) return sum;
    return sum + (Number(line.quantity) || 0);
  }, 0);
  return Math.floor(qualifying / buyQty);
}

function choiceDealOffers(catalog, lines) {
  return (catalog.deals || [])
    .filter((deal) => dealChoiceMode(deal) && dealTimes(deal, lines) > 0)
    .map((deal) => ({
      deal,
      count: dealTimes(deal, lines) * (Number(deal.freeQty) || 1),
      items: allowedFreeItems(deal, catalog),
    }));
}

function priceCart(catalog, lines, freePicks = []) {
  const priced = lines.map((line) => {
    const item = (catalog.items || []).find((entry) => entry.id === line.itemId) || {};
    const original = colourPrice(item, line.colour);
    const unit = salePrice(item, line.colour);
    return {
      ...line,
      name: item.name || line.name,
      originalPrice: original,
      unitPrice: unit,
      freeQuantity: 0,
    };
  });

  const chargeable = priced.map((line) => Number(line.quantity) || 0);
  const applied = [];

  for (const deal of catalog.deals || []) {
    if (dealChoiceMode(deal)) continue;
    const freeId = deal.freeItemId || "";
    const freeQty = Number(deal.freeQty) || 1;
    const times = dealTimes(deal, priced);
    let freeLeft = times * freeQty;
    if (freeLeft <= 0) continue;
    let freed = 0;
    priced.forEach((line, index) => {
      if (line.itemId !== freeId || freeLeft <= 0) return;
      const take = Math.min(chargeable[index], freeLeft);
      if (take <= 0) return;
      chargeable[index] -= take;
      freeLeft -= take;
      freed += take;
      line.freeQuantity += take;
    });
    if (freed) applied.push(deal.badge || "Deal");
  }

  let total = 0;
  let savings = 0;
  priced.forEach((line, index) => {
    const quantity = Number(line.quantity) || 0;
    line.chargedQuantity = chargeable[index];
    line.lineTotal = Math.round(line.unitPrice * chargeable[index] * 100) / 100;
    total += line.lineTotal;
    savings += line.originalPrice * quantity - line.lineTotal;
  });

  for (const offer of choiceDealOffers(catalog, lines)) {
    const picks = (freePicks || []).filter((pick) => pick.dealId === offer.deal.id);
    if (picks.length) applied.push(offer.deal.badge || "Deal");
    for (const pick of picks) {
      const item = (catalog.items || []).find((entry) => entry.id === pick.itemId);
      if (!item) continue;
      savings += salePrice(item, pick.colour);
    }
  }

  return {
    lines: priced,
    total: Math.round(total * 100) / 100,
    savings: Math.round(Math.max(savings, 0) * 100) / 100,
    dealsApplied: applied,
  };
}

import { DurableObject } from "cloudflare:workers";
import nspell from "nspell";
import seedCatalog from "./seed.json";
import aff from "./dict/en_AU.aff";
import dic from "./dict/en_AU.dic";

const SPELL = nspell(aff, dic);

const MAX_STOCK = 9999;
const MAX_PHOTO_BYTES = 5_000_000;
const DEFAULT_PICKUP =
  "Collect your order at school. Bring the amount shown, and say your name and class when you pick it up.";
const ALLOWED_ORIGINS = new Set([
  "https://blhcode.github.io",
  "http://127.0.0.1:8788",
  "http://localhost:8788",
]);
const WORD_RE = /[A-Za-z]+/g;

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extra,
    },
  });
}

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
  if (ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Vary"] = "Origin";
  }
  return headers;
}

function withCors(request, response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(request))) {
    headers.set(key, value);
  }
  return new Response(response.body, { status: response.status, headers });
}

function cleanText(value, limit) {
  return String(value || "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .slice(0, limit);
}

function cleanDeviceId(value) {
  const text = String(value || "").trim();
  return /^[A-Za-z0-9_-]{8,80}$/.test(text) ? text : "";
}

function cleanMultiline(value, limit) {
  const lines = String(value || "")
    .split(/\n/)
    .map((line) => line.split(/\s+/).filter(Boolean).join(" "));
  let text = lines.join("\n").trim();
  while (text.includes("\n\n\n")) text = text.replaceAll("\n\n\n", "\n\n");
  return text.slice(0, limit);
}

function slugify(value) {
  let text = "";
  for (const ch of String(value || "").toLowerCase()) {
    text += /[a-z0-9]/.test(ch) ? ch : "-";
  }
  while (text.includes("--")) text = text.replaceAll("--", "-");
  return text.replace(/^-+|-+$/g, "").slice(0, 40) || "item";
}

function uniqueId(base, existing) {
  let candidate = base;
  let n = 2;
  while (existing.has(candidate)) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  return candidate;
}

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

function cleanHex(value, fallback = "") {
  const text = String(value || "").trim();
  if (text.length === 7 && text.startsWith("#") && /^[0-9a-fA-F]+$/.test(text.slice(1))) {
    return text.toLowerCase();
  }
  return fallback;
}

function titleColourName(value) {
  return cleanText(value, 30)
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function canonicalColourName(value) {
  const titled = titleColourName(value);
  const key = titled.toLowerCase();
  const compact = key.replaceAll(" ", "");
  if (COLOUR_NAME_ALIASES[key] || COLOUR_NAME_ALIASES[compact]) {
    return COLOUR_NAME_ALIASES[key] || COLOUR_NAME_ALIASES[compact];
  }
  return Object.keys(DEFAULT_COLOUR_LOOKS).find((name) => name.toLowerCase() === key) || titled;
}

function defaultColourLook(name) {
  const canonical = canonicalColourName(name);
  return { ...(DEFAULT_COLOUR_LOOKS[canonical] || DEFAULT_COLOUR_LOOKS[name] || { kind: "solid", color: "#8a8f99" }) };
}

function parseColourLook(raw, name) {
  const fallback = defaultColourLook(name);
  if (!raw || typeof raw !== "object") return fallback;
  const kind = String(raw.kind || "solid").trim().toLowerCase();
  if (kind === "gradient") {
    const parsed = Number(raw.angle);
    const angle = Number.isFinite(parsed) ? Math.round(parsed) : 135;
    return {
      kind: "gradient",
      from: cleanHex(raw.from, fallback.color || "#888888"),
      to: cleanHex(raw.to, "#cccccc"),
      angle: Math.max(0, Math.min(360, angle)),
    };
  }
  return {
    kind: "solid",
    color: cleanHex(raw.color, fallback.color || "#8a8f99"),
  };
}

function parseColourLooks(value, colours) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const byLower = {};
  for (const [key, raw] of Object.entries(source)) byLower[String(key).toLowerCase()] = raw;
  const looks = {};
  for (const colour of colours || []) {
    const raw = Object.prototype.hasOwnProperty.call(source, colour) ? source[colour] : byLower[colour.toLowerCase()];
    looks[colour] = parseColourLook(raw, colour);
  }
  return looks;
}

function parseColours(value) {
  const parts = Array.isArray(value) ? value : String(value || "").replaceAll("\n", ",").split(",");
  const colours = [];
  const seen = new Set();
  for (const part of parts) {
    const colour = canonicalColourName(part);
    const key = colour.toLowerCase();
    if (colour && !seen.has(key)) {
      colours.push(colour);
      seen.add(key);
    }
  }
  return colours;
}

function parseSoldOutColours(value, colours) {
  const wanted = new Set(parseColours(value).map((colour) => colour.toLowerCase()));
  return (colours || []).filter((colour) => wanted.has(colour.toLowerCase()));
}

function cleanColor(value) {
  const text = String(value || "").trim();
  if (text.length === 7 && text.startsWith("#") && /^[0-9a-fA-F]+$/.test(text.slice(1))) {
    return text.toLowerCase();
  }
  return "#0f7a62";
}

function cleanImage(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text) && text.includes("/images/")) return text;
  const name = text.split("/").pop() || "";
  if (!/\.(jpg|jpeg|png|webp|gif)$/i.test(name)) return "";
  return `/images/${name}`;
}

function detectImageExt(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "png";
  }
  const gif = String.fromCharCode(...bytes.slice(0, 6));
  if (gif === "GIF87a" || gif === "GIF89a") return "gif";
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "webp";
  }
  return "";
}

function parseStock(value) {
  if (value === "" || value === null || value === undefined) return null;
  const stock = Number(value);
  if (!Number.isInteger(stock) || stock < 0 || stock > MAX_STOCK) return false;
  return stock;
}

function productStockLeft(item) {
  if (!item || item.inStock === false) return 0;
  if (!("stock" in item) || item.stock === null || item.stock === undefined) return null;
  const parsed = parseStock(item.stock);
  if (parsed === false || parsed === null) return 0;
  return parsed;
}

function colourEntry(item, colour) {
  const stockMap = item && item.colourStock;
  if (!stockMap || typeof stockMap !== "object" || !colour) return null;
  if (stockMap[colour]) return stockMap[colour];
  const key = Object.keys(stockMap).find((entry) => entry.toLowerCase() === String(colour).toLowerCase());
  return key ? stockMap[key] : null;
}

function colourStockLeft(item, colour) {
  if (!item) return 0;
  const colours = item.colours || [];
  if (!colours.length || !colour) return productStockLeft(item);
  const entry = colourEntry(item, colour);
  if (entry && typeof entry === "object") {
    if (entry.soldOut) return 0;
    if (!("stock" in entry) || entry.stock === null || entry.stock === undefined) return null;
    const parsed = parseStock(entry.stock);
    if (parsed === false || parsed === null) return 0;
    return parsed;
  }
  if (item.inStock === false) return 0;
  const sold = new Set((item.soldOutColours || []).map((value) => String(value).toLowerCase()));
  if (sold.has(String(colour).toLowerCase())) return 0;
  return productStockLeft(item);
}

function colourSoldOut(item, colour) {
  if (!colour) return !itemAvailable(item);
  const left = colourStockLeft(item, colour);
  return !(left === null || left > 0);
}

function itemAvailable(item) {
  const colours = (item && item.colours) || [];
  if (!colours.length) {
    const left = productStockLeft(item);
    return left === null || left > 0;
  }
  return colours.some((colour) => !colourSoldOut(item, colour));
}

function migrateItemStock(item) {
  const colours = (item && item.colours) || [];
  if (!colours.length) {
    delete item.colourStock;
    delete item.soldOutColours;
    return item;
  }
  const existing = item.colourStock && typeof item.colourStock === "object" ? item.colourStock : {};
  const sold = new Set((item.soldOutColours || []).map((colour) => String(colour).toLowerCase()));
  const productOut = item.inStock === false;
  let productStock = "stock" in item ? parseStock(item.stock) : null;
  if (productStock === false) productStock = 0;
  const colourStock = {};
  for (const colour of colours) {
    let raw = existing[colour];
    if (raw == null) {
      const match = Object.keys(existing).find((key) => key.toLowerCase() === colour.toLowerCase());
      raw = match ? existing[match] : null;
    }
    let stock = null;
    let soldOut = false;
    if (raw && typeof raw === "object") {
      stock = "stock" in raw ? parseStock(raw.stock) : null;
      if (stock === false) stock = 0;
      soldOut = Boolean(raw.soldOut) || stock === 0;
    } else if (raw != null) {
      stock = parseStock(raw);
      if (stock === false) stock = 0;
      soldOut = stock === 0;
    } else {
      stock = productStock;
      soldOut = productOut || sold.has(colour.toLowerCase()) || stock === 0;
    }
    const entry = { soldOut: Boolean(soldOut) };
    if (stock !== null) entry.stock = stock;
    if (raw && typeof raw === "object" && "price" in raw) {
      const price = parseColourPrice(raw.price);
      if (price !== false && price !== null) entry.price = price;
    }
    colourStock[colour] = entry;
  }
  item.colourStock = colourStock;
  delete item.stock;
  delete item.soldOutColours;
  item.inStock = itemAvailable(item);
  return item;
}

function parseColourStock(raw, colours, name) {
  const source = raw && typeof raw === "object" ? raw : {};
  const colourStock = {};
  for (const colour of colours) {
    let entryRaw = source[colour];
    if (entryRaw == null) {
      const match = Object.keys(source).find((key) => key.toLowerCase() === colour.toLowerCase());
      entryRaw = match ? source[match] : {};
    }
    if (!entryRaw || typeof entryRaw !== "object") entryRaw = { stock: entryRaw };
    const stock = "stock" in entryRaw ? parseStock(entryRaw.stock) : null;
    if (stock === false) {
      return [null, `How many available for ${name} in ${colour} must be between 0 and ${MAX_STOCK}.`];
    }
    const soldOut = Boolean(entryRaw.soldOut) || stock === 0;
    const entry = { soldOut };
    if (stock !== null) entry.stock = stock;
    if ("price" in entryRaw) {
      const price = parseColourPrice(entryRaw.price);
      if (price === false) {
        return [null, `Price for ${name} in ${colour} must be between $0 and $100.`];
      }
      if (price !== null) entry.price = price;
    }
    colourStock[colour] = entry;
  }
  return [colourStock, null];
}

function neededStock(lines) {
  const counts = {};
  for (const line of lines) {
    const key = `${String(line.itemId || "")}::${String(line.colour || "")}`;
    counts[key] = (counts[key] || 0) + Number(line.quantity || 0);
  }
  return counts;
}

function stockError(lines, byId) {
  for (const [key, needed] of Object.entries(neededStock(lines))) {
    const splitAt = key.indexOf("::");
    const itemId = splitAt === -1 ? key : key.slice(0, splitAt);
    const colour = splitAt === -1 ? "" : key.slice(splitAt + 2);
    const item = byId[itemId];
    if (!item) return "One of the items is no longer in the shop.";
    const left = colourStockLeft(item, colour);
    if (left === null) continue;
    if (needed > left) {
      const label = colour ? `${item.name} in ${colour}` : item.name;
      if (left <= 0) return colour ? `${label} is sold out.` : `${item.name} is out of stock.`;
      const noun = left === 1 ? "one" : String(left);
      return `Only ${noun} ${label} left.`;
    }
  }
  return null;
}

function deductStock(catalog, lines) {
  const counts = neededStock(lines);
  for (const item of catalog.items || []) {
    migrateItemStock(item);
    const colours = item.colours || [];
    if (colours.length) {
      const stockMap = item.colourStock || {};
      for (const colour of colours) {
        const needed = counts[`${item.id}::${colour}`] || 0;
        const entry = stockMap[colour];
        if (!needed || !entry || typeof entry !== "object") continue;
        if (!("stock" in entry) || entry.stock === null || entry.stock === undefined) continue;
        const left = parseStock(entry.stock);
        if (left === false || left === null) continue;
        entry.stock = Math.max(0, left - needed);
        if (entry.stock === 0) entry.soldOut = true;
      }
      item.inStock = itemAvailable(item);
      continue;
    }
    const needed = counts[`${item.id}::`] || 0;
    if (!needed || !("stock" in item) || item.stock === null || item.stock === undefined) continue;
    const left = parseStock(item.stock);
    if (left === false || left === null) continue;
    item.stock = Math.max(0, left - needed);
    if (item.stock === 0) item.inStock = false;
  }
}

function moneyCents(value) {
  return Math.round(Number(value || 0) * 100);
}

function parseColourPrice(value) {
  if (value === "" || value === null || value === undefined) return null;
  const price = Math.round(Number(value) * 100) / 100;
  if (!Number.isFinite(price) || price < 0 || price > 100) return false;
  return price;
}

function colourPrice(item, colour = "") {
  if (colour) {
    const entry = colourEntry(item, colour);
    if (entry && typeof entry === "object" && "price" in entry) {
      const parsed = parseColourPrice(entry.price);
      if (parsed !== false && parsed !== null) return parsed;
    }
  }
  return Math.round(Number(item.price || 0) * 100) / 100;
}

function salePrice(item, colour = "") {
  const cents = moneyCents(colourPrice(item, colour));
  let percent = Number.parseInt(item.discountPercent || 0, 10);
  if (!Number.isFinite(percent)) percent = 0;
  percent = Math.max(0, Math.min(percent, 90));
  if (percent <= 0) return cents / 100;
  return Math.floor((cents * (100 - percent) + 50) / 100) / 100;
}

function dealFreeMode(deal) {
  const mode = String((deal || {}).freeMode || "").trim();
  if (mode === "any" || mode === "list" || mode === "item") return mode;
  if ((deal || {}).freeItemIds) return "list";
  return "item";
}

function dealChoiceMode(deal) {
  const mode = dealFreeMode(deal);
  return mode === "any" || mode === "list";
}

function allowedFreeIds(deal, catalog) {
  const items = (catalog.items || []).filter((item) => item.id && itemAvailable(item));
  const mode = dealFreeMode(deal);
  if (mode === "any") return items.map((item) => item.id);
  if (mode === "list") {
    const allowed = new Set((deal.freeItemIds || []).map((itemId) => String(itemId)));
    return items.filter((item) => allowed.has(item.id)).map((item) => item.id);
  }
  const freeId = String(deal.freeItemId || "");
  return freeId ? [freeId] : [];
}

function normalizeDeal(raw, existingIds, itemIds, keepId = null) {
  const badge = cleanText(raw.badge, 60);
  if (badge.length < 2) return [null, "Each deal needs a short label, like Buy one get one free."];
  let dealId = keepId || cleanText(raw.id, 40) || slugify(badge);
  dealId = slugify(dealId);
  if (!keepId) dealId = uniqueId(dealId, existingIds);

  const buyItem = cleanText(raw.buyItemId, 40);
  if (buyItem && !itemIds.has(buyItem)) {
    return [null, "Pick a product for the buy part of the deal, or choose any items."];
  }
  const freeMode = cleanText(raw.freeMode, 10) || (raw.freeItemIds ? "list" : "item");
  if (!["item", "any", "list"].includes(freeMode)) {
    return [null, "Choose whether the free item is a certain product, any item, or from a list."];
  }
  let freeItem = cleanText(raw.freeItemId, 40);
  const freeIds = [];
  if (freeMode === "item") {
    if (!itemIds.has(freeItem)) return [null, "Pick which product is free."];
  } else if (freeMode === "list") {
    const rawIds = raw.freeItemIds || [];
    if (!Array.isArray(rawIds)) return [null, "Pick the items that can be free."];
    for (const itemId of rawIds) {
      const cleaned = cleanText(itemId, 40);
      if (itemIds.has(cleaned) && !freeIds.includes(cleaned)) freeIds.push(cleaned);
    }
    if (!freeIds.length) return [null, "Pick at least one item that can be free."];
    freeItem = "";
  } else {
    freeItem = "";
  }
  const buyQty = Number.parseInt(raw.buyQty || 1, 10);
  const freeQty = Number.parseInt(raw.freeQty || 1, 10);
  if (!Number.isInteger(buyQty) || !Number.isInteger(freeQty)) {
    return [null, "Deal quantities must be whole numbers."];
  }
  if (buyQty < 1 || buyQty > 20 || freeQty < 1 || freeQty > 20) {
    return [null, "Deal quantities must be between 1 and 20."];
  }
  const bannerText = cleanText(raw.bannerText, 120) || badge;
  return [
    {
      id: dealId,
      type: "buy_get",
      badge,
      banner: Boolean(raw.banner),
      bannerText,
      buyItemId: buyItem,
      buyQty,
      freeMode,
      freeItemId: freeItem,
      freeItemIds: freeIds,
      freeQty,
    },
    null,
  ];
}

function syncItemDeal(catalog, item, raw) {
  const itemId = item.id;
  const deals = (catalog.deals || []).filter(
    (deal) => !(dealFreeMode(deal) === "item" && deal.freeItemId === itemId)
  );
  catalog.deals = deals;
  if (!raw.freeDealEnabled) return null;

  let buyItem = cleanText(raw.freeDealBuyItemId, 40);
  if (buyItem === "__self__") buyItem = itemId;
  const buyQty = Number.parseInt(raw.freeDealBuyQty || 1, 10);
  const freeQty = Number.parseInt(raw.freeDealFreeQty || 1, 10);
  if (!Number.isInteger(buyQty) || !Number.isInteger(freeQty)) {
    return "Free deal quantities must be whole numbers.";
  }
  const names = Object.fromEntries((catalog.items || []).map((entry) => [entry.id, entry.name || entry.id]));
  const defaultBadge = buyItem
    ? `Buy ${buyQty} ${names[buyItem] || "that item"}, get ${item.name} free`
    : `Buy ${buyQty} items, get ${item.name} free`;
  const badge = cleanText(raw.freeDealBadge, 60) || defaultBadge;
  const bannerText = cleanText(raw.freeDealBannerText, 120) || badge;
  const [deal, error] = normalizeDeal(
    {
      id: `free-${itemId}`,
      badge,
      banner: Boolean(raw.freeDealBanner),
      bannerText,
      buyItemId: buyItem,
      buyQty,
      freeMode: "item",
      freeItemId: itemId,
      freeQty,
    },
    new Set(deals.map((existing) => existing.id).filter(Boolean)),
    new Set((catalog.items || []).map((entry) => entry.id).filter(Boolean)),
    `free-${itemId}`
  );
  if (error) return error;
  deals.push(deal);
  catalog.deals = deals;
  return null;
}

function itemQuantity(lines, itemId) {
  return lines
    .filter((line) => line.itemId === itemId)
    .reduce((sum, line) => sum + Number(line.quantity || 0), 0);
}

function paidLines(lines) {
  return lines.filter((line) => !line.gift);
}

function dealTimes(deal, lines) {
  const buyId = String(deal.buyItemId || "");
  const freeId = String(deal.freeItemId || "");
  const buyQty = Number.parseInt(deal.buyQty || 1, 10);
  const freeQty = Number.parseInt(deal.freeQty || 1, 10);
  if (!Number.isInteger(buyQty) || !Number.isInteger(freeQty) || buyQty < 1 || freeQty < 1) return 0;
  const counted = paidLines(lines);
  if (dealFreeMode(deal) === "item" && buyId && buyId === freeId) {
    return Math.floor(itemQuantity(counted, buyId) / (buyQty + freeQty));
  }
  if (buyId) return Math.floor(itemQuantity(counted, buyId) / buyQty);
  let qualifying = 0;
  if (dealFreeMode(deal) === "item") {
    qualifying = counted
      .filter((line) => line.itemId !== freeId)
      .reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  } else {
    qualifying = counted.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  }
  return Math.floor(qualifying / buyQty);
}

function pruneDealsForItem(deals, itemId) {
  const kept = [];
  for (const deal of deals) {
    if (deal.buyItemId === itemId) continue;
    const mode = dealFreeMode(deal);
    if (mode === "item" && deal.freeItemId === itemId) continue;
    if (mode === "list") {
      const ids = (deal.freeItemIds || []).filter((entry) => entry !== itemId);
      if (!ids.length) continue;
      kept.push({ ...deal, freeItemIds: ids });
      continue;
    }
    kept.push(deal);
  }
  return kept;
}

function addChoiceGifts(lines, catalog, rawPicks) {
  if (rawPicks == null) rawPicks = [];
  if (!Array.isArray(rawPicks)) return "Choose your free items.";
  const byId = Object.fromEntries((catalog.items || []).filter((item) => item.id).map((item) => [item.id, item]));
  const picksByDeal = {};
  for (const raw of rawPicks) {
    if (!raw || typeof raw !== "object") return "Choose your free items.";
    const dealId = String(raw.dealId || "");
    (picksByDeal[dealId] ||= []).push(raw);
  }
  for (const deal of catalog.deals || []) {
    if (deal.type !== "buy_get" || !dealChoiceMode(deal)) continue;
    const needed = dealTimes(deal, lines) * Number(deal.freeQty || 1);
    if (needed <= 0) continue;
    const picks = picksByDeal[String(deal.id || "")] || [];
    const label = deal.badge || "the deal";
    if (picks.length !== needed) {
      const noun = needed === 1 ? "item" : "items";
      return `Choose ${needed} free ${noun} for ${label}.`;
    }
    const allowed = new Set(allowedFreeIds(deal, catalog));
    for (const raw of picks) {
      const itemId = String(raw.itemId || "");
      const item = byId[itemId];
      if (!item || !allowed.has(itemId)) return "Pick a free item from the deal list.";
      if (!itemAvailable(item)) return `${item.name} is out of stock.`;
      const colours = item.colours || [];
      let colour = cleanText(raw.colour, 30);
      if (colours.length) {
        if (!colours.includes(colour)) return `Pick a colour for the free ${item.name}.`;
        if (colourSoldOut(item, colour)) return `${item.name} in ${colour} is sold out.`;
      } else {
        colour = "";
      }
      let details = "";
      if (item.customDetails) {
        const maxLen = Number(item.customMaxLength || 24);
        details = cleanText(raw.details, maxLen);
        if (!details) {
          const customLabel = item.customLabel || "custom details";
          return `Fill in ${customLabel.toLowerCase()} for the free ${item.name}.`;
        }
      }
      lines.push({
        itemId,
        name: item.name,
        colour,
        quantity: 1,
        details,
        originalPrice: colourPrice(item, colour),
        unitPrice: salePrice(item, colour),
        discountPercent: Number(item.discountPercent || 0),
        freeQuantity: 1,
        gift: true,
        dealId: deal.id,
      });
    }
  }
  return null;
}

function applyDeals(lines, catalog) {
  const deals = catalog.deals || [];
  const chargeable = lines.map((line) => (line.gift ? 0 : Number(line.quantity || 0)));
  const applied = [];
  for (const line of lines) {
    if (line.gift) line.freeQuantity = Number(line.quantity || 0);
  }
  for (const deal of deals) {
    if (deal.type !== "buy_get" || dealChoiceMode(deal)) continue;
    const freeId = String(deal.freeItemId || "");
    const freeQty = Number.parseInt(deal.freeQty || 1, 10);
    if (!Number.isInteger(freeQty) || freeQty < 1 || !freeId) continue;
    const times = dealTimes(deal, lines);
    let freeLeft = times * freeQty;
    if (freeLeft <= 0) continue;
    let freed = 0;
    lines.forEach((line, index) => {
      if (line.gift || line.itemId !== freeId || freeLeft <= 0) return;
      const take = Math.min(chargeable[index], freeLeft);
      if (take <= 0) return;
      chargeable[index] -= take;
      freeLeft -= take;
      freed += take;
      line.freeQuantity = Number(line.freeQuantity || 0) + take;
    });
    if (freed) applied.push(deal.badge || "Deal");
  }
  for (const deal of deals) {
    if (deal.type !== "buy_get" || !dealChoiceMode(deal)) continue;
    if (lines.some((line) => line.gift && line.dealId === deal.id)) applied.push(deal.badge || "Deal");
  }
  let total = 0;
  let savings = 0;
  lines.forEach((line, index) => {
    const unit = Number(line.unitPrice || 0);
    const original = Number(line.originalPrice || unit);
    const quantity = Number(line.quantity || 0);
    const charged = chargeable[index];
    line.chargedQuantity = charged;
    line.freeQuantity = Number(line.freeQuantity || 0);
    line.lineTotal = Math.round(unit * charged * 100) / 100;
    total += line.lineTotal;
    if (line.gift) savings += Math.round(unit * quantity * 100) / 100;
    else savings += Math.round((original * quantity - line.lineTotal) * 100) / 100;
  });
  return {
    total: Math.round(total * 100) / 100,
    savings: Math.round(Math.max(savings, 0) * 100) / 100,
    dealsApplied: applied,
  };
}

function normalizeItem(raw, existingIds, keepId = null) {
  const name = cleanText(raw.name, 60);
  if (!name) return [null, "Each item needs a name."];
  const price = Math.round(Number(raw.price) * 100) / 100;
  if (!Number.isFinite(price)) return [null, `Check the price for ${name}.`];
  if (price < 0 || price > 100) return [null, `Price for ${name} must be between $0 and $100.`];
  let itemId = keepId || cleanText(raw.id, 40) || slugify(name);
  itemId = slugify(itemId);
  if (!keepId) itemId = uniqueId(itemId, existingIds);
  const custom = Boolean(raw.customDetails);
  const discount = Number.parseInt(raw.discountPercent || 0, 10);
  if (!Number.isInteger(discount)) return [null, `Check the discount for ${name}.`];
  if (discount < 0 || discount > 90) {
    return [null, `Discount for ${name} must be between 0 and 90 percent.`];
  }
  const item = {
    id: itemId,
    name,
    description: cleanText(raw.description, 240),
    price,
    discountPercent: discount,
    dealBadge: cleanText(raw.dealBadge, 40),
    showDealBanner: Boolean(raw.showDealBanner),
    colours: parseColours(raw.colours),
    customDetails: custom,
    inStock: raw.inStock !== false,
    image: cleanImage(raw.image),
  };
  if (item.colours.length) {
    const [colourStock, colourError] = parseColourStock(raw.colourStock, item.colours, name);
    if (colourError) return [null, colourError];
    item.colourStock = colourStock;
    item.colourLooks = parseColourLooks(raw.colourLooks, item.colours);
    item.inStock = itemAvailable(item);
  } else if ("stock" in raw) {
    const stock = parseStock(raw.stock);
    if (stock === false) return [null, `How many available for ${name} must be between 0 and ${MAX_STOCK}.`];
    if (stock !== null) {
      item.stock = stock;
      if (stock === 0) item.inStock = false;
    }
  }
  if (custom) {
    item.customLabel = cleanText(raw.customLabel, 60) || "Custom details";
    item.customPlaceholder = cleanText(raw.customPlaceholder, 60);
    let maxLen = Number.parseInt(raw.customMaxLength || 24, 10);
    if (!Number.isInteger(maxLen)) maxLen = 24;
    item.customMaxLength = Math.max(1, Math.min(maxLen, 80));
  }
  return [item, null];
}

function catalogWords(catalog) {
  const words = new Set();
  for (const item of catalog.items || []) {
    const bits = [item.name, item.description, item.dealBadge, ...(item.colours || [])];
    for (const bit of bits) {
      for (const part of String(bit || "").match(WORD_RE) || []) {
        if (part.length > 2) words.add(part.toLowerCase());
      }
    }
  }
  return words;
}

function editDistance(left, right) {
  if (left === right) return 0;
  if (!left) return right.length;
  if (!right) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 0; i < left.length; i += 1) {
    const current = [i + 1];
    for (let j = 0; j < right.length; j += 1) {
      const insert = current[j] + 1;
      const del = previous[j + 1] + 1;
      const replace = previous[j] + (left[i] === right[j] ? 0 : 1);
      current.push(Math.min(insert, del, replace));
    }
    previous = current;
  }
  return previous[previous.length - 1];
}

function closestWord(word, choices, limit = 2) {
  let best = null;
  let bestDistance = limit + 1;
  for (const choice of choices) {
    if (Math.abs(choice.length - word.length) > limit) continue;
    const distance = editDistance(word, choice);
    if (distance < bestDistance) {
      best = choice;
      bestDistance = distance;
    }
  }
  if (best === null || bestDistance > limit || bestDistance === 0) return null;
  return best;
}

function addSpellWords(words) {
  for (const word of words) SPELL.add(word);
}

function correctQuery(query, catalog) {
  const vocab = catalogWords(catalog);
  addSpellWords(vocab);
  const corrected = [];
  for (const token of String(query || "").toLowerCase().match(WORD_RE) || []) {
    if (vocab.has(token) || SPELL.correct(token)) {
      corrected.push(token);
      continue;
    }
    const catalogHit = closestWord(token, vocab);
    if (catalogHit) {
      corrected.push(catalogHit);
      continue;
    }
    const pick = (SPELL.suggest(token) || []).find((suggestion) => !suggestion.includes(" "));
    corrected.push((pick || token).toLowerCase());
  }
  return corrected.join(" ");
}

function suggestionVocab(catalog, entries) {
  const words = catalogWords(catalog);
  for (const entry of entries || []) {
    for (const part of String(entry.corrected || "").match(WORD_RE) || []) {
      if (part.length > 2) words.add(part.toLowerCase());
    }
  }
  return words;
}

function suggestionLimit(word) {
  return word.length <= 5 ? 1 : 2;
}

function closeEnough(word, pick) {
  if (!pick || pick.includes(" ")) return false;
  return editDistance(word, pick.toLowerCase()) <= suggestionLimit(word);
}

function colourSpellWords() {
  return new Set(Object.keys(DEFAULT_COLOUR_LOOKS).map((name) => name.toLowerCase()));
}

function colourPrefixPending(token) {
  const lower = String(token || "").toLowerCase();
  const names = new Set([
    ...colourSpellWords(),
    ...Object.keys(COLOUR_NAME_ALIASES),
    ...Object.values(COLOUR_NAME_ALIASES).map((name) => name.toLowerCase()),
  ]);
  return [...names].some((name) => name.startsWith(lower) && name !== lower);
}

function hunspellColourPick(token, complete = true) {
  const lower = String(token || "").toLowerCase();
  const alias = COLOUR_NAME_ALIASES[lower];
  if (alias) return alias.toLowerCase();
  const colours = colourSpellWords();
  addSpellWords(colours);
  if (colours.has(lower) || SPELL.correct(lower)) return lower;
  if (!complete && colourPrefixPending(lower)) return lower;
  const suggestions = [];
  for (const suggestion of SPELL.suggest(lower) || []) {
    if (suggestion.includes(" ") || suggestion.includes("-")) continue;
    const pick = suggestion.toLowerCase();
    if (pick === lower || !closeEnough(lower, pick)) continue;
    if (colours.has(pick) || SPELL.correct(pick)) suggestions.push(pick);
  }
  const colourHits = suggestions.filter((pick) => colours.has(pick));
  if (colourHits.length) return colourHits[0];
  const sameStart = suggestions.filter((pick) => pick.slice(0, 1) === lower.slice(0, 1));
  if (sameStart.length) return sameStart[0];
  return suggestions[0] || lower;
}

function correctColourName(text, complete = true) {
  return (String(text || "").match(WORD_RE) || [])
    .map((token) => hunspellColourPick(token, complete))
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function correctSuggestion(text, catalog, entries) {
  const vocab = suggestionVocab(catalog, entries);
  addSpellWords(vocab);
  const corrected = [];
  for (const token of String(text || "").toLowerCase().match(WORD_RE) || []) {
    if (vocab.has(token) || SPELL.correct(token)) {
      corrected.push(token);
      continue;
    }
    const catalogHit = closestWord(token, vocab, suggestionLimit(token));
    if (catalogHit) {
      corrected.push(catalogHit);
      continue;
    }
    const pick = (SPELL.suggest(token) || []).find((suggestion) => closeEnough(token, suggestion));
    corrected.push((pick || token).toLowerCase());
  }
  return corrected.join(" ");
}

function similarSuggestion(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  if (left.replace(/s$/, "") === right.replace(/s$/, "") && Math.min(left.length, right.length) > 3) return true;
  const limit = Math.max(left.length, right.length) <= 6 ? 1 : 2;
  if (Math.abs(left.length - right.length) > limit) return false;
  return editDistance(left, right) <= limit;
}

function suggestionKey(entry) {
  return String(entry.corrected || entry.text || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

function groupSuggestions(entries, deviceId = "") {
  const groups = [];
  for (const entry of entries || []) {
    const key = suggestionKey(entry);
    if (!key) continue;
    let match = groups.find((group) => similarSuggestion(group.key, key));
    if (!match) {
      match = { key, label: key, count: 0, examples: [], voters: new Set() };
      groups.push(match);
    }
    match.count += 1;
    const voter = cleanDeviceId(entry.deviceId);
    if (voter) match.voters.add(voter);
    const original = cleanText(entry.text, 80);
    if (original && !match.examples.includes(original)) match.examples.push(original);
    if (key !== match.key && key.length < match.key.length) match.label = key;
  }
  const publicGroups = groups.map((group) => {
    const item = {
      key: group.key,
      label: group.label,
      count: group.count,
      examples: group.examples,
    };
    if (deviceId) item.voted = group.voters.has(deviceId);
    return item;
  });
  publicGroups.sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
  return publicGroups;
}

function alreadyVoted(entries, corrected, deviceId) {
  if (!deviceId) return false;
  const key = String(corrected || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  if (!key) return false;
  return groupSuggestions(entries, deviceId).some(
    (group) => group.voted && similarSuggestion(group.key, key)
  );
}

function safeEqual(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i += 1) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

function randomToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class Shop extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS images (
        name TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        bytes BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY
      );
    `);
  }

  readJson(key, fallback) {
    const row = this.ctx.storage.sql.exec("SELECT value FROM kv WHERE key = ?", key).toArray()[0];
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch {
      return fallback;
    }
  }

  writeJson(key, value) {
    this.ctx.storage.sql.exec(
      "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      JSON.stringify(value)
    );
  }

  loadCatalog() {
    let catalog = this.readJson("catalog", null);
    if (!catalog) {
      catalog = structuredClone(seedCatalog);
      this.writeJson("catalog", catalog);
    }
    if (!String(catalog.pickup || "").trim()) catalog.pickup = DEFAULT_PICKUP;
    const items = catalog.items || [];
    for (const item of items) migrateItemStock(item);
    const byId = Object.fromEntries(items.filter((item) => item.id).map((item) => [item.id, item]));
    return [catalog, byId];
  }

  saveCatalog(catalog) {
    this.writeJson("catalog", catalog);
  }

  loadOrders() {
    return this.readJson("orders", []);
  }

  saveOrders(orders) {
    this.writeJson("orders", orders);
  }

  isAdmin(request) {
    const header = request.headers.get("Authorization") || "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7) : "";
    const cookie = request.headers.get("Cookie") || "";
    let cookieToken = "";
    for (const part of cookie.split(";")) {
      const [name, ...rest] = part.trim().split("=");
      if (name === "fidget_admin") cookieToken = rest.join("=");
    }
    const token = bearer || cookieToken;
    if (!token) return false;
    const row = this.ctx.storage.sql.exec("SELECT token FROM sessions WHERE token = ?", token).toArray()[0];
    return Boolean(row);
  }

  requireAdmin(request) {
    if (this.isAdmin(request)) return null;
    return json({ error: "Please log in to the dashboard." }, 401);
  }

  async readBody(request, limit = 50000) {
    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > limit) return [null, "Request is too large."];
    try {
      const text = new TextDecoder().decode(buffer) || "{}";
      return [JSON.parse(text), null];
    } catch {
      return [null, "Could not read that request."];
    }
  }

  async readRaw(request) {
    const buffer = await request.arrayBuffer();
    if (!buffer.byteLength) return [null, "Choose a photo first."];
    if (buffer.byteLength > MAX_PHOTO_BYTES) return [null, "That photo is too large. Use a photo under 5 MB."];
    return [new Uint8Array(buffer), null];
  }

  savePhoto(prefix, data, previous, origin) {
    const ext = detectImageExt(data);
    if (!ext) return [null, "Use a JPG, PNG, WEBP, or GIF photo."];
    const filename = `${prefix}-${randomToken().slice(0, 8)}.${ext}`;
    const type = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
    this.ctx.storage.sql.exec(
      "INSERT INTO images (name, type, bytes) VALUES (?, ?, ?)",
      filename,
      type,
      data
    );
    const previousName = String(previous || "").split("/").pop() || "";
    if (previousName && previousName !== filename && previousName.startsWith(prefix)) {
      this.ctx.storage.sql.exec("DELETE FROM images WHERE name = ?", previousName);
    }
    return [`${origin}/images/${filename}`, null];
  }

  validateOrder(payload) {
    const [catalog, byId] = this.loadCatalog();
    const name = cleanText(payload.name, 40);
    const studentClass = cleanText(payload.studentClass, 20);
    const paymentMethod = cleanText(payload.paymentMethod || "cash", 20).toLowerCase();
    const notes = cleanMultiline(payload.notes, 200);
    if (name.length < 2) return [null, "Please enter your name."];
    if (!studentClass) return [null, "Please enter your class."];
    if (paymentMethod !== "cash") return [null, "Cash is the only payment method right now."];
    const rawLines = payload.lines || [];
    if (!Array.isArray(rawLines) || !rawLines.length) return [null, "Add at least one item."];
    const lines = [];
    for (const raw of rawLines) {
      const itemId = String(raw.itemId || "");
      const item = byId[itemId];
      if (!item) return [null, "One of the items is no longer in the shop."];
      if (!itemAvailable(item)) return [null, `${item.name} is out of stock.`];
      const quantity = Number.parseInt(raw.quantity, 10);
      if (!Number.isInteger(quantity)) return [null, `Check the quantity for ${item.name}.`];
      if (quantity < 1 || quantity > 20) return [null, `Quantity for ${item.name} must be between 1 and 20.`];
      const colours = item.colours || [];
      let colour = cleanText(raw.colour, 30);
      if (colours.length) {
        if (!colours.includes(colour)) return [null, `Pick a colour for ${item.name}.`];
        if (colourSoldOut(item, colour)) return [null, `${item.name} in ${colour} is sold out.`];
      } else {
        colour = "";
      }
      let details = "";
      if (item.customDetails) {
        const maxLen = Number(item.customMaxLength || 24);
        details = cleanText(raw.details, maxLen);
        if (!details) {
          const label = item.customLabel || "custom details";
          return [null, `Fill in ${label.toLowerCase()} for ${item.name}.`];
        }
      }
      lines.push({
        itemId,
        name: item.name,
        colour,
        quantity,
        details,
        originalPrice: colourPrice(item, colour),
        unitPrice: salePrice(item, colour),
        discountPercent: Number(item.discountPercent || 0),
        freeQuantity: 0,
      });
    }
    const giftError = addChoiceGifts(lines, catalog, payload.freePicks || []);
    if (giftError) return [null, giftError];
    const shortage = stockError(lines, byId);
    if (shortage) return [null, shortage];
    const priced = applyDeals(lines, catalog);
    const now = new Date();
    const order = {
      id: now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 20),
      createdAt: now.toISOString(),
      name,
      studentClass,
      paymentMethod,
      notes,
      lines,
      total: priced.total,
      savings: priced.savings,
      dealsApplied: priced.dealsApplied,
      status: "new",
    };
    return [order, null];
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const origin = url.origin;

    if (request.method === "GET" && path.startsWith("/images/")) {
      const name = path.slice("/images/".length);
      const row = this.ctx.storage.sql.exec("SELECT type, bytes FROM images WHERE name = ?", name).toArray()[0];
      if (!row) return new Response("Not found", { status: 404 });
      return new Response(row.bytes, {
        headers: { "Content-Type": row.type, "Cache-Control": "public, max-age=31536000" },
      });
    }

    if (request.method === "GET" && path === "/api/items") {
      const [catalog] = this.loadCatalog();
      return json(catalog);
    }

    if (request.method === "GET" && path === "/api/suggestions") {
      const deviceId = cleanDeviceId(url.searchParams.get("deviceId") || "");
      return json({ groups: groupSuggestions(this.readJson("suggestions", []), deviceId) });
    }

    if (request.method === "GET" && path === "/api/orders") {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const orders = this.loadOrders().filter((order) => order.status !== "delivered");
      return json({ orders: orders.reverse() });
    }

    if (request.method === "GET" && path === "/api/admin/session") {
      return json({ ok: this.isAdmin(request) });
    }

    if (request.method === "GET" && path === "/api/admin/spell") {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const query = url.searchParams.get("q") || "";
      const kind = url.searchParams.get("kind") || "";
      const complete = url.searchParams.get("complete") !== "0";
      const [catalog] = this.loadCatalog();
      return json({
        query,
        corrected: kind === "colour" ? correctColourName(query, complete) : correctQuery(query, catalog),
      });
    }

    if (request.method === "POST" && path === "/api/suggestions") {
      const [payload, error] = await this.readBody(request, 2000);
      if (error) return json({ error }, 400);
      const text = cleanText((payload || {}).text, 80);
      const deviceId = cleanDeviceId((payload || {}).deviceId);
      if (text.length < 2) return json({ error: "Type what you want the shop to offer." }, 400);
      if (!deviceId) return json({ error: "Could not tell this browser apart. Refresh and try again." }, 400);
      const [catalog] = this.loadCatalog();
      const entries = this.readJson("suggestions", []);
      const corrected = correctSuggestion(text, catalog, entries) || text.toLowerCase();
      if (alreadyVoted(entries, corrected, deviceId)) {
        return json(
          {
            error: "You already asked for that.",
            alreadyVoted: true,
            corrected,
            groups: groupSuggestions(entries, deviceId),
          },
          409
        );
      }
      entries.push({
        id: new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 20),
        createdAt: new Date().toISOString(),
        text,
        corrected,
        deviceId,
      });
      this.writeJson("suggestions", entries);
      return json({ ok: true, corrected, groups: groupSuggestions(entries, deviceId) }, 201);
    }

    if (request.method === "POST" && path === "/api/orders") {
      const [payload, error] = await this.readBody(request, 20000);
      if (error) return json({ error }, 400);
      const [order, orderError] = this.validateOrder(payload || {});
      if (orderError) return json({ error: orderError }, 400);
      const [catalog] = this.loadCatalog();
      deductStock(catalog, order.lines || []);
      this.saveCatalog(catalog);
      const orders = this.loadOrders();
      orders.push(order);
      this.saveOrders(orders);
      return json({ ok: true, order }, 201);
    }

    if (request.method === "POST" && path === "/api/admin/login") {
      const [payload, error] = await this.readBody(request, 2000);
      if (error) return json({ error }, 400);
      const password = String((payload || {}).password || "");
      const expected = String(this.env.ADMIN_PASSWORD || "");
      if (!expected || !safeEqual(password, expected)) return json({ error: "Wrong password." }, 401);
      const token = randomToken();
      this.ctx.storage.sql.exec("INSERT INTO sessions (token) VALUES (?)", token);
      return json({ ok: true, token });
    }

    if (request.method === "POST" && path === "/api/admin/logout") {
      const header = request.headers.get("Authorization") || "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (token) this.ctx.storage.sql.exec("DELETE FROM sessions WHERE token = ?", token);
      return json({ ok: true });
    }

    if (request.method === "POST" && path === "/api/admin/items") {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const [payload, error] = await this.readBody(request);
      if (error) return json({ error }, 400);
      const [catalog, byId] = this.loadCatalog();
      const [item, itemError] = normalizeItem(payload || {}, new Set(Object.keys(byId)));
      if (itemError) return json({ error: itemError }, 400);
      catalog.items = catalog.items || [];
      catalog.items.push(item);
      const dealError = syncItemDeal(catalog, item, payload || {});
      if (dealError) return json({ error: dealError }, 400);
      this.saveCatalog(catalog);
      return json({ ok: true, item, catalog }, 201);
    }

    if (request.method === "POST" && path === "/api/admin/deals") {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const [payload, error] = await this.readBody(request);
      if (error) return json({ error }, 400);
      const [catalog, byId] = this.loadCatalog();
      const deals = catalog.deals || [];
      const [deal, dealError] = normalizeDeal(
        payload || {},
        new Set(deals.map((entry) => entry.id).filter(Boolean)),
        new Set(Object.keys(byId))
      );
      if (dealError) return json({ error: dealError }, 400);
      deals.push(deal);
      catalog.deals = deals;
      this.saveCatalog(catalog);
      return json({ ok: true, deal, catalog }, 201);
    }

    if (request.method === "POST" && (path === "/api/admin/logo" || path === "/api/admin/hero")) {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const [data, error] = await this.readRaw(request);
      if (error) return json({ error }, 400);
      const [catalog] = this.loadCatalog();
      const key = path.endsWith("logo") ? "logoImage" : "heroImage";
      const prefix = path.endsWith("logo") ? "logo" : "hero";
      const [image, photoError] = this.savePhoto(prefix, data, catalog[key] || "", origin);
      if (photoError) return json({ error: photoError }, 400);
      catalog[key] = image;
      this.saveCatalog(catalog);
      return json({ ok: true, image, catalog });
    }

    if (request.method === "POST" && path.startsWith("/api/admin/items/") && path.endsWith("/photo")) {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const itemId = path.slice("/api/admin/items/".length, -"/photo".length).replace(/^\/|\/$/g, "");
      const [catalog, byId] = this.loadCatalog();
      if (!byId[itemId]) return json({ error: "That item is not in the shop." }, 404);
      const [data, error] = await this.readRaw(request);
      if (error) return json({ error }, 400);
      const [image, photoError] = this.savePhoto(itemId, data, byId[itemId].image || "", origin);
      if (photoError) return json({ error: photoError }, 400);
      for (const existing of catalog.items || []) {
        if (existing.id === itemId) existing.image = image;
      }
      this.saveCatalog(catalog);
      return json({ ok: true, image, catalog });
    }

    if (request.method === "PUT" && path.startsWith("/api/admin/orders/") && path.endsWith("/delivered")) {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const orderId = path.split("/").slice(-2, -1)[0];
      const orders = this.loadOrders();
      const found = orders.find((order) => String(order.id || "") === orderId);
      if (!found) return json({ error: "That order is not in the list." }, 404);
      found.status = "delivered";
      this.saveOrders(orders);
      return json({ ok: true, orders: orders.filter((order) => order.status !== "delivered").reverse() });
    }

    if (request.method === "PUT" && path === "/api/admin/shop") {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const [payload, error] = await this.readBody(request);
      if (error) return json({ error }, 400);
      const [catalog] = this.loadCatalog();
      catalog.shopName = cleanText(payload.shopName, 60) || "Fidget Orders";
      catalog.tagline = cleanText(payload.tagline, 120);
      catalog.about = cleanMultiline(payload.about, 2000);
      catalog.pickup = cleanMultiline(payload.pickup, 500) || DEFAULT_PICKUP;
      catalog.logoColor = cleanColor(payload.logoColor);
      this.saveCatalog(catalog);
      return json({ ok: true, catalog });
    }

    if (request.method === "PUT" && path.startsWith("/api/admin/deals/")) {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const [payload, error] = await this.readBody(request);
      if (error) return json({ error }, 400);
      const dealId = path.split("/").pop();
      const [catalog, byId] = this.loadCatalog();
      const deals = catalog.deals || [];
      if (!deals.some((deal) => deal.id === dealId)) return json({ error: "That deal is not in the shop." }, 404);
      const [deal, dealError] = normalizeDeal(
        payload || {},
        new Set(deals.map((entry) => entry.id).filter(Boolean)),
        new Set(Object.keys(byId)),
        dealId
      );
      if (dealError) return json({ error: dealError }, 400);
      catalog.deals = deals.map((existing) => (existing.id === dealId ? deal : existing));
      this.saveCatalog(catalog);
      return json({ ok: true, deal, catalog });
    }

    if (request.method === "PUT" && path.startsWith("/api/admin/items/") && path.endsWith("/stock")) {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const [payload, error] = await this.readBody(request);
      if (error) return json({ error }, 400);
      const itemId = path.slice("/api/admin/items/".length, -"/stock".length).replace(/^\/|\/$/g, "");
      const [catalog, byId] = this.loadCatalog();
      const item = byId[itemId];
      if (!item) return json({ error: "That item is not in the shop." }, 404);
      migrateItemStock(item);
      const colour = cleanText(payload && payload.colour, 30);
      const colours = item.colours || [];
      if (colours.length) {
        const match = colours.find((entry) => entry.toLowerCase() === colour.toLowerCase()) || "";
        if (!match) return json({ error: "Pick a colour to add stock to." }, 400);
        const entry = (item.colourStock && item.colourStock[match]) || { soldOut: false };
        if ("add" in (payload || {})) {
          const add = parseStock(payload.add);
          if (add === false || add === null || add < 1) return json({ error: "Enter how many to add." }, 400);
          let current = "stock" in entry ? parseStock(entry.stock) : 0;
          if (current === false || current === null) current = 0;
          const stock = current + add;
          if (stock > MAX_STOCK) return json({ error: `Stock cannot go above ${MAX_STOCK}.` }, 400);
          entry.stock = stock;
          entry.soldOut = false;
        } else if ("set" in (payload || {})) {
          const stock = parseStock(payload.set);
          if (stock === false || stock === null) {
            return json({ error: `Stock must be between 0 and ${MAX_STOCK}.` }, 400);
          }
          entry.stock = stock;
          entry.soldOut = stock === 0;
        } else {
          return json({ error: "Set how many are available, or add more." }, 400);
        }
        item.colourStock = item.colourStock || {};
        item.colourStock[match] = entry;
        item.inStock = itemAvailable(item);
      } else if ("add" in (payload || {})) {
        const add = parseStock(payload.add);
        if (add === false || add === null || add < 1) return json({ error: "Enter how many to add." }, 400);
        let current = "stock" in item ? parseStock(item.stock) : 0;
        if (current === false || current === null) current = 0;
        const stock = current + add;
        if (stock > MAX_STOCK) return json({ error: `Stock cannot go above ${MAX_STOCK}.` }, 400);
        item.stock = stock;
        item.inStock = true;
      } else if ("set" in (payload || {})) {
        const stock = parseStock(payload.set);
        if (stock === false || stock === null) {
          return json({ error: `Stock must be between 0 and ${MAX_STOCK}.` }, 400);
        }
        item.stock = stock;
        item.inStock = stock > 0;
      } else {
        return json({ error: "Set how many are available, or add more." }, 400);
      }
      this.saveCatalog(catalog);
      return json({ ok: true, item, catalog });
    }

    if (request.method === "PUT" && path.startsWith("/api/admin/items/")) {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const [payload, error] = await this.readBody(request);
      if (error) return json({ error }, 400);
      const itemId = path.split("/").pop();
      const [catalog, byId] = this.loadCatalog();
      if (!byId[itemId]) return json({ error: "That item is not in the shop." }, 404);
      const [item, itemError] = normalizeItem(payload || {}, new Set(Object.keys(byId)), itemId);
      if (itemError) return json({ error: itemError }, 400);
      if (!(item.colours || []).length && !("stock" in (payload || {})) && "stock" in byId[itemId]) {
        item.stock = byId[itemId].stock;
      }
      if ((item.colours || []).length && !("colourLooks" in (payload || {}))) {
        item.colourLooks = parseColourLooks(byId[itemId].colourLooks, item.colours);
      }
      catalog.items = (catalog.items || []).map((existing) => (existing.id === itemId ? item : existing));
      const dealError = syncItemDeal(catalog, item, payload || {});
      if (dealError) return json({ error: dealError }, 400);
      this.saveCatalog(catalog);
      return json({ ok: true, item, catalog });
    }

    if (request.method === "DELETE" && path === "/api/admin/suggestions") {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      this.writeJson("suggestions", []);
      return json({ ok: true, groups: [] });
    }

    if (request.method === "DELETE" && path === "/api/admin/logo") {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const [catalog] = this.loadCatalog();
      const previousName = String(catalog.logoImage || "").split("/").pop() || "";
      if (previousName.startsWith("logo")) {
        this.ctx.storage.sql.exec("DELETE FROM images WHERE name = ?", previousName);
      }
      catalog.logoImage = "";
      this.saveCatalog(catalog);
      return json({ ok: true, catalog });
    }

    if (request.method === "DELETE" && path.startsWith("/api/admin/deals/")) {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const dealId = path.split("/").pop();
      const [catalog] = this.loadCatalog();
      const deals = catalog.deals || [];
      if (!deals.some((deal) => deal.id === dealId)) return json({ error: "That deal is not in the shop." }, 404);
      catalog.deals = deals.filter((deal) => deal.id !== dealId);
      this.saveCatalog(catalog);
      return json({ ok: true, catalog });
    }

    if (request.method === "DELETE" && path.startsWith("/api/admin/items/")) {
      const denied = this.requireAdmin(request);
      if (denied) return denied;
      const itemId = path.split("/").pop();
      const [catalog, byId] = this.loadCatalog();
      if (!byId[itemId]) return json({ error: "That item is not in the shop." }, 404);
      catalog.items = (catalog.items || []).filter((item) => item.id !== itemId);
      catalog.deals = pruneDealsForItem(catalog.deals || [], itemId);
      this.saveCatalog(catalog);
      return json({ ok: true, catalog });
    }

    if (request.method === "GET" && path === "/") {
      return json({ ok: true });
    }

    return json({ error: "Not found" }, 404);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    const stub = env.SHOP.getByName("stall");
    const response = await stub.fetch(request);
    return withCors(request, response);
  },
};

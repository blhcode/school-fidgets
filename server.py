#!/usr/bin/env python3
"""Local order site for school fidgets."""

from __future__ import annotations

import ctypes
import json
import re
import secrets
import threading
from ctypes import POINTER, byref, c_char_p, c_int, c_void_p
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
ITEMS_PATH = ROOT / "data" / "items.json"
ORDERS_PATH = ROOT / "data" / "orders.json"
SUGGESTIONS_PATH = ROOT / "data" / "suggestions.json"
ADMIN_PATH = ROOT / "data" / "admin.json"
SESSIONS_PATH = ROOT / "data" / "sessions.json"
IMAGES_DIR = PUBLIC / "images"
HOST = "127.0.0.1"
PORT = 8788
MAX_PHOTO_BYTES = 5_000_000
DEFAULT_PICKUP = (
    "Collect your order at school. Bring the amount shown, "
    "and say your name and class when you pick it up."
)
SESSIONS: set[str] = set()
CATALOG_LOCK = threading.Lock()
MAX_STOCK = 9999
HUNSPELL_AFF = ROOT / "worker" / "dict" / "en_AU.aff"
HUNSPELL_DIC = ROOT / "worker" / "dict" / "en_AU.dic"
WORD_RE = re.compile(r"[A-Za-z]+")


def read_json(path: Path, fallback):
    if not path.exists():
        return fallback
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2)
        handle.write("\n")
    tmp.replace(path)


def admin_password() -> str:
    data = read_json(ADMIN_PATH, {})
    return str(data.get("password") or "")


def load_sessions() -> None:
    data = read_json(SESSIONS_PATH, [])
    if isinstance(data, list):
        SESSIONS.update(str(token) for token in data if token)


def save_sessions() -> None:
    write_json(SESSIONS_PATH, sorted(SESSIONS))


def load_catalog():
    catalog = read_json(ITEMS_PATH, {"shopName": "Fidget Orders", "items": []})
    if not str(catalog.get("pickup") or "").strip():
        catalog["pickup"] = DEFAULT_PICKUP
    items = catalog.get("items") or []
    for item in items:
        migrate_item_stock(item)
    by_id = {item["id"]: item for item in items if item.get("id")}
    return catalog, by_id


def parse_stock(value):
    if value in ("", None):
        return None
    try:
        stock = int(value)
    except (TypeError, ValueError):
        return False
    if stock < 0 or stock > MAX_STOCK:
        return False
    return stock


def product_stock_left(item) -> int | None:
    if not item or item.get("inStock") is False:
        return 0
    if "stock" not in item or item.get("stock") is None:
        return None
    parsed = parse_stock(item.get("stock"))
    if parsed is False or parsed is None:
        return 0
    return parsed


def colour_entry(item, colour: str):
    stock_map = item.get("colourStock") if item else None
    if not isinstance(stock_map, dict) or not colour:
        return None
    if colour in stock_map:
        return stock_map.get(colour)
    key = next((entry for entry in stock_map if str(entry).lower() == colour.lower()), None)
    return stock_map.get(key) if key else None


def colour_stock_left(item, colour: str) -> int | None:
    if not item:
        return 0
    colours = item.get("colours") or []
    if not colours or not colour:
        return product_stock_left(item)
    entry = colour_entry(item, colour)
    if isinstance(entry, dict):
        if entry.get("soldOut"):
            return 0
        if "stock" not in entry or entry.get("stock") is None:
            return None
        parsed = parse_stock(entry.get("stock"))
        if parsed is False or parsed is None:
            return 0
        return parsed
    if item.get("inStock") is False:
        return 0
    sold = {str(value).lower() for value in item.get("soldOutColours") or []}
    if colour.lower() in sold:
        return 0
    return product_stock_left(item)


def colour_sold_out(item, colour: str) -> bool:
    if not colour:
        return not item_available(item)
    left = colour_stock_left(item, colour)
    return not (left is None or left > 0)


def item_available(item) -> bool:
    colours = item.get("colours") or []
    if not colours:
        left = product_stock_left(item)
        return left is None or left > 0
    return any(not colour_sold_out(item, colour) for colour in colours)


def migrate_item_stock(item) -> dict:
    colours = item.get("colours") or []
    if not colours:
        item.pop("colourStock", None)
        item.pop("soldOutColours", None)
        return item
    existing = item.get("colourStock") if isinstance(item.get("colourStock"), dict) else {}
    sold = {str(colour).lower() for colour in item.get("soldOutColours") or []}
    product_out = item.get("inStock") is False
    product_stock = parse_stock(item.get("stock")) if "stock" in item else None
    if product_stock is False:
        product_stock = 0
    colour_stock = {}
    for colour in colours:
        raw = existing.get(colour)
        if raw is None:
            match = next((key for key in existing if str(key).lower() == colour.lower()), None)
            raw = existing.get(match) if match else None
        if isinstance(raw, dict):
            stock = parse_stock(raw.get("stock")) if "stock" in raw else None
            if stock is False:
                stock = 0
            sold_out = bool(raw.get("soldOut")) or stock == 0
        elif raw is not None:
            stock = parse_stock(raw)
            if stock is False:
                stock = 0
            sold_out = stock == 0
        else:
            stock = product_stock
            sold_out = product_out or colour.lower() in sold or stock == 0
        entry = {"soldOut": bool(sold_out)}
        if stock is not None:
            entry["stock"] = stock
        if isinstance(raw, dict) and "price" in raw:
            price = parse_colour_price(raw.get("price"))
            if price is not False and price is not None:
                entry["price"] = price
        colour_stock[colour] = entry
    item["colourStock"] = colour_stock
    item.pop("stock", None)
    item.pop("soldOutColours", None)
    item["inStock"] = item_available(item)
    return item


def parse_colour_stock(raw, colours: list[str], name: str):
    source = raw if isinstance(raw, dict) else {}
    colour_stock = {}
    for colour in colours:
        entry_raw = source.get(colour)
        if entry_raw is None:
            match = next((key for key in source if str(key).lower() == colour.lower()), None)
            entry_raw = source.get(match) if match else {}
        if not isinstance(entry_raw, dict):
            entry_raw = {"stock": entry_raw}
        stock = parse_stock(entry_raw.get("stock")) if "stock" in entry_raw else None
        if stock is False:
            return None, f"How many available for {name} in {colour} must be between 0 and {MAX_STOCK}."
        sold_out = bool(entry_raw.get("soldOut")) or stock == 0
        entry = {"soldOut": sold_out}
        if stock is not None:
            entry["stock"] = stock
        if "price" in entry_raw:
            price = parse_colour_price(entry_raw.get("price"))
            if price is False:
                return None, f"Price for {name} in {colour} must be between $0 and $100."
            if price is not None:
                entry["price"] = price
        colour_stock[colour] = entry
    return colour_stock, None


def needed_stock(lines) -> dict[tuple[str, str], int]:
    counts: dict[tuple[str, str], int] = {}
    for line in lines:
        item_id = str(line.get("itemId") or "")
        colour = str(line.get("colour") or "")
        key = (item_id, colour)
        counts[key] = counts.get(key, 0) + int(line.get("quantity") or 0)
    return counts


def stock_error(lines, by_id) -> str | None:
    for (item_id, colour), needed in needed_stock(lines).items():
        item = by_id.get(item_id)
        if not item:
            return "One of the items is no longer in the shop."
        left = colour_stock_left(item, colour)
        if left is None:
            continue
        if needed > left:
            label = f"{item['name']} in {colour}" if colour else item["name"]
            if left <= 0:
                return f"{label} is sold out." if colour else f"{item['name']} is out of stock."
            noun = "one" if left == 1 else str(left)
            return f"Only {noun} {label} left."
    return None


def deduct_stock(catalog, lines) -> None:
    counts = needed_stock(lines)
    for item in catalog.get("items") or []:
        migrate_item_stock(item)
        colours = item.get("colours") or []
        if colours:
            stock_map = item.get("colourStock") or {}
            for colour in colours:
                needed = counts.get((item.get("id"), colour), 0)
                entry = stock_map.get(colour)
                if not needed or not isinstance(entry, dict):
                    continue
                if "stock" not in entry or entry.get("stock") is None:
                    continue
                left = parse_stock(entry.get("stock"))
                if left is False or left is None:
                    continue
                entry["stock"] = max(0, left - needed)
                if entry["stock"] == 0:
                    entry["soldOut"] = True
            item["inStock"] = item_available(item)
            continue
        needed = counts.get((item.get("id"), ""), 0)
        if not needed or "stock" not in item or item.get("stock") is None:
            continue
        left = parse_stock(item.get("stock"))
        if left is False or left is None:
            continue
        item["stock"] = max(0, left - needed)
        if item["stock"] == 0:
            item["inStock"] = False


def clean_text(value, limit):
    text = " ".join(str(value or "").split())
    return text[:limit]


DEVICE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,80}$")


def clean_device_id(value) -> str:
    text = str(value or "").strip()
    return text if DEVICE_ID_RE.fullmatch(text) else ""


def clean_multiline(value, limit):
    lines = [" ".join(line.split()) for line in str(value or "").splitlines()]
    text = "\n".join(lines).strip()
    while "\n\n\n" in text:
        text = text.replace("\n\n\n", "\n\n")
    return text[:limit]


def slugify(value: str) -> str:
    text = "".join(ch.lower() if ch.isalnum() else "-" for ch in value)
    while "--" in text:
        text = text.replace("--", "-")
    return text.strip("-")[:40] or "item"


def unique_id(base: str, existing: set[str]) -> str:
    candidate = base
    n = 2
    while candidate in existing:
        candidate = f"{base}-{n}"
        n += 1
    return candidate


DEFAULT_COLOUR_LOOKS = {
    "Red": {"kind": "solid", "color": "#d64545"},
    "Blue": {"kind": "solid", "color": "#2f6fed"},
    "Black": {"kind": "solid", "color": "#222831"},
    "Lime": {"kind": "solid", "color": "#7cb518"},
    "Gold": {"kind": "solid", "color": "#d4a017"},
    "Purple": {"kind": "solid", "color": "#7b4dff"},
    "Teal": {"kind": "solid", "color": "#1f9d8a"},
    "Pink": {"kind": "solid", "color": "#e36bae"},
    "Orange": {"kind": "solid", "color": "#ef7d32"},
    "Green": {"kind": "solid", "color": "#2f9e44"},
    "White": {"kind": "solid", "color": "#f4f1ea"},
    "Navy": {"kind": "solid", "color": "#1d3557"},
    "Multicolour": {"kind": "gradient", "from": "#ef7d32", "to": "#7b4dff", "angle": 135},
    "Yellow": {"kind": "solid", "color": "#e6b800"},
    "Brown": {"kind": "solid", "color": "#8b5a2b"},
    "Grey": {"kind": "solid", "color": "#8a8f99"},
    "Silver": {"kind": "solid", "color": "#c0c4cc"},
}

COLOUR_NAME_ALIASES = {
    "multicolor": "Multicolour",
    "multicolour": "Multicolour",
    "gray": "Grey",
    "grey": "Grey",
    "color": "Colour",
    "colour": "Colour",
}


def clean_hex(value, fallback: str = "") -> str:
    text = str(value or "").strip()
    if len(text) == 7 and text.startswith("#") and all(ch in "0123456789abcdefABCDEF" for ch in text[1:]):
        return text.lower()
    return fallback


def title_colour_name(value) -> str:
    parts = clean_text(value, 30).split()
    return " ".join(part[:1].upper() + part[1:].lower() for part in parts)


def canonical_colour_name(value) -> str:
    titled = title_colour_name(value)
    key = titled.lower()
    compact = key.replace(" ", "")
    if key in COLOUR_NAME_ALIASES or compact in COLOUR_NAME_ALIASES:
        return COLOUR_NAME_ALIASES.get(key) or COLOUR_NAME_ALIASES[compact]
    for name in DEFAULT_COLOUR_LOOKS:
        if name.lower() == key:
            return name
    return titled


def default_colour_look(name: str) -> dict:
    canonical = canonical_colour_name(name)
    look = DEFAULT_COLOUR_LOOKS.get(canonical) or DEFAULT_COLOUR_LOOKS.get(name) or {"kind": "solid", "color": "#8a8f99"}
    return dict(look)


def parse_colour_look(raw, name: str) -> dict:
    fallback = default_colour_look(name)
    if not isinstance(raw, dict):
        return fallback
    kind = str(raw.get("kind") or "solid").strip().lower()
    if kind == "gradient":
        try:
            angle = int(round(float(raw.get("angle"))))
        except (TypeError, ValueError):
            angle = 135
        return {
            "kind": "gradient",
            "from": clean_hex(raw.get("from"), fallback.get("color") or "#888888"),
            "to": clean_hex(raw.get("to"), "#cccccc"),
            "angle": max(0, min(360, angle)),
        }
    return {
        "kind": "solid",
        "color": clean_hex(raw.get("color"), fallback.get("color") or "#8a8f99"),
    }


def parse_colour_looks(value, colours: list[str]) -> dict:
    source = value if isinstance(value, dict) else {}
    by_lower = {str(key).lower(): raw for key, raw in source.items()}
    looks = {}
    for colour in colours:
        raw = source.get(colour)
        if raw is None:
            raw = by_lower.get(colour.lower())
        looks[colour] = parse_colour_look(raw, colour)
    return looks


def parse_colours(value) -> list[str]:
    if isinstance(value, list):
        parts = value
    else:
        parts = str(value or "").replace("\n", ",").split(",")
    colours = []
    seen = set()
    for part in parts:
        colour = canonical_colour_name(part)
        key = colour.lower()
        if colour and key not in seen:
            colours.append(colour)
            seen.add(key)
    return colours


def parse_sold_out_colours(value, colours: list[str]) -> list[str]:
    wanted = {colour.lower() for colour in parse_colours(value)}
    return [colour for colour in colours if colour.lower() in wanted]


def clean_color(value) -> str:
    text = str(value or "").strip()
    if len(text) == 7 and text.startswith("#") and all(ch in "0123456789abcdefABCDEF" for ch in text[1:]):
        return text.lower()
    return "#0f7a62"


def clean_image(value) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    name = Path(text).name
    if not name.lower().endswith((".jpg", ".jpeg", ".png", ".webp", ".gif")):
        return ""
    return f"/images/{name}"


def detect_image_ext(data: bytes) -> str:
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return ""


def save_photo(prefix: str, data: bytes, previous: str = ""):
    ext = detect_image_ext(data)
    if not ext:
        return None, "Use a JPG, PNG, WEBP, or GIF photo."
    IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    filename = f"{prefix}-{secrets.token_hex(4)}.{ext}"
    target = IMAGES_DIR / filename
    tmp = target.with_suffix(target.suffix + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(target)
    previous_name = Path(previous).name if previous else ""
    if previous_name and previous_name != filename and previous_name.startswith(prefix):
        previous_path = IMAGES_DIR / previous_name
        if previous_path.exists() and previous_path.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".gif"}:
            previous_path.unlink(missing_ok=True)
    return f"/images/{filename}", None


def save_item_photo(item_id: str, data: bytes, previous: str = ""):
    return save_photo(item_id, data, previous)


class Hunspell:
    def __init__(self):
        self.handle = None
        if not HUNSPELL_AFF.exists() or not HUNSPELL_DIC.exists():
            return
        lib = ctypes.CDLL("libhunspell-1.7.so.0")
        lib.Hunspell_create.argtypes = [c_char_p, c_char_p]
        lib.Hunspell_create.restype = c_void_p
        lib.Hunspell_destroy.argtypes = [c_void_p]
        lib.Hunspell_spell.argtypes = [c_void_p, c_char_p]
        lib.Hunspell_spell.restype = c_int
        lib.Hunspell_suggest.argtypes = [c_void_p, POINTER(POINTER(c_char_p)), c_char_p]
        lib.Hunspell_suggest.restype = c_int
        lib.Hunspell_free_list.argtypes = [c_void_p, POINTER(POINTER(c_char_p)), c_int]
        lib.Hunspell_add.argtypes = [c_void_p, c_char_p]
        lib.Hunspell_add.restype = c_int
        self.lib = lib
        self.handle = lib.Hunspell_create(str(HUNSPELL_AFF).encode(), str(HUNSPELL_DIC).encode())

    def add(self, word: str) -> None:
        if self.handle and word:
            self.lib.Hunspell_add(self.handle, word.encode("utf-8"))

    def spell(self, word: str) -> bool:
        if not self.handle:
            return True
        return bool(self.lib.Hunspell_spell(self.handle, word.encode("utf-8")))

    def suggest(self, word: str) -> list[str]:
        if not self.handle:
            return []
        listing = POINTER(c_char_p)()
        count = self.lib.Hunspell_suggest(self.handle, byref(listing), word.encode("utf-8"))
        suggestions = [listing[i].decode("utf-8") for i in range(count)]
        self.lib.Hunspell_free_list(self.handle, byref(listing), count)
        return suggestions


HUNSPELL = Hunspell()


def edit_distance(left: str, right: str) -> int:
    if left == right:
        return 0
    if not left:
        return len(right)
    if not right:
        return len(left)
    previous = list(range(len(right) + 1))
    for i, a in enumerate(left, 1):
        current = [i]
        for j, b in enumerate(right, 1):
            insert = current[j - 1] + 1
            delete = previous[j] + 1
            replace = previous[j - 1] + (a != b)
            current.append(min(insert, delete, replace))
        previous = current
    return previous[-1]


def catalog_words(catalog) -> set[str]:
    words = set()
    for item in catalog.get("items") or []:
        bits = [item.get("name"), item.get("description"), item.get("dealBadge")]
        bits.extend(item.get("colours") or [])
        for bit in bits:
            words.update(part.lower() for part in WORD_RE.findall(str(bit or "")))
    return {word for word in words if len(word) > 2}


def closest_word(word: str, choices: set[str], limit: int = 2):
    best = None
    best_distance = limit + 1
    for choice in choices:
        if abs(len(choice) - len(word)) > limit:
            continue
        distance = edit_distance(word, choice)
        if distance < best_distance:
            best = choice
            best_distance = distance
    if best is None or best_distance > limit or best_distance == 0:
        return None
    return best


def colour_spell_words() -> set[str]:
    return {name.lower() for name in DEFAULT_COLOUR_LOOKS}


def colour_prefix_pending(token: str) -> bool:
    lower = token.lower()
    names = colour_spell_words() | set(COLOUR_NAME_ALIASES) | {name.lower() for name in COLOUR_NAME_ALIASES.values()}
    return any(name.startswith(lower) and name != lower for name in names)


def hunspell_colour_pick(token: str, complete: bool = True) -> str:
    lower = token.lower()
    alias = COLOUR_NAME_ALIASES.get(lower)
    if alias:
        return alias.lower()
    colours = colour_spell_words()
    for word in colours:
        HUNSPELL.add(word)
    if lower in colours or HUNSPELL.spell(lower):
        return lower
    if not complete and colour_prefix_pending(lower):
        return lower
    suggestions = []
    for suggestion in HUNSPELL.suggest(lower):
        if " " in suggestion or "-" in suggestion:
            continue
        pick = suggestion.lower()
        if pick == lower or not close_enough(lower, pick):
            continue
        if pick in colours or HUNSPELL.spell(pick):
            suggestions.append(pick)
    colour_hits = [pick for pick in suggestions if pick in colours]
    if colour_hits:
        return colour_hits[0]
    same_start = [pick for pick in suggestions if pick[:1] == lower[:1]]
    if same_start:
        return same_start[0]
    return suggestions[0] if suggestions else lower


def correct_colour_name(text: str, complete: bool = True) -> str:
    words = [hunspell_colour_pick(token, complete=complete) for token in WORD_RE.findall(str(text or ""))]
    return " ".join(word[:1].upper() + word[1:] for word in words if word)


def correct_query(query: str, catalog) -> str:
    vocab = catalog_words(catalog)
    for word in vocab:
        HUNSPELL.add(word)
    corrected = []
    for token in WORD_RE.findall(query.lower()):
        if token in vocab or HUNSPELL.spell(token):
            corrected.append(token)
            continue
        catalog_hit = closest_word(token, vocab)
        if catalog_hit:
            corrected.append(catalog_hit)
            continue
        suggestions = HUNSPELL.suggest(token)
        pick = next((suggestion.lower() for suggestion in suggestions if " " not in suggestion), "")
        corrected.append(pick or token)
    return " ".join(corrected)


def suggestion_vocab(catalog, entries) -> set[str]:
    words = catalog_words(catalog)
    for entry in entries:
        words.update(part.lower() for part in WORD_RE.findall(str(entry.get("corrected") or "")))
    return {word for word in words if len(word) > 2}


def suggestion_limit(word: str) -> int:
    return 1 if len(word) <= 5 else 2


def close_enough(word: str, pick: str) -> bool:
    if not pick or " " in pick:
        return False
    return edit_distance(word, pick.lower()) <= suggestion_limit(word)


def correct_suggestion(text: str, catalog, entries=None) -> str:
    vocab = suggestion_vocab(catalog, entries or [])
    for word in vocab:
        HUNSPELL.add(word)
    corrected = []
    for token in WORD_RE.findall(str(text or "").lower()):
        if token in vocab or HUNSPELL.spell(token):
            corrected.append(token)
            continue
        catalog_hit = closest_word(token, vocab, suggestion_limit(token))
        if catalog_hit:
            corrected.append(catalog_hit)
            continue
        suggestions = HUNSPELL.suggest(token)
        pick = next(
            (
                suggestion.lower()
                for suggestion in suggestions
                if close_enough(token, suggestion)
            ),
            "",
        )
        corrected.append(pick or token)
    return " ".join(corrected)


def similar_suggestion(left: str, right: str) -> bool:
    if left == right:
        return True
    if not left or not right:
        return False
    if left.rstrip("s") == right.rstrip("s") and min(len(left), len(right)) > 3:
        return True
    limit = 1 if max(len(left), len(right)) <= 6 else 2
    if abs(len(left) - len(right)) > limit:
        return False
    return edit_distance(left, right) <= limit


def suggestion_key(entry) -> str:
    return " ".join(str(entry.get("corrected") or entry.get("text") or "").lower().split())


def group_suggestions(entries, device_id: str = "") -> list[dict]:
    groups: list[dict] = []
    for entry in entries:
        key = suggestion_key(entry)
        if not key:
            continue
        match = next((group for group in groups if similar_suggestion(group["key"], key)), None)
        if match is None:
            match = {"key": key, "label": key, "count": 0, "examples": [], "voters": set()}
            groups.append(match)
        match["count"] += 1
        voter = clean_device_id(entry.get("deviceId"))
        if voter:
            match["voters"].add(voter)
        original = clean_text(entry.get("text"), 80)
        if original and original not in match["examples"]:
            match["examples"].append(original)
        if key != match["key"] and len(key) < len(match["key"]):
            match["label"] = key
    public = []
    for group in groups:
        item = {
            "key": group["key"],
            "label": group["label"],
            "count": group["count"],
            "examples": group["examples"],
        }
        if device_id:
            item["voted"] = device_id in group["voters"]
        public.append(item)
    public.sort(key=lambda group: (-group["count"], group["label"]))
    return public


def already_voted(entries, corrected: str, device_id: str) -> bool:
    if not device_id:
        return False
    key = " ".join(str(corrected or "").lower().split())
    if not key:
        return False
    for group in group_suggestions(entries, device_id):
        if group.get("voted") and similar_suggestion(group["key"], key):
            return True
    return False


def money_cents(value) -> int:
    return int(round(float(value or 0) * 100))


def parse_colour_price(value):
    if value in ("", None):
        return None
    try:
        price = round(float(value), 2)
    except (TypeError, ValueError):
        return False
    if price < 0 or price > 100:
        return False
    return price


def colour_price(item, colour: str = "") -> float:
    if colour:
        entry = colour_entry(item, colour)
        if isinstance(entry, dict) and "price" in entry:
            parsed = parse_colour_price(entry.get("price"))
            if parsed is not False and parsed is not None:
                return parsed
    try:
        return round(float(item.get("price") or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def sale_price(item, colour: str = "") -> float:
    cents = money_cents(colour_price(item, colour))
    try:
        percent = int(item.get("discountPercent") or 0)
    except (TypeError, ValueError):
        percent = 0
    percent = max(0, min(percent, 90))
    if percent <= 0:
        return cents / 100.0
    sale_cents = (cents * (100 - percent) + 50) // 100
    return sale_cents / 100.0


def deal_free_mode(deal) -> str:
    mode = str((deal or {}).get("freeMode") or "").strip()
    if mode in {"any", "list", "item"}:
        return mode
    if (deal or {}).get("freeItemIds"):
        return "list"
    return "item"


def deal_choice_mode(deal) -> bool:
    return deal_free_mode(deal) in {"any", "list"}


def allowed_free_ids(deal, catalog) -> list[str]:
    items = [
        item
        for item in catalog.get("items") or []
        if item.get("id") and item_available(item)
    ]
    mode = deal_free_mode(deal)
    if mode == "any":
        return [item["id"] for item in items]
    if mode == "list":
        allowed = {str(item_id) for item_id in deal.get("freeItemIds") or []}
        return [item["id"] for item in items if item["id"] in allowed]
    free_id = str(deal.get("freeItemId") or "")
    return [free_id] if free_id else []


def normalize_deal(raw, existing_ids: set[str], item_ids: set[str], keep_id: str | None = None):
    badge = clean_text(raw.get("badge"), 60)
    if len(badge) < 2:
        return None, "Each deal needs a short label, like Buy one get one free."
    deal_id = keep_id or clean_text(raw.get("id"), 40) or slugify(badge)
    deal_id = slugify(deal_id)
    if not keep_id:
        deal_id = unique_id(deal_id, existing_ids)

    buy_item = clean_text(raw.get("buyItemId"), 40)
    if buy_item and buy_item not in item_ids:
        return None, "Pick a product for the buy part of the deal, or choose any items."
    free_mode = clean_text(raw.get("freeMode"), 10) or (
        "list" if raw.get("freeItemIds") else "item"
    )
    if free_mode not in {"item", "any", "list"}:
        return None, "Choose whether the free item is a certain product, any item, or from a list."
    free_item = clean_text(raw.get("freeItemId"), 40)
    free_ids = []
    if free_mode == "item":
        if free_item not in item_ids:
            return None, "Pick which product is free."
    elif free_mode == "list":
        raw_ids = raw.get("freeItemIds") or []
        if not isinstance(raw_ids, list):
            return None, "Pick the items that can be free."
        for item_id in raw_ids:
            cleaned = clean_text(item_id, 40)
            if cleaned in item_ids and cleaned not in free_ids:
                free_ids.append(cleaned)
        if not free_ids:
            return None, "Pick at least one item that can be free."
        free_item = ""
    else:
        free_item = ""
    try:
        buy_qty = int(raw.get("buyQty") or 1)
        free_qty = int(raw.get("freeQty") or 1)
    except (TypeError, ValueError):
        return None, "Deal quantities must be whole numbers."
    if buy_qty < 1 or buy_qty > 20 or free_qty < 1 or free_qty > 20:
        return None, "Deal quantities must be between 1 and 20."

    banner_text = clean_text(raw.get("bannerText"), 120) or badge
    return {
        "id": deal_id,
        "type": "buy_get",
        "badge": badge,
        "banner": bool(raw.get("banner")),
        "bannerText": banner_text,
        "buyItemId": buy_item,
        "buyQty": buy_qty,
        "freeMode": free_mode,
        "freeItemId": free_item,
        "freeItemIds": free_ids,
        "freeQty": free_qty,
    }, None


def deal_for_item(catalog, item_id: str):
    for deal in catalog.get("deals") or []:
        if deal_free_mode(deal) == "item" and deal.get("freeItemId") == item_id:
            return deal
    return None


def sync_item_deal(catalog, item, raw):
    item_id = item["id"]
    deals = [
        deal
        for deal in catalog.get("deals") or []
        if not (deal_free_mode(deal) == "item" and deal.get("freeItemId") == item_id)
    ]
    catalog["deals"] = deals
    if not raw.get("freeDealEnabled"):
        return None

    buy_item = clean_text(raw.get("freeDealBuyItemId"), 40)
    if buy_item == "__self__":
        buy_item = item_id
    try:
        buy_qty = int(raw.get("freeDealBuyQty") or 1)
        free_qty = int(raw.get("freeDealFreeQty") or 1)
    except (TypeError, ValueError):
        return "Free deal quantities must be whole numbers."

    names = {entry["id"]: entry.get("name") or entry["id"] for entry in catalog.get("items") or []}
    if buy_item:
        buy_name = names.get(buy_item, "that item")
        default_badge = f"Buy {buy_qty} {buy_name}, get {item['name']} free"
    else:
        default_badge = f"Buy {buy_qty} items, get {item['name']} free"
    badge = clean_text(raw.get("freeDealBadge"), 60) or default_badge
    banner_text = clean_text(raw.get("freeDealBannerText"), 120) or badge

    deal, error = normalize_deal(
        {
            "id": f"free-{item_id}",
            "badge": badge,
            "banner": bool(raw.get("freeDealBanner")),
            "bannerText": banner_text,
            "buyItemId": buy_item,
            "buyQty": buy_qty,
            "freeMode": "item",
            "freeItemId": item_id,
            "freeQty": free_qty,
        },
        {existing.get("id") for existing in deals if existing.get("id")},
        {entry["id"] for entry in catalog.get("items") or [] if entry.get("id")},
        keep_id=f"free-{item_id}",
    )
    if error:
        return error
    deals.append(deal)
    catalog["deals"] = deals
    return None


def item_quantity(lines, item_id: str) -> int:
    return sum(int(line.get("quantity") or 0) for line in lines if line.get("itemId") == item_id)


def paid_lines(lines):
    return [line for line in lines if not line.get("gift")]


def deal_times(deal, lines) -> int:
    buy_id = str(deal.get("buyItemId") or "")
    free_id = str(deal.get("freeItemId") or "")
    try:
        buy_qty = int(deal.get("buyQty") or 1)
        free_qty = int(deal.get("freeQty") or 1)
    except (TypeError, ValueError):
        return 0
    if buy_qty < 1 or free_qty < 1:
        return 0
    counted = paid_lines(lines)
    if deal_free_mode(deal) == "item" and buy_id and buy_id == free_id:
        return item_quantity(counted, buy_id) // (buy_qty + free_qty)
    if buy_id:
        return item_quantity(counted, buy_id) // buy_qty
    if deal_free_mode(deal) == "item":
        qualifying = sum(
            int(line.get("quantity") or 0) for line in counted if line.get("itemId") != free_id
        )
    else:
        qualifying = sum(int(line.get("quantity") or 0) for line in counted)
    return qualifying // buy_qty


def prune_deals_for_item(deals, item_id: str):
    kept = []
    for deal in deals:
        if deal.get("buyItemId") == item_id:
            continue
        mode = deal_free_mode(deal)
        if mode == "item" and deal.get("freeItemId") == item_id:
            continue
        if mode == "list":
            ids = [entry for entry in deal.get("freeItemIds") or [] if entry != item_id]
            if not ids:
                continue
            deal = dict(deal)
            deal["freeItemIds"] = ids
        kept.append(deal)
    return kept


def add_choice_gifts(lines, catalog, raw_picks):
    if raw_picks is None:
        raw_picks = []
    if not isinstance(raw_picks, list):
        return "Choose your free items."
    by_id = {item["id"]: item for item in catalog.get("items") or [] if item.get("id")}
    picks_by_deal: dict[str, list] = {}
    for raw in raw_picks:
        if not isinstance(raw, dict):
            return "Choose your free items."
        deal_id = str(raw.get("dealId") or "")
        picks_by_deal.setdefault(deal_id, []).append(raw)

    for deal in catalog.get("deals") or []:
        if deal.get("type") != "buy_get" or not deal_choice_mode(deal):
            continue
        needed = deal_times(deal, lines) * int(deal.get("freeQty") or 1)
        if needed <= 0:
            continue
        picks = picks_by_deal.get(str(deal.get("id") or ""), [])
        label = deal.get("badge") or "the deal"
        if len(picks) != needed:
            noun = "item" if needed == 1 else "items"
            return f"Choose {needed} free {noun} for {label}."
        allowed = set(allowed_free_ids(deal, catalog))
        for raw in picks:
            item_id = str(raw.get("itemId") or "")
            item = by_id.get(item_id)
            if not item or item_id not in allowed:
                return "Pick a free item from the deal list."
            if not item_available(item):
                return f"{item['name']} is out of stock."
            colours = item.get("colours") or []
            colour = clean_text(raw.get("colour"), 30)
            if colours:
                if colour not in colours:
                    return f"Pick a colour for the free {item['name']}."
                if colour_sold_out(item, colour):
                    return f"{item['name']} in {colour} is sold out."
            else:
                colour = ""
            details = ""
            if item.get("customDetails"):
                max_len = int(item.get("customMaxLength") or 24)
                details = clean_text(raw.get("details"), max_len)
                if not details:
                    custom_label = item.get("customLabel") or "custom details"
                    return f"Fill in {custom_label.lower()} for the free {item['name']}."
            original = colour_price(item, colour)
            lines.append(
                {
                    "itemId": item_id,
                    "name": item["name"],
                    "colour": colour,
                    "quantity": 1,
                    "details": details,
                    "originalPrice": original,
                    "unitPrice": sale_price(item, colour),
                    "discountPercent": int(item.get("discountPercent") or 0),
                    "freeQuantity": 1,
                    "gift": True,
                    "dealId": deal.get("id"),
                }
            )
    return None


def apply_deals(lines, catalog):
    deals = catalog.get("deals") or []
    chargeable = [0 if line.get("gift") else int(line.get("quantity") or 0) for line in lines]
    applied = []

    for line in lines:
        if line.get("gift"):
            line["freeQuantity"] = int(line.get("quantity") or 0)

    for deal in deals:
        if deal.get("type") != "buy_get" or deal_choice_mode(deal):
            continue
        free_id = str(deal.get("freeItemId") or "")
        try:
            free_qty = int(deal.get("freeQty") or 1)
        except (TypeError, ValueError):
            continue
        if free_qty < 1 or not free_id:
            continue

        times = deal_times(deal, lines)
        free_left = times * free_qty
        if free_left <= 0:
            continue
        freed = 0
        for index, line in enumerate(lines):
            if line.get("gift") or line.get("itemId") != free_id or free_left <= 0:
                continue
            take = min(chargeable[index], free_left)
            if take <= 0:
                continue
            chargeable[index] -= take
            free_left -= take
            freed += take
            line["freeQuantity"] = int(line.get("freeQuantity") or 0) + take
        if freed:
            applied.append(deal.get("badge") or "Deal")

    for deal in deals:
        if deal.get("type") != "buy_get" or not deal_choice_mode(deal):
            continue
        if any(line.get("gift") and line.get("dealId") == deal.get("id") for line in lines):
            applied.append(deal.get("badge") or "Deal")

    total = 0.0
    savings = 0.0
    for index, line in enumerate(lines):
        unit = float(line.get("unitPrice") or 0)
        original = float(line.get("originalPrice") or unit)
        quantity = int(line.get("quantity") or 0)
        charged = chargeable[index]
        line["chargedQuantity"] = charged
        line["freeQuantity"] = int(line.get("freeQuantity") or 0)
        line["lineTotal"] = round(unit * charged, 2)
        total += line["lineTotal"]
        if line.get("gift"):
            savings += round(unit * quantity, 2)
        else:
            savings += round(original * quantity - line["lineTotal"], 2)

    return {
        "total": round(total, 2),
        "savings": round(max(savings, 0), 2),
        "dealsApplied": applied,
    }


def normalize_item(raw, existing_ids: set[str], keep_id: str | None = None):
    name = clean_text(raw.get("name"), 60)
    if len(name) < 1:
        return None, "Each item needs a name."
    try:
        price = round(float(raw.get("price")), 2)
    except (TypeError, ValueError):
        return None, f"Check the price for {name}."
    if price < 0 or price > 100:
        return None, f"Price for {name} must be between $0 and $100."

    item_id = keep_id or clean_text(raw.get("id"), 40) or slugify(name)
    item_id = slugify(item_id)
    if not keep_id:
        item_id = unique_id(item_id, existing_ids)

    custom = bool(raw.get("customDetails"))
    try:
        discount = int(raw.get("discountPercent") or 0)
    except (TypeError, ValueError):
        return None, f"Check the discount for {name}."
    if discount < 0 or discount > 90:
        return None, f"Discount for {name} must be between 0 and 90 percent."

    item = {
        "id": item_id,
        "name": name,
        "description": clean_text(raw.get("description"), 240),
        "price": price,
        "discountPercent": discount,
        "dealBadge": clean_text(raw.get("dealBadge"), 40),
        "showDealBanner": bool(raw.get("showDealBanner")),
        "colours": parse_colours(raw.get("colours")),
        "customDetails": custom,
        "inStock": raw.get("inStock", True) is not False,
        "image": clean_image(raw.get("image")),
    }
    if item["colours"]:
        colour_stock, colour_error = parse_colour_stock(raw.get("colourStock"), item["colours"], name)
        if colour_error:
            return None, colour_error
        item["colourStock"] = colour_stock
        item["colourLooks"] = parse_colour_looks(raw.get("colourLooks"), item["colours"])
        item["inStock"] = item_available(item)
    elif "stock" in raw:
        stock = parse_stock(raw.get("stock"))
        if stock is False:
            return None, f"How many available for {name} must be between 0 and {MAX_STOCK}."
        if stock is not None:
            item["stock"] = stock
            if stock == 0:
                item["inStock"] = False
    if custom:
        item["customLabel"] = clean_text(raw.get("customLabel"), 60) or "Custom details"
        item["customPlaceholder"] = clean_text(raw.get("customPlaceholder"), 60)
        try:
            max_len = int(raw.get("customMaxLength") or 24)
        except (TypeError, ValueError):
            max_len = 24
        item["customMaxLength"] = max(1, min(max_len, 80))
    return item, None


def validate_order(payload):
    catalog, by_id = load_catalog()
    name = clean_text(payload.get("name"), 40)
    student_class = clean_text(payload.get("studentClass"), 20)
    payment_method = clean_text(payload.get("paymentMethod") or "cash", 20).lower()
    notes = clean_multiline(payload.get("notes"), 200)
    if len(name) < 2:
        return None, "Please enter your name."
    if len(student_class) < 1:
        return None, "Please enter your class."
    if payment_method != "cash":
        return None, "Cash is the only payment method right now."

    raw_lines = payload.get("lines") or []
    if not isinstance(raw_lines, list) or not raw_lines:
        return None, "Add at least one item."

    lines = []
    total = 0.0
    for raw in raw_lines:
        item_id = str(raw.get("itemId") or "")
        item = by_id.get(item_id)
        if not item:
            return None, "One of the items is no longer in the shop."
        if not item_available(item):
            return None, f"{item['name']} is out of stock."

        try:
            quantity = int(raw.get("quantity"))
        except (TypeError, ValueError):
            return None, f"Check the quantity for {item['name']}."
        if quantity < 1 or quantity > 20:
            return None, f"Quantity for {item['name']} must be between 1 and 20."

        colours = item.get("colours") or []
        colour = clean_text(raw.get("colour"), 30)
        if colours:
            if colour not in colours:
                return None, f"Pick a colour for {item['name']}."
            if colour_sold_out(item, colour):
                return None, f"{item['name']} in {colour} is sold out."
        else:
            colour = ""

        details = ""
        if item.get("customDetails"):
            max_len = int(item.get("customMaxLength") or 24)
            details = clean_text(raw.get("details"), max_len)
            if not details:
                label = item.get("customLabel") or "custom details"
                return None, f"Fill in {label.lower()} for {item['name']}."

        original = colour_price(item, colour)
        price = sale_price(item, colour)
        lines.append(
            {
                "itemId": item_id,
                "name": item["name"],
                "colour": colour,
                "quantity": quantity,
                "details": details,
                "originalPrice": original,
                "unitPrice": price,
                "discountPercent": int(item.get("discountPercent") or 0),
                "freeQuantity": 0,
            }
        )

    gift_error = add_choice_gifts(lines, catalog, payload.get("freePicks") or [])
    if gift_error:
        return None, gift_error

    shortage = stock_error(lines, by_id)
    if shortage:
        return None, shortage

    priced = apply_deals(lines, catalog)
    order = {
        "id": datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f"),
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "name": name,
        "studentClass": student_class,
        "paymentMethod": payment_method,
        "notes": notes,
        "lines": lines,
        "total": priced["total"],
        "savings": priced["savings"],
        "dealsApplied": priced["dealsApplied"],
        "status": "new",
    }
    return order, None


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC), **kwargs)

    def log_message(self, format, *args):
        print("[%s] %s" % (self.log_date_time_string(), format % args))

    def send_json(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_body(self, limit=50000):
        length = int(self.headers.get("Content-Length") or 0)
        if length > limit:
            return None, "Request is too large."
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None, "Could not read that request."
        return payload, None

    def read_raw(self, limit):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return None, "Choose a photo first."
        if length > limit:
            return None, "That photo is too large. Use a photo under 5 MB."
        return self.rfile.read(length), None

    def session_token(self) -> str:
        cookie = self.headers.get("Cookie") or ""
        for part in cookie.split(";"):
            name, _, value = part.strip().partition("=")
            if name == "fidget_admin":
                return value
        return ""

    def is_admin(self) -> bool:
        token = self.session_token()
        return bool(token) and token in SESSIONS

    def require_admin(self) -> bool:
        if self.is_admin():
            return True
        self.send_json(401, {"error": "Please log in to the dashboard."})
        return False

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/items":
            catalog, _ = load_catalog()
            self.send_json(200, catalog)
            return
        if path == "/api/orders":
            if not self.require_admin():
                return
            orders = [
                order
                for order in read_json(ORDERS_PATH, [])
                if order.get("status") != "delivered"
            ]
            self.send_json(200, {"orders": list(reversed(orders))})
            return
        if path == "/api/admin/session":
            self.send_json(200, {"ok": self.is_admin()})
            return
        if path == "/api/suggestions":
            device_id = clean_device_id(parse_qs(urlparse(self.path).query).get("deviceId", [""])[0])
            entries = read_json(SUGGESTIONS_PATH, [])
            self.send_json(200, {"groups": group_suggestions(entries, device_id)})
            return
        if path == "/api/admin/spell":
            if not self.require_admin():
                return
            query = parse_qs(urlparse(self.path).query).get("q", [""])[0]
            kind = parse_qs(urlparse(self.path).query).get("kind", [""])[0]
            complete = parse_qs(urlparse(self.path).query).get("complete", ["1"])[0] != "0"
            catalog, _ = load_catalog()
            corrected = correct_colour_name(query, complete=complete) if kind == "colour" else correct_query(query, catalog)
            self.send_json(200, {"query": query, "corrected": corrected})
            return
        if path in ("/orders", "/dashboard", "/order", "/suggestions"):
            self.path = {
                "/dashboard": "/dashboard.html",
                "/orders": "/orders.html",
                "/order": "/order.html",
                "/suggestions": "/suggestions.html",
            }[path]
        super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/suggestions":
            payload, error = self.read_body(2000)
            if error:
                self.send_json(400, {"error": error})
                return
            text = clean_text((payload or {}).get("text"), 80)
            device_id = clean_device_id((payload or {}).get("deviceId"))
            if len(text) < 2:
                self.send_json(400, {"error": "Type what you want the shop to offer."})
                return
            if not device_id:
                self.send_json(400, {"error": "Could not tell this browser apart. Refresh and try again."})
                return
            with CATALOG_LOCK:
                catalog, _ = load_catalog()
                entries = read_json(SUGGESTIONS_PATH, [])
                corrected = correct_suggestion(text, catalog, entries) or text.lower()
                if already_voted(entries, corrected, device_id):
                    self.send_json(
                        409,
                        {
                            "error": "You already asked for that.",
                            "alreadyVoted": True,
                            "corrected": corrected,
                            "groups": group_suggestions(entries, device_id),
                        },
                    )
                    return
                entries.append(
                    {
                        "id": datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f"),
                        "createdAt": datetime.now(timezone.utc).isoformat(),
                        "text": text,
                        "corrected": corrected,
                        "deviceId": device_id,
                    }
                )
                write_json(SUGGESTIONS_PATH, entries)
                groups = group_suggestions(entries, device_id)
            self.send_json(201, {"ok": True, "corrected": corrected, "groups": groups})
            return
        if path == "/api/orders":
            payload, error = self.read_body(20000)
            if error:
                self.send_json(400, {"error": error})
                return
            with CATALOG_LOCK:
                order, error = validate_order(payload)
                if error:
                    self.send_json(400, {"error": error})
                    return
                catalog, _ = load_catalog()
                deduct_stock(catalog, order.get("lines") or [])
                write_json(ITEMS_PATH, catalog)
                orders = read_json(ORDERS_PATH, [])
                orders.append(order)
                write_json(ORDERS_PATH, orders)
            self.send_json(201, {"ok": True, "order": order})
            return

        if path == "/api/admin/login":
            payload, error = self.read_body(2000)
            if error:
                self.send_json(400, {"error": error})
                return
            password = str(payload.get("password") or "")
            if not admin_password() or password != admin_password():
                self.send_json(401, {"error": "Wrong password."})
                return
            token = secrets.token_urlsafe(24)
            SESSIONS.add(token)
            save_sessions()
            body = json.dumps({"ok": True, "token": token}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header(
                "Set-Cookie",
                f"fidget_admin={token}; Path=/; HttpOnly; SameSite=Lax",
            )
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/api/admin/logout":
            token = self.session_token()
            SESSIONS.discard(token)
            save_sessions()
            body = json.dumps({"ok": True}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header(
                "Set-Cookie",
                "fidget_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
            )
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/api/admin/items":
            if not self.require_admin():
                return
            payload, error = self.read_body()
            if error:
                self.send_json(400, {"error": error})
                return
            catalog, by_id = load_catalog()
            item, error = normalize_item(payload, set(by_id))
            if error:
                self.send_json(400, {"error": error})
                return
            catalog.setdefault("items", []).append(item)
            error = sync_item_deal(catalog, item, payload)
            if error:
                self.send_json(400, {"error": error})
                return
            write_json(ITEMS_PATH, catalog)
            self.send_json(201, {"ok": True, "item": item, "catalog": catalog})
            return

        if path == "/api/admin/deals":
            if not self.require_admin():
                return
            payload, error = self.read_body()
            if error:
                self.send_json(400, {"error": error})
                return
            catalog, by_id = load_catalog()
            deals = catalog.setdefault("deals", [])
            deal, error = normalize_deal(payload, {deal.get("id") for deal in deals if deal.get("id")}, set(by_id))
            if error:
                self.send_json(400, {"error": error})
                return
            deals.append(deal)
            write_json(ITEMS_PATH, catalog)
            self.send_json(201, {"ok": True, "deal": deal, "catalog": catalog})
            return

        if path == "/api/admin/logo":
            if not self.require_admin():
                return
            data, error = self.read_raw(MAX_PHOTO_BYTES)
            if error:
                self.send_json(400, {"error": error})
                return
            catalog, _ = load_catalog()
            previous = str(catalog.get("logoImage") or "")
            image, error = save_photo("logo", data, previous)
            if error:
                self.send_json(400, {"error": error})
                return
            catalog["logoImage"] = image
            write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "image": image, "catalog": catalog})
            return

        if path == "/api/admin/hero":
            if not self.require_admin():
                return
            data, error = self.read_raw(MAX_PHOTO_BYTES)
            if error:
                self.send_json(400, {"error": error})
                return
            catalog, _ = load_catalog()
            previous = str(catalog.get("heroImage") or "")
            image, error = save_photo("hero", data, previous)
            if error:
                self.send_json(400, {"error": error})
                return
            catalog["heroImage"] = image
            write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "image": image, "catalog": catalog})
            return

        if path.startswith("/api/admin/items/") and path.endswith("/photo"):
            if not self.require_admin():
                return
            item_id = path[len("/api/admin/items/") : -len("/photo")].strip("/")
            catalog, by_id = load_catalog()
            if item_id not in by_id:
                self.send_json(404, {"error": "That item is not in the shop."})
                return
            data, error = self.read_raw(MAX_PHOTO_BYTES)
            if error:
                self.send_json(400, {"error": error})
                return
            previous = str(by_id[item_id].get("image") or "")
            image, error = save_item_photo(item_id, data, previous)
            if error:
                self.send_json(400, {"error": error})
                return
            for existing in catalog.get("items") or []:
                if existing.get("id") == item_id:
                    existing["image"] = image
                    break
            write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "image": image, "catalog": catalog})
            return

        self.send_json(404, {"error": "Not found"})

    def do_PUT(self):
        path = urlparse(self.path).path
        if not self.require_admin():
            return
        payload, error = self.read_body()
        if error:
            self.send_json(400, {"error": error})
            return

        if path.startswith("/api/admin/orders/") and path.endswith("/delivered"):
            order_id = path.split("/")[-2]
            orders = read_json(ORDERS_PATH, [])
            found = False
            for order in orders:
                if str(order.get("id") or "") == order_id:
                    order["status"] = "delivered"
                    found = True
                    break
            if not found:
                self.send_json(404, {"error": "That order is not in the list."})
                return
            write_json(ORDERS_PATH, orders)
            open_orders = [order for order in orders if order.get("status") != "delivered"]
            self.send_json(200, {"ok": True, "orders": list(reversed(open_orders))})
            return

        if path == "/api/admin/shop":
            catalog, _ = load_catalog()
            catalog["shopName"] = clean_text(payload.get("shopName"), 60) or "Fidget Orders"
            catalog["tagline"] = clean_text(payload.get("tagline"), 120)
            catalog["about"] = clean_multiline(payload.get("about"), 2000)
            catalog["pickup"] = clean_multiline(payload.get("pickup"), 500) or DEFAULT_PICKUP
            catalog["logoColor"] = clean_color(payload.get("logoColor"))
            write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "catalog": catalog})
            return

        if path.startswith("/api/admin/deals/"):
            deal_id = path.rsplit("/", 1)[-1]
            catalog, by_id = load_catalog()
            deals = catalog.get("deals") or []
            if not any(deal.get("id") == deal_id for deal in deals):
                self.send_json(404, {"error": "That deal is not in the shop."})
                return
            deal, error = normalize_deal(
                payload,
                {existing.get("id") for existing in deals if existing.get("id")},
                set(by_id),
                keep_id=deal_id,
            )
            if error:
                self.send_json(400, {"error": error})
                return
            catalog["deals"] = [deal if existing.get("id") == deal_id else existing for existing in deals]
            write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "deal": deal, "catalog": catalog})
            return

        if path.startswith("/api/admin/items/") and path.endswith("/stock"):
            item_id = path[len("/api/admin/items/") : -len("/stock")].strip("/")
            with CATALOG_LOCK:
                catalog, by_id = load_catalog()
                item = by_id.get(item_id)
                if not item:
                    self.send_json(404, {"error": "That item is not in the shop."})
                    return
                migrate_item_stock(item)
                colour = clean_text(payload.get("colour"), 30)
                colours = item.get("colours") or []
                if colours:
                    match = next((entry for entry in colours if entry.lower() == colour.lower()), "")
                    if not match:
                        self.send_json(400, {"error": "Pick a colour to add stock to."})
                        return
                    entry = (item.get("colourStock") or {}).get(match) or {"soldOut": False}
                    if "add" in payload:
                        add = parse_stock(payload.get("add"))
                        if add is False or add is None or add < 1:
                            self.send_json(400, {"error": "Enter how many to add."})
                            return
                        current = parse_stock(entry.get("stock")) if "stock" in entry else 0
                        if current is False or current is None:
                            current = 0
                        stock = current + add
                        if stock > MAX_STOCK:
                            self.send_json(400, {"error": f"Stock cannot go above {MAX_STOCK}."})
                            return
                        entry["stock"] = stock
                        entry["soldOut"] = False
                    elif "set" in payload:
                        stock = parse_stock(payload.get("set"))
                        if stock is False or stock is None:
                            self.send_json(400, {"error": f"Stock must be between 0 and {MAX_STOCK}."})
                            return
                        entry["stock"] = stock
                        entry["soldOut"] = stock == 0
                    else:
                        self.send_json(400, {"error": "Set how many are available, or add more."})
                        return
                    item.setdefault("colourStock", {})[match] = entry
                    item["inStock"] = item_available(item)
                elif "add" in payload:
                    add = parse_stock(payload.get("add"))
                    if add is False or add is None or add < 1:
                        self.send_json(400, {"error": "Enter how many to add."})
                        return
                    current = parse_stock(item.get("stock")) if "stock" in item else 0
                    if current is False or current is None:
                        current = 0
                    stock = current + add
                    if stock > MAX_STOCK:
                        self.send_json(400, {"error": f"Stock cannot go above {MAX_STOCK}."})
                        return
                    item["stock"] = stock
                    item["inStock"] = True
                elif "set" in payload:
                    stock = parse_stock(payload.get("set"))
                    if stock is False or stock is None:
                        self.send_json(400, {"error": f"Stock must be between 0 and {MAX_STOCK}."})
                        return
                    item["stock"] = stock
                    item["inStock"] = stock > 0
                else:
                    self.send_json(400, {"error": "Set how many are available, or add more."})
                    return
                write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "item": item, "catalog": catalog})
            return

        if path.startswith("/api/admin/items/"):
            item_id = path.rsplit("/", 1)[-1]
            with CATALOG_LOCK:
                catalog, by_id = load_catalog()
                if item_id not in by_id:
                    self.send_json(404, {"error": "That item is not in the shop."})
                    return
                item, error = normalize_item(payload, set(by_id), keep_id=item_id)
                if error:
                    self.send_json(400, {"error": error})
                    return
                if not item.get("colours") and "stock" not in payload and "stock" in by_id[item_id]:
                    item["stock"] = by_id[item_id]["stock"]
                if item.get("colours") and "colourLooks" not in payload:
                    item["colourLooks"] = parse_colour_looks(by_id[item_id].get("colourLooks"), item["colours"])
                catalog["items"] = [item if existing.get("id") == item_id else existing for existing in catalog.get("items") or []]
                error = sync_item_deal(catalog, item, payload)
                if error:
                    self.send_json(400, {"error": error})
                    return
                write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "item": item, "catalog": catalog})
            return

        self.send_json(404, {"error": "Not found"})

    def do_DELETE(self):
        path = urlparse(self.path).path
        if not self.require_admin():
            return
        if path == "/api/admin/suggestions":
            write_json(SUGGESTIONS_PATH, [])
            self.send_json(200, {"ok": True, "groups": []})
            return
        if path == "/api/admin/logo":
            catalog, _ = load_catalog()
            previous = str(catalog.get("logoImage") or "")
            previous_name = Path(previous).name if previous else ""
            if previous_name.startswith("logo"):
                previous_path = IMAGES_DIR / previous_name
                if previous_path.exists():
                    previous_path.unlink(missing_ok=True)
            catalog["logoImage"] = ""
            write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "catalog": catalog})
            return
        if path.startswith("/api/admin/deals/"):
            deal_id = path.rsplit("/", 1)[-1]
            catalog, _ = load_catalog()
            deals = catalog.get("deals") or []
            if not any(deal.get("id") == deal_id for deal in deals):
                self.send_json(404, {"error": "That deal is not in the shop."})
                return
            catalog["deals"] = [deal for deal in deals if deal.get("id") != deal_id]
            write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "catalog": catalog})
            return
        if path.startswith("/api/admin/items/"):
            item_id = path.rsplit("/", 1)[-1]
            catalog, by_id = load_catalog()
            if item_id not in by_id:
                self.send_json(404, {"error": "That item is not in the shop."})
                return
            catalog["items"] = [item for item in catalog.get("items") or [] if item.get("id") != item_id]
            catalog["deals"] = prune_deals_for_item(catalog.get("deals") or [], item_id)
            write_json(ITEMS_PATH, catalog)
            self.send_json(200, {"ok": True, "catalog": catalog})
            return
        self.send_json(404, {"error": "Not found"})


def main():
    PUBLIC.mkdir(exist_ok=True)
    load_sessions()
    if not ORDERS_PATH.exists():
        write_json(ORDERS_PATH, [])
    if not SUGGESTIONS_PATH.exists():
        write_json(SUGGESTIONS_PATH, [])
    if not ADMIN_PATH.exists():
        write_json(ADMIN_PATH, {"password": "changeme"})
        print("Created data/admin.json. Set a password there before using the dashboard.")
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Fidget Orders running at http://{HOST}:{PORT}")
    print(f"Dashboard: http://{HOST}:{PORT}/dashboard")
    server.serve_forever()


if __name__ == "__main__":
    main()

function shopInitials(name) {
  const words = String(name || "")
    .replace(/['’]/g, "")
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "FO";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function applyBrand(catalog) {
  const initials = shopInitials(catalog.shopName);
  const color = catalog.logoColor || "#0f7a62";
  const image = catalog.logoImage || "";
  document.querySelectorAll(".brand-mark").forEach((mark) => {
    mark.replaceChildren();
    mark.style.background = image ? "transparent" : color;
    mark.classList.toggle("has-logo", Boolean(image));
    if (image) {
      const img = document.createElement("img");
      img.src = assetUrl(image);
      img.alt = "";
      mark.append(img);
    } else {
      mark.textContent = initials;
    }
  });
}

async function loadBrand() {
  try {
    const response = await shopFetch("/api/items");
    const catalog = await response.json();
    applyBrand(catalog);
    return catalog;
  } catch (error) {
    return null;
  }
}

loadBrand();

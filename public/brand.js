function shopInitials(name) {
  const words = String(name || "")
    .replace(/['’]/g, "")
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "SF";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function rememberBrand(catalog) {
  try {
    localStorage.setItem(
      "fidget_brand",
      JSON.stringify({
        shopName: catalog.shopName || "",
        logoColor: catalog.logoColor || "",
        logoImage: catalog.logoImage || "",
        tagline: catalog.tagline || "",
      })
    );
  } catch (error) {
    // Private mode can block storage; the live catalog still updates the page.
  }
}

function cachedBrand() {
  try {
    return JSON.parse(localStorage.getItem("fidget_brand") || "null");
  } catch (error) {
    return null;
  }
}

function applyBrand(catalog) {
  if (!catalog) return;
  const initials = shopInitials(catalog.shopName);
  const color = catalog.logoColor || "#0f7a62";
  const image = catalog.logoImage || "";
  const nameEl = document.getElementById("shop-name");
  if (nameEl && catalog.shopName && nameEl.tagName !== "INPUT") {
    nameEl.textContent = catalog.shopName;
  }
  const heroTitle = document.getElementById("hero-title");
  if (heroTitle && catalog.shopName) heroTitle.textContent = catalog.shopName;
  const taglineEl = document.getElementById("tagline");
  if (taglineEl && catalog.tagline && document.body && document.body.classList.contains("shop-home")) {
    taglineEl.textContent = catalog.tagline;
  }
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
  if (catalog.shopName) rememberBrand(catalog);
}

function applyCachedBrand() {
  applyBrand(cachedBrand());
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

applyCachedBrand();
loadBrand();

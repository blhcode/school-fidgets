const banners = document.getElementById("deal-banners");
const aboutEl = document.getElementById("about");

function renderAbout(text) {
  aboutEl.replaceChildren();
  const paragraphs = String(text || "")
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!paragraphs.length) {
    const fallback = document.createElement("p");
    fallback.textContent = "3D printed fidgets, tags, and keychains for school.";
    aboutEl.append(fallback);
    return;
  }
  for (const paragraph of paragraphs) {
    const p = document.createElement("p");
    p.textContent = paragraph;
    aboutEl.append(p);
  }
}

async function loadHome() {
  const response = await shopFetch("/api/items");
  const catalog = await response.json();
  document.getElementById("shop-name").textContent = catalog.shopName;
  document.getElementById("hero-title").textContent = catalog.shopName;
  document.getElementById("tagline").textContent = catalog.tagline || "";
  document.title = catalog.shopName;
  renderAbout(catalog.about || catalog.tagline || "");
  if (catalog.heroImage) {
    document.getElementById("hero-image").src = assetUrl(catalog.heroImage);
  }
  renderBanners(catalog, banners);
}

loadHome().catch(() => {
  aboutEl.textContent = "Could not load the shop.";
});

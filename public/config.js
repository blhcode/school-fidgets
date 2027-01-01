(function () {
  const host = location.hostname;
  const onGitHubPages = host === "blhcode.github.io";
  window.SHOP_API_BASE = onGitHubPages ? "https://school-fidgets-api.isaiahcannings.workers.dev" : "";

  window.shopUrl = function shopUrl(path) {
    const clean = String(path || "");
    if (/^https?:/i.test(clean)) return clean;
    return (window.SHOP_API_BASE || "") + clean;
  };

  window.assetUrl = function assetUrl(path) {
    const text = String(path || "").trim();
    if (!text) return "";
    if (/^(https?:|blob:|data:)/i.test(text)) return text;
    return text.replace(/^\//, "");
  };

  window.shopFetch = function shopFetch(path, options) {
    const opts = Object.assign({}, options || {});
    const headers = Object.assign({}, opts.headers || {});
    const token = sessionStorage.getItem("fidget_admin_token");
    if (token && !headers.Authorization) headers.Authorization = "Bearer " + token;
    opts.headers = headers;
    if (!opts.credentials) {
      opts.credentials = window.SHOP_API_BASE ? "omit" : "same-origin";
    }
    return fetch(shopUrl(path), opts);
  };

  window.shopDeviceId = function shopDeviceId() {
    const key = "fidget_device";
    const valid = (value) => /^[A-Za-z0-9_-]{8,80}$/.test(String(value || ""));
    const readCookie = () => {
      const parts = document.cookie.split("; ");
      for (const part of parts) {
        if (part.startsWith(key + "=")) return decodeURIComponent(part.slice(key.length + 1));
      }
      return "";
    };
    const cookiePath = location.pathname.startsWith("/school-fidgets") ? "/school-fidgets" : "/";
    const writeCookie = (id) => {
      document.cookie = `${key}=${encodeURIComponent(id)}; Max-Age=315360000; Path=${cookiePath}; SameSite=Lax`;
    };
    let id = readCookie();
    if (!valid(id)) {
      try {
        id = localStorage.getItem(key) || "";
      } catch (error) {
        id = "";
      }
    }
    if (!valid(id)) {
      id = crypto.randomUUID ? crypto.randomUUID() : `dev-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }
    writeCookie(id);
    try {
      localStorage.setItem(key, id);
    } catch (error) {
      // Private mode can block storage; the cookie still keeps the id.
    }
    return id;
  };

  window.saveAdminToken = function saveAdminToken(token) {
    if (token) sessionStorage.setItem("fidget_admin_token", token);
  };

  window.clearAdminToken = function clearAdminToken() {
    sessionStorage.removeItem("fidget_admin_token");
  };
})();

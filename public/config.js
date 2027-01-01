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

  window.saveAdminToken = function saveAdminToken(token) {
    if (token) sessionStorage.setItem("fidget_admin_token", token);
  };

  window.clearAdminToken = function clearAdminToken() {
    sessionStorage.removeItem("fidget_admin_token");
  };
})();

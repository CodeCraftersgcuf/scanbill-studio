const appRoot = document.getElementById("app");
const VALID_PAGES = new Set(["dashboard", "shops", "staff", "products", "inventory", "bill", "scan", "orders", "returns", "collections", "expenses", "history", "reports", "audit", "profile"]);
const ACCENTS = [
  ["emerald", "Emerald", "#0f766e"],
  ["blue", "Blue", "#2563eb"],
  ["indigo", "Indigo", "#4f46e5"],
  ["slate", "Slate", "#334155"],
  ["amber", "Amber", "#b45309"],
  ["rose", "Rose", "#be123c"],
];
const prefs = {
  accent: localStorage.getItem("scanbill.accent") || "emerald",
  theme: localStorage.getItem("scanbill.theme") || "light",
  sidebarTone: localStorage.getItem("scanbill.sidebarTone") || "light",
  sidebarCollapsed: localStorage.getItem("scanbill.sidebarCollapsed") === "1",
};
function applyPrefs() {
  const root = document.documentElement;
  root.dataset.accent = prefs.accent;
  root.dataset.theme = prefs.theme;
  root.dataset.sidebar = prefs.sidebarTone;
  localStorage.setItem("scanbill.accent", prefs.accent);
  localStorage.setItem("scanbill.theme", prefs.theme);
  localStorage.setItem("scanbill.sidebarTone", prefs.sidebarTone);
  localStorage.setItem("scanbill.sidebarCollapsed", prefs.sidebarCollapsed ? "1" : "0");
}
applyPrefs();
function parseRoute() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/dashboard") return { page: "dashboard", profileId: null };
  const profileMatch = path.match(/^\/profile\/([^/]+)$/);
  if (profileMatch) return { page: "profile", profileId: decodeURIComponent(profileMatch[1]) };
  const slug = path.slice(1).split("/")[0];
  if (VALID_PAGES.has(slug)) return { page: slug, profileId: null };
  return { page: "dashboard", profileId: null };
}
const initialRoute = parseRoute();
const state = { user: null, csrf: "", page: initialRoute.page, profileId: initialRoute.profileId, lines: [], billShopId: "", imports: [], themeOpen: false };
function routeHref(page, profileId = null) {
  if (page === "profile" && profileId) return `/profile/${encodeURIComponent(profileId)}`;
  return page === "dashboard" ? "/dashboard" : `/${page}`;
}
async function navigate(page, opts = {}) {
  const nextPage = VALID_PAGES.has(page) ? page : "dashboard";
  state.page = nextPage;
  if (nextPage === "profile") state.profileId = opts.profileId || state.profileId || state.user?.id || null;
  const href = routeHref(nextPage, state.profileId);
  if (window.location.pathname !== href) {
    window.history[opts.replace ? "replaceState" : "pushState"]({ page: nextPage, profileId: state.profileId }, "", href);
  }
  state.themeOpen = false;
  await renderShell();
}
window.addEventListener("popstate", () => {
  const route = parseRoute();
  state.page = route.page;
  state.profileId = route.profileId;
  if (state.user) renderShell();
});
const ICONS = {
  dashboard: '<svg viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 10v10h14V10"/><path d="M9 20v-6h6v6"/></svg>',
  shops: '<svg viewBox="0 0 24 24"><path d="M4 9l1.5-5h13L20 9"/><path d="M4 9a3 3 0 0 0 5.3 1.9A3 3 0 0 0 12 12a3 3 0 0 0 2.7-1.1A3 3 0 0 0 20 9"/><path d="M5 12v8h14v-8"/></svg>',
  staff: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9.5" r="2.5"/><path d="M16 14.5a5 5 0 0 1 5.5 5"/></svg>',
  products: '<svg viewBox="0 0 24 24"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z"/><path d="M12 12 20 7.5"/><path d="M12 12v9"/><path d="M12 12 4 7.5"/></svg>',
  inventory: '<svg viewBox="0 0 24 24"><path d="M3 9l9-5 9 5v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9z"/><path d="M7 21v-7h10v7"/><path d="M7 11h10"/></svg>',
  bill: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>',
  scan: '<svg viewBox="0 0 24 24"><path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2"/><path d="M7 12h10"/></svg>',
  orders: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>',
  returns: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M20 20v-6a5 5 0 0 0-5-5H4"/></svg>',
  collections: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/><circle cx="16.5" cy="14" r="1"/></svg>',
  expenses: '<svg viewBox="0 0 24 24"><path d="M12 3v18"/><path d="M16.5 7.5c0-1.6-2-2.5-4.5-2.5s-4.5.9-4.5 2.5 1.5 2.3 4.5 2.8 4.5 1.2 4.5 3-2 2.7-4.5 2.7-4.5-.9-4.5-2.5"/></svg>',
  history: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>',
  reports: '<svg viewBox="0 0 24 24"><path d="M4 20h16"/><rect x="6" y="11" width="3" height="6" rx="1"/><rect x="10.5" y="7" width="3" height="10" rx="1"/><rect x="15" y="4" width="3" height="13" rx="1"/></svg>',
  audit: '<svg viewBox="0 0 24 24"><path d="M12 3 4.5 6.5V12c0 5 3.3 8.5 7.5 9.5 4.2-1 7.5-4.5 7.5-9.5V6.5L12 3z"/><path d="m9 12 2 2 4-4"/></svg>',
  menu: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  palette: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 0 0 0 18h1.5a2 2 0 0 0 0-4H13a1.5 1.5 0 0 1 0-3h3a5 5 0 0 0 5-5 6 6 0 0 0-9-6z"/><circle cx="8" cy="10" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16" cy="9.5" r="1"/></svg>',
};
const nav = [
  ["dashboard", ICONS.dashboard, "Overview", "Main"], ["shops", ICONS.shops, "Shops", "Main"], ["staff", ICONS.staff, "Staff", "Manage"],
  ["products", ICONS.products, "Rate book", "Manage"], ["inventory", ICONS.inventory, "Inventory", "Manage"], ["bill", ICONS.bill, "Create bill", "Work"], ["scan", ICONS.scan, "Scan & bill", "Work"],
  ["orders", ICONS.orders, "Orders", "Work"], ["returns", ICONS.returns, "Returns", "Work"], ["collections", ICONS.collections, "Collections", "Work"], ["expenses", ICONS.expenses, "Expenses", "Work"], ["history", ICONS.history, "Bill history", "Work"],
  ["reports", ICONS.reports, "Reports", "Insights"], ["audit", ICONS.audit, "Audit log", "Insights"],
];
const money = (value) => `Rs ${Number(value || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const dateText = (value) => value ? new Date(value).toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const dateInput = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
function toast(message, error = false) { const box = document.createElement("div"); box.className = `toast${error ? " error" : ""}`; box.textContent = message; document.body.append(box); setTimeout(() => box.remove(), 3400); }
async function getCsrf() { const response = await fetch("/api/csrf", { credentials: "same-origin" }); const data = await response.json(); state.csrf = data.token; return state.csrf; }
async function api(url, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers || {});
  let body = options.body;
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    if (!state.csrf) await getCsrf();
    headers.set("x-csrf-token", state.csrf);
  }
  if (body && !(body instanceof FormData) && typeof body !== "string") { headers.set("Content-Type", "application/json"); body = JSON.stringify(body); }
  const response = await fetch(url, { ...options, method, body, headers, credentials: "same-origin" });
  if (response.status === 204) return null;
  const isJson = response.headers.get("content-type")?.includes("application/json");
  const data = isJson ? await response.json() : await response.text();
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  if (data?.csrfToken) state.csrf = data.csrfToken;
  return data;
}
const isManager = () => ["owner", "admin"].includes(state.user?.role);
const canCollect = () => ["owner", "admin", "cashier"].includes(state.user?.role);
const input = (label, name, type = "text", value = "", extra = "") => `<div class="field"><label for="${esc(name)}">${esc(label)}</label><input id="${esc(name)}" name="${esc(name)}" type="${esc(type)}" value="${esc(value)}" ${extra}></div>`;
const select = (label, name, options, required = false) => `<div class="field"><label for="${esc(name)}">${esc(label)}</label><select id="${esc(name)}" name="${esc(name)}" ${required ? "required" : ""}>${options}</select></div>`;
function pageHead(title, description = "", right = "") { return `<header class="page-head"><div><h1>${esc(title)}</h1>${description ? `<p>${esc(description)}</p>` : ""}</div>${right}</header>`; }
function openModal(title, bodyHtml, { wide = false } = {}) {
  closeModal();
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.id = "active-modal";
  backdrop.innerHTML = `<div class="modal-dialog${wide ? " wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="modal-close" aria-label="Close">×</button></div><div class="modal-body">${bodyHtml}</div></div>`;
  backdrop.querySelector(".modal-close").onclick = closeModal;
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeModal(); });
  document.body.append(backdrop);
  return backdrop.querySelector(".modal-body");
}
function closeModal() {
  document.getElementById("active-modal")?.remove();
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
function panel(title, content, subtitle = "") { return `<section class="panel"><div class="panel-head"><div><h2>${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ""}</div></div>${content}</section>`; }
function statusBadge(value, label) { return `<span class="status ${esc(String(value).toLowerCase())}">${esc(label ?? String(value).replaceAll("_", " "))}</span>`; }
function activeBadge(isActive) { return statusBadge(isActive ? "cleared" : "rejected", isActive ? "Active" : "Inactive"); }
function table(headers, rows, empty = "Nothing here yet.") { return `<div class="scroll-table"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td class="empty" colspan="${headers.length}">${esc(empty)}</td></tr>`}</tbody></table></div>`; }
function bindSearch(inputId, tableContainer) {
  const el = document.getElementById(inputId);
  if (!el || !tableContainer) return;
  el.addEventListener("input", () => {
    const q = el.value.trim().toLowerCase();
    tableContainer.querySelectorAll("tbody tr").forEach((tr) => {
      if (tr.querySelector(".empty")) return;
      tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? "" : "none";
    });
  });
}

function renderLogin(setup = false) {
  appRoot.innerHTML = `<div class="login-wrap"><section class="login-story"><div><span class="brand-mark">S</span><h1>Orders, bills and collections in one clear view.</h1><p>Scan documents, manage rates, track shop balances and review every collection with a complete audit trail.</p></div><div class="foot">Private distributor workspace · Pakistan Rupees</div></section><section class="login-card-wrap"><div class="card"><div class="eyebrow">Welcome</div><h2>${setup ? "Set up your owner account" : "Sign in to ScanBill"}</h2><p class="subtle">${setup ? "Create the first administrator account." : "Your business workspace is private. Sign in with your staff account."}</p><form id="auth-form">${setup ? `${input("Full name", "name", "text", "", "required autocomplete=\"name\"")}${input("Email", "email", "email", "admin@gmail.com", "required autocomplete=\"email\"")}${input("Password (8+ characters)", "password", "password", "", "required minlength=\"8\" autocomplete=\"new-password\"")}` : `${input("Email", "email", "email", "", "required autocomplete=\"username\"")}${input("Password", "password", "password", "", "required autocomplete=\"current-password\"")}`}<div id="auth-error" class="notice error hidden"></div><button class="btn" type="submit">${setup ? "Create owner account" : "Sign in"}</button></form></div></section></div>`;
  document.getElementById("auth-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const form = new FormData(event.currentTarget); const payload = Object.fromEntries(form.entries());
    try { await getCsrf(); const data = await api(setup ? "/api/setup/owner" : "/api/login", { method: "POST", body: payload }); state.user = data.user; await renderShell(); }
    catch (error) { const el = document.getElementById("auth-error"); el.textContent = error.message; el.classList.remove("hidden"); }
  });
}

function themePopoverHtml() {
  return `<div class="theme-popover" id="theme-popover">
    <div class="theme-popover-title"><span>Appearance</span><button type="button" class="btn secondary small" id="reset-theme">Reset</button></div>
    <div>
      <div class="theme-group-label">Accent Color</div>
      <div class="swatch-row">${ACCENTS.map(([key, label, hex]) => `<button type="button" class="swatch${prefs.accent === key ? " active" : ""}" data-accent-pick="${key}" title="${esc(label)}" aria-label="${esc(label)}" style="background:${hex}"></button>`).join("")}</div>
    </div>
    <div>
      <div class="theme-group-label">Theme Mode</div>
      <div class="seg-row">
        <button type="button" class="seg-btn${prefs.theme === "light" ? " active" : ""}" data-theme-pick="light">☀ Light</button>
        <button type="button" class="seg-btn${prefs.theme === "dark" ? " active" : ""}" data-theme-pick="dark">☾ Dark</button>
      </div>
    </div>
    <div>
      <div class="theme-group-label">Sidebar Style</div>
      <div class="seg-row three">
        <button type="button" class="seg-btn${prefs.sidebarTone === "light" ? " active" : ""}" data-sidebar-pick="light">Light</button>
        <button type="button" class="seg-btn${prefs.sidebarTone === "tinted" ? " active" : ""}" data-sidebar-pick="tinted">Tinted</button>
        <button type="button" class="seg-btn${prefs.sidebarTone === "dark" ? " active" : ""}" data-sidebar-pick="dark">Dark</button>
      </div>
    </div>
  </div>`;
}

async function renderShell() {
  const profileHref = routeHref("profile", state.user.id);
  appRoot.innerHTML = `<header class="topbar">
    <div class="topbar-left">
      <button type="button" class="icon-btn" id="sidebar-toggle" title="Toggle sidebar" aria-label="Toggle sidebar">${ICONS.menu}</button>
      <a class="wordmark" href="/dashboard" data-nav-link="dashboard"><span class="brand-mark">S</span> <span>ScanBill</span></a>
    </div>
    <div class="user-area">
      <div class="appearance-wrap">
        <button type="button" class="icon-btn" id="appearance-btn" title="Theme & sidebar colors" aria-label="Theme and sidebar colors">${ICONS.palette}</button>
        ${state.themeOpen ? themePopoverHtml() : ""}
      </div>
      <div><span class="user-name">${esc(state.user.name)}</span><span class="role">${esc(state.user.role.replaceAll("_", " "))}</span></div>
      <a class="btn secondary small" href="${profileHref}" id="my-profile">My profile</a>
      <button class="btn secondary small" id="logout">Sign out</button>
    </div>
  </header>
  <div class="layout${prefs.sidebarCollapsed ? " sidebar-collapsed" : ""}" id="shell-layout">
    <aside class="sidebar" id="sidebar"></aside>
    <main class="main" id="main"></main>
  </div>`;
  const sidebar = document.getElementById("sidebar"); let group = "";
  sidebar.innerHTML = nav.filter(([page]) => page !== "audit" || isManager()).map(([page, icon, label, section]) => {
    const href = routeHref(page);
    const link = `<a class="nav-btn${state.page === page ? " active" : ""}" href="${href}" data-page="${page}" title="${esc(label)}"><span class="nav-icon">${icon}</span><span class="nav-label">${esc(label)}</span></a>`;
    if (group !== section) { group = section; return `<div class="nav-title">${esc(section)}</div>${link}`; }
    return link;
  }).join("");
  sidebar.querySelectorAll("[data-page]").forEach((link) => link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1) return;
    event.preventDefault();
    navigate(link.dataset.page);
  }));
  const brandLink = appRoot.querySelector('[data-nav-link="dashboard"]');
  if (brandLink) brandLink.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1) return;
    event.preventDefault();
    navigate("dashboard");
  });
  document.getElementById("my-profile").addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1) return;
    event.preventDefault();
    navigate("profile", { profileId: state.user.id });
  });
  document.getElementById("logout").addEventListener("click", async () => { try { await api("/api/logout", { method: "POST" }); } catch {} state.user = null; state.csrf = ""; window.history.replaceState({}, "", "/"); renderLogin(); });
  document.getElementById("sidebar-toggle").addEventListener("click", () => {
    prefs.sidebarCollapsed = !prefs.sidebarCollapsed;
    applyPrefs();
    document.getElementById("shell-layout")?.classList.toggle("sidebar-collapsed", prefs.sidebarCollapsed);
  });
  document.getElementById("appearance-btn").addEventListener("click", (event) => {
    event.stopPropagation();
    state.themeOpen = !state.themeOpen;
    const wrap = event.currentTarget.parentElement;
    const existing = wrap.querySelector("#theme-popover");
    if (existing) existing.remove();
    if (state.themeOpen) {
      wrap.insertAdjacentHTML("beforeend", themePopoverHtml());
      bindThemePopover(wrap);
    }
  });
  if (state.themeOpen) bindThemePopover(appRoot.querySelector(".appearance-wrap"));
  await renderPage();
}

function bindThemePopover(container) {
  if (!container) return;
  const pop = container.querySelector("#theme-popover");
  if (!pop) return;
  pop.addEventListener("click", (e) => e.stopPropagation());
  pop.querySelectorAll("[data-accent-pick]").forEach((btn) => btn.addEventListener("click", () => {
    prefs.accent = btn.dataset.accentPick;
    applyPrefs();
    pop.querySelectorAll("[data-accent-pick]").forEach((b) => b.classList.toggle("active", b === btn));
  }));
  pop.querySelectorAll("[data-theme-pick]").forEach((btn) => btn.addEventListener("click", () => {
    prefs.theme = btn.dataset.themePick;
    applyPrefs();
    pop.querySelectorAll("[data-theme-pick]").forEach((b) => b.classList.toggle("active", b === btn));
  }));
  pop.querySelectorAll("[data-sidebar-pick]").forEach((btn) => btn.addEventListener("click", () => {
    prefs.sidebarTone = btn.dataset.sidebarPick;
    applyPrefs();
    pop.querySelectorAll("[data-sidebar-pick]").forEach((b) => b.classList.toggle("active", b === btn));
  }));
  pop.querySelector("#reset-theme")?.addEventListener("click", () => {
    prefs.accent = "emerald";
    prefs.theme = "light";
    prefs.sidebarTone = "light";
    applyPrefs();
    pop.outerHTML = themePopoverHtml();
    bindThemePopover(container);
    toast("Appearance reset to defaults");
  });
}
document.addEventListener("click", () => {
  if (!state.themeOpen) return;
  state.themeOpen = false;
  document.getElementById("theme-popover")?.remove();
});

async function renderPage() {
  const main = document.getElementById("main");
  try {
    const pages = { dashboard: showDashboard, shops: showShops, staff: showStaff, products: showProducts, inventory: showInventory, bill: showBill, scan: showScan, orders: showOrders, returns: showReturns, collections: showCollections, expenses: showExpenses, history: showHistory, reports: showReports, audit: showAudit, profile: showProfile };
    await (pages[state.page] || showDashboard)(main);
  } catch (error) { main.innerHTML = `${pageHead("Something went wrong", "The page could not be loaded.")}<div class="notice error">${esc(error.message)}</div>`; }
}

async function showDashboard(main) {
  const to = state.dashboardRange?.to || dateInput(); const from = state.dashboardRange?.from || dateInput(new Date(Date.now() - 6 * 86400000));
  const query = new URLSearchParams({ from, to });
  const [data, performance] = await Promise.all([api(`/api/dashboard?${query}`), isManager() ? api(`/api/dashboard/performance?${query}`) : Promise.resolve(null)]);
  const right = `<div class="toolbar"><input id="dash-from" type="date" value="${from}"><input id="dash-to" type="date" value="${to}"><button class="btn secondary small" id="dash-refresh">Apply</button></div>`;
  const performancePanels = performance ? `<div style="height:16px"></div><div class="grid two-col">${panel("Team sales", table(["Role", "Name", "Invoices", "Sales"], performance.staff.map((row) => `<tr><td>${esc(row.role)}</td><td><strong>${esc(row.name)}</strong></td><td class="num">${row.invoices}</td><td class="num">${money(row.sales)}</td></tr>`)))}${panel("Brand sales", table(["Brand", "Sales"], performance.brands.map((row) => `<tr><td><strong>${esc(row.brand)}</strong></td><td class="num">${money(row.sales)}</td></tr>`)))}${panel("Top balances", table(["Shop", "Outstanding"], performance.shops.slice(0, 15).map((row) => `<tr><td>${esc(row.name)}</td><td class="num"><strong>${money(row.outstanding)}</strong></td></tr>`)))}</div>` : "";
  const stockAlerts = Number(data.lowStockCount || 0) + Number(data.outOfStockCount || 0);
  main.innerHTML = `${pageHead("Overview", "", right)}<div class="grid kpi-grid kpi-grid-3">${[
    ["Net sales", money(data.totalSales), Number(data.totalReturns || 0) > 0 ? `${data.invoiceCount} invoices · -${money(data.totalReturns)} returns` : `${data.invoiceCount} invoices`],
    ["Collections", money(data.cashAndOnlineCollected), `Net cash after expenses: ${money(data.netCash)}`],
    ["Outstanding", money(data.totalOutstanding), `${data.shopCount} active shops`],
    ["Expenses", money(data.totalExpenses), `${data.expenseCount || 0} recorded entries`],
    ["Stock value", money(data.inventoryValue), `${Number(data.totalStockPieces || 0).toLocaleString("en-PK")} pcs · ${stockAlerts > 0 ? `${stockAlerts} need attention` : "Stock healthy"}`],
    ["Orders booked", money(data.bookedOrderValue), `${Object.values(data.orders).reduce((n, x) => n + x.count, 0)} orders`],
  ].map(([label, value, foot]) => `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value mono">${esc(value)}</div><div class="kpi-foot">${esc(foot)}</div></div>`).join("")}</div><div class="grid two-col">${panel("Orders", `<div class="pill-row">${Object.entries(data.orders).map(([key, value]) => `<span class="pill">${esc(key)} · ${value.count} · ${money(value.bookedValue)}</span>`).join("") || '<span class="muted">No orders in range.</span>'}</div>`)}${panel("Pending payments", `<div class="actions" style="justify-content:space-between"><div><div class="kpi-value" style="margin:0">${data.unverifiedPayments.count}</div><div class="kpi-foot">${money(data.unverifiedPayments.amount)} awaiting review</div></div><button class="btn secondary small" data-goto="collections">Review</button></div>`)}</div>${performancePanels}<div style="height:16px"></div>${panel("Quick actions", `<div class="actions"><button class="btn" data-goto="bill">+ Create bill</button><button class="btn secondary" data-goto="scan">Scan pick list</button><button class="btn secondary" data-goto="inventory">Manage inventory</button><button class="btn secondary" data-goto="expenses">Add expense</button><button class="btn secondary" data-goto="collections">Record payment</button></div>`)}`;
  document.getElementById("dash-refresh").onclick = () => { const start = document.getElementById("dash-from").value; const end = document.getElementById("dash-to").value; state.dashboardRange = { from: start, to: end }; renderPage(); };
  main.querySelectorAll("[data-goto]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.goto)));
}

async function showShops(main) {
  const data = await api("/api/shops?includeInactive=true");
  let staff = { users: [] };
  if (isManager()) staff = await api("/api/users");
  const dsrs = staff.users.filter((user) => user.role === "dsr");
  const bookers = staff.users.filter((user) => user.role === "order_booker");
  const assigneeOptions = (rows, selected = "") => `<option value="">Unassigned</option>${rows.map((user) => `<option value="${esc(user.id)}" ${user.id === selected ? "selected" : ""}>${esc(user.name)}</option>`).join("")}`;
  const rows = data.shops.map((shop) => `<tr><td><strong>${esc(shop.name)}</strong><div class="muted">${esc(shop.phone || shop.territory || "—")}</div></td><td>${esc(shop.assignedDsr?.name || "—")}</td><td>${esc(shop.orderBooker?.name || "—")}</td><td class="num">${money(shop.creditLimit)}</td><td class="num"><strong>${money(shop.currentOutstanding)}</strong></td><td>${activeBadge(shop.active)}</td><td><div class="actions"><button class="btn secondary small" data-ledger="${esc(shop.id)}">Ledger</button>${isManager() ? `<button class="btn secondary small" data-edit-shop="${esc(shop.id)}">Edit</button><button class="btn secondary small" data-schemes="${esc(shop.id)}">Schemes</button><button class="btn danger small" data-delete-shop="${esc(shop.id)}" data-shop-name="${esc(shop.name)}">Delete</button>` : `<button class="btn secondary small" data-schemes="${esc(shop.id)}">Schemes</button>`}</div></td></tr>`);
  const toolbar = `<div class="toolbar"><input type="search" id="shop-search" class="search-input" placeholder="Search shops, DSR…"><button class="btn" id="new-shop-btn">+ Add shop</button></div>`;
  main.innerHTML = `${pageHead("Shops", `${data.shops.length} total`, toolbar)}<div id="shop-table-wrap">${panel("Directory", table(["Shop", "DSR", "Booker", "Credit limit", "Balance", "Status", "Actions"], rows))}</div>`;
  bindSearch("shop-search", document.getElementById("shop-table-wrap"));
  document.getElementById("new-shop-btn").onclick = () => {
    const body = openModal("Add shop", `<form id="shop-form" class="form-grid">${input("Shop name", "name", "text", "", "required")}${input("Contact person", "ownerName")}${input("Phone", "phone", "tel")}${input("Route / territory", "territory")}${input("Credit limit (Rs)", "creditLimit", "number", "0", 'min="0" step="0.01"')}${input("Opening balance (Rs)", "openingBalance", "number", "0", 'step="0.01"')}${input("Address", "address")}${isManager() ? `<div class="field"><label>DSR</label><select name="assignedDsrId">${assigneeOptions(dsrs)}</select></div><div class="field"><label>Order booker</label><select name="orderBookerId">${assigneeOptions(bookers)}</select></div>` : ""}<div class="span-2 actions" style="margin-top:8px"><button class="btn" type="submit">Create shop</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#shop-form").onsubmit = async (event) => { event.preventDefault(); try { const payload = Object.fromEntries(new FormData(event.currentTarget)); await api("/api/shops", { method: "POST", body: payload }); closeModal(); toast("Shop created"); renderPage(); } catch (e) { toast(e.message, true); } };
  };
  main.querySelectorAll("[data-ledger]").forEach((button) => button.addEventListener("click", async () => {
    try {
      const detail = await api(`/api/shops/${button.dataset.ledger}`);
      const history = table(["Date", "Entry", "Debit", "Credit"], detail.ledger.map((row) => `<tr><td>${dateText(row.occurredAt)}</td><td>${esc(row.description)}</td><td class="num">${money(row.debit)}</td><td class="num">${money(row.credit)}</td></tr>`));
      openModal(`${detail.shop.name} · ${money(detail.currentOutstanding)}`, `<div class="pill-row" style="margin-bottom:12px"><span class="pill">Sales ${money(detail.totals.purchases)}</span><span class="pill">Returns ${money(detail.totals.returns)}</span><span class="pill">Paid ${money(detail.totals.verifiedPayments)}</span></div>${history}`, { wide: true });
    } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-edit-shop]").forEach((button) => button.addEventListener("click", async () => {
    try {
      const detail = await api(`/api/shops/${button.dataset.editShop}`); const shop = detail.shop;
      const body = openModal(`Edit ${shop.name}`, `<form id="edit-shop-form" class="form-grid">${input("Shop name", "name", "text", shop.name, "required")}${input("Contact person", "ownerName", "text", shop.ownerName || "")}${input("Phone", "phone", "tel", shop.phone || "")}${input("Route / territory", "territory", "text", shop.territory || "")}${input("Credit limit (Rs)", "creditLimit", "number", shop.creditLimit, 'min="0" step="0.01"')}${input("Address", "address", "text", shop.address || "")}<div class="field"><label>DSR</label><select name="assignedDsrId">${assigneeOptions(dsrs, shop.assignedDsrId)}</select></div><div class="field"><label>Order booker</label><select name="orderBookerId">${assigneeOptions(bookers, shop.orderBookerId)}</select></div><label class="checkbox-row span-2"><input type="checkbox" name="active" ${shop.active ? "checked" : ""}> Active</label><div class="span-2 actions" style="margin-top:8px"><button class="btn">Save</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`, { wide: true });
      body.querySelector("[data-close-modal]").onclick = closeModal;
      body.querySelector("#edit-shop-form").onsubmit = async (event) => {
        event.preventDefault(); const values = Object.fromEntries(new FormData(event.currentTarget)); values.active = event.currentTarget.elements.active.checked;
        try { await api(`/api/shops/${shop.id}`, { method: "PATCH", body: values }); closeModal(); toast("Shop updated"); renderPage(); } catch (e) { toast(e.message, true); }
      };
    } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-delete-shop]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete "${button.dataset.shopName}"?\nLinked shops will be archived instead.`)) return;
    try { const res = await api(`/api/shops/${button.dataset.deleteShop}`, { method: "DELETE" }); toast(res.message || "Shop deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-schemes]").forEach((button) => button.addEventListener("click", async () => {
    try {
      const result = await api(`/api/schemes?shopId=${encodeURIComponent(button.dataset.schemes)}`);
      const controls = result.schemes.map((scheme) => `<label class="checkbox-row" style="margin:8px 0"><input type="checkbox" data-scheme-id="${esc(scheme.id)}" ${scheme.enabledForShop ? "checked" : ""}> ${esc(scheme.name)}</label>`).join("");
      const body = openModal("Shop schemes", controls || '<p class="muted">No active schemes configured.</p>');
      body.querySelectorAll("[data-scheme-id]").forEach((toggle) => toggle.addEventListener("change", async () => {
        try { await api(`/api/shops/${button.dataset.schemes}/schemes/${toggle.dataset.schemeId}`, { method: "PUT", body: { enabled: toggle.checked } }); toast("Saved"); }
        catch (e) { toggle.checked = !toggle.checked; toast(e.message, true); }
      }));
    } catch (e) { toast(e.message, true); }
  }));
}

async function showStaff(main) {
  if (!isManager()) throw new Error("Only owners and administrators can manage staff.");
  const data = await api("/api/users");
  const roleOptions = (selected = "dsr") => [["dsr", "DSR"], ["order_booker", "Order booker"], ["cashier", "Cashier"], ["admin", "Admin"]].map(([v, l]) => `<option value="${v}" ${v === selected ? "selected" : ""}>${l}</option>`).join("");
  const rows = data.users.map((user) => `<tr><td><strong>${esc(user.name)}</strong><div class="muted">${esc(user.email)}</div></td><td>${esc(user.employeeCode || "—")}</td><td>${esc(user.phone || "—")}</td><td>${esc(user.role.replaceAll("_", " "))}<div class="muted">${esc(user.dsrProfile?.territory || user.orderBooker?.territory || "")}</div></td><td>${activeBadge(user.active)}</td><td><div class="actions"><a class="btn secondary small" href="${routeHref("profile", user.id)}" data-profile="${esc(user.id)}">Profile</a><button class="btn secondary small" data-edit-user="${esc(user.id)}">Edit</button><button class="btn secondary small" data-toggle-user="${esc(user.id)}" data-active="${user.active}">${user.active ? "Disable" : "Enable"}</button><button class="btn danger small" data-delete-user="${esc(user.id)}" data-user-name="${esc(user.name)}">Delete</button></div></td></tr>`);
  const toolbar = `<div class="toolbar"><input type="search" id="staff-search" class="search-input" placeholder="Search staff, role…"><button class="btn" id="new-staff-btn">+ Add staff</button></div>`;
  main.innerHTML = `${pageHead("Staff", `${data.users.length} accounts`, toolbar)}<div id="staff-table-wrap">${panel("Team", table(["Name", "Code", "Phone", "Role", "Status", "Actions"], rows))}</div>`;
  bindSearch("staff-search", document.getElementById("staff-table-wrap"));
  document.getElementById("new-staff-btn").onclick = () => {
    const body = openModal("Add staff account", `<form id="staff-form" class="form-grid">${input("Full name", "name", "text", "", "required")}${input("Email", "email", "email", "", "required")}${input("Phone", "phone", "tel")}${input("Employee code", "employeeCode")}${select("Role", "role", roleOptions(), true)}${input("Territory", "territory")}${input("Password (12+ chars)", "password", "password", "", 'required minlength="12"')}<div class="span-2 actions" style="margin-top:8px"><button class="btn" type="submit">Create</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#staff-form").onsubmit = async (event) => { event.preventDefault(); try { const payload = Object.fromEntries(new FormData(event.currentTarget)); await api("/api/users", { method: "POST", body: payload }); closeModal(); toast("Staff created"); renderPage(); } catch (e) { toast(e.message, true); } };
  };
  main.querySelectorAll("[data-edit-user]").forEach((button) => button.addEventListener("click", () => {
    const user = data.users.find((u) => u.id === button.dataset.editUser); if (!user) return;
    const territory = user.dsrProfile?.territory || user.orderBooker?.territory || "";
    const body = openModal(`Edit ${user.name}`, `<form id="edit-staff-form" class="form-grid">${input("Full name", "name", "text", user.name, "required")}${input("Phone", "phone", "tel", user.phone || "")}${input("Employee code", "employeeCode", "text", user.employeeCode || "")}${select("Role", "role", roleOptions(user.role), true)}${input("Territory", "territory", "text", territory)}${input("New password (optional, 12+ chars)", "password", "password", "", 'minlength="12" placeholder="Leave blank to keep"')}<label class="checkbox-row span-2"><input type="checkbox" name="active" ${user.active ? "checked" : ""}> Active</label><div class="span-2 actions" style="margin-top:8px"><button class="btn">Save</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#edit-staff-form").onsubmit = async (event) => {
      event.preventDefault();
      const payload = Object.fromEntries(new FormData(event.currentTarget));
      payload.active = event.currentTarget.elements.active.checked;
      if (!payload.password) delete payload.password;
      try { await api(`/api/users/${user.id}`, { method: "PATCH", body: payload }); closeModal(); toast("Staff updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-toggle-user]").forEach((button) => button.addEventListener("click", async () => { const active = button.dataset.active !== "true"; try { await api(`/api/users/${button.dataset.toggleUser}`, { method: "PATCH", body: { active } }); toast(active ? "Enabled" : "Disabled"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-delete-user]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete "${button.dataset.userName}"?\nLinked accounts will be deactivated instead.`)) return;
    try { const res = await api(`/api/users/${button.dataset.deleteUser}`, { method: "DELETE" }); toast(res.message || "Deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-profile]").forEach((link) => link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1) return;
    event.preventDefault();
    navigate("profile", { profileId: link.dataset.profile });
  }));
}

function weightText(value) {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  return Number.isFinite(num) ? `${num.toFixed(2)} kg` : "—";
}
function productFormFields(product = null, rate = {}) {
  return `${input("Brand", "brand", "text", product?.brand?.name || "", "required")}${input("Product name", "name", "text", product?.name || "", "required")}${input("SKU", "sku", "text", product?.sku || "", "required")}${input("Pcs / CS", "piecesPerCarton", "number", product?.piecesPerCarton || "1", 'min="1" required')}${input("Net weight (kg)", "netWeight", "number", product?.netWeight ?? "", 'min="0" step="0.0001" placeholder="Optional"')}${input("Base CS price (Rs)", "baseCartonPrice", "number", rate.baseCartonPrice ?? "0", 'min="0" step="0.01"')}${input("Base PC price (Rs)", "basePiecePrice", "number", rate.basePiecePrice ?? "0", 'min="0" step="0.0001"')}${input("Amount for GST (Rs)", "amountForGst", "number", rate.amountForGst ?? "0", 'min="0" step="0.01"')}${input("Disc. (Rs)", "discountAmount", "number", rate.discountAmount ?? "0", 'min="0" step="0.01"')}${input("GST (Rs)", "gstAmount", "number", rate.gstAmount ?? "0", 'min="0" step="0.01"')}${input("Adv. Tax (Rs)", "advTaxAmount", "number", rate.advTaxAmount ?? "0", 'min="0" step="0.01"')}${input("Net Amount / PC (Rs)", "pieceRate", "number", rate.pieceRate ?? "0", 'min="0" step="0.0001" required')}${input("Effective date", "effectiveAt", "date", dateInput())}`;
}
function bindProductRateCalc(form) {
  const get = (name) => form.elements[name];
  const recalcFromBreakdown = () => {
    const base = Number(get("basePiecePrice").value || 0);
    const disc = Number(get("discountAmount").value || 0);
    const gst = Number(get("gstAmount").value || 0);
    const adv = Number(get("advTaxAmount").value || 0);
    const netPc = Math.max(0, base - disc + gst + adv);
    get("pieceRate").value = netPc.toFixed(2);
  };
  ["basePiecePrice", "discountAmount", "gstAmount", "advTaxAmount"].forEach((name) => get(name)?.addEventListener("input", recalcFromBreakdown));
}
function normalizeProductPayload(form) {
  const payload = Object.fromEntries(new FormData(form));
  payload.piecesPerCarton = Number(payload.piecesPerCarton);
  if (payload.netWeight === "") payload.netWeight = null;
  return payload;
}

async function showProducts(main) {
  const [{ products }, { schemes }] = await Promise.all([api("/api/products"), api("/api/schemes")]);
  const rows = products.map((product) => {
    const r = product.rates[0] || {};
    const actions = isManager() ? `<button class="btn secondary small" data-edit-product="${esc(product.id)}">Edit</button><button class="btn secondary small" data-rate-history="${esc(product.id)}" data-product-name="${esc(product.name)}">Rates</button><button class="btn danger small" data-delete-product="${esc(product.id)}" data-product-name="${esc(product.name)}">Delete</button>` : "";
    return `<tr><td><strong>${esc(product.brand.name)}</strong></td><td>${esc(product.name)}</td><td class="mono">${esc(product.sku)}</td><td class="num">${product.piecesPerCarton}</td><td class="num">${weightText(product.netWeight)}</td><td class="num">${money(r.basePiecePrice)}</td><td class="num">${money(r.discountAmount)}</td><td class="num">${money(r.gstAmount)}</td><td class="num">${money(r.advTaxAmount)}</td><td class="num"><strong>${money(r.pieceRate)}</strong></td><td>${dateText(r.effectiveAt)}</td><td><div class="actions">${actions}</div></td></tr>`;
  });
  const schemeRows = schemes.map((scheme) => `<tr><td><strong>${esc(scheme.name)}</strong>${scheme.description ? `<div class="muted">${esc(scheme.description)}</div>` : ""}</td><td>${scheme.products.map((row) => `${esc(row.product.name)} · ${row.freePieces} free · ${row.discountPercent}%`).join("; ")}</td><td>${activeBadge(scheme.active)}</td><td><div class="actions">${isManager() ? `<button class="btn secondary small" data-edit-scheme="${esc(scheme.id)}">Edit</button><button class="btn danger small" data-delete-scheme="${esc(scheme.id)}" data-scheme-name="${esc(scheme.name)}">Delete</button>` : ""}</div></td></tr>`);
  const toolbar = `<div class="toolbar"><input type="search" id="product-search" class="search-input" placeholder="Search brand, product, SKU…">${isManager() ? `<button class="btn secondary" id="sync-pdf-catalog-btn">Sync PDF Rate Book (33)</button><button class="btn secondary" id="new-scheme-btn">+ Scheme</button><button class="btn" id="new-product-btn">+ Product</button>` : ""}</div>`;
  main.innerHTML = `${pageHead("Rate book", `${products.length} active products · billing uses Net PC rate`, toolbar)}<div id="product-table-wrap">${panel("Products", table(["Brand", "Product", "SKU", "Pcs/CS", "Weight", "Base PC", "Disc.", "GST", "Adv.Tax", "Net PC", "Effective", "Actions"], rows))}</div><div style="height:16px"></div>${panel("Schemes", table(["Scheme", "Rule", "Status", "Actions"], schemeRows, "No schemes configured."))}`;
  bindSearch("product-search", document.getElementById("product-table-wrap"));
  const syncBtn = document.getElementById("sync-pdf-catalog-btn");
  if (syncBtn) syncBtn.onclick = async () => {
    if (!confirm("Replace active Rate Book with the 33 SKUs from Invoice NWB000099287 (Net Amount used for billing)?\n\nUnused old products will be deleted. Products used in past bills will be archived.")) return;
    syncBtn.disabled = true;
    try {
      const res = await api("/api/products/sync-pdf-catalog", { method: "POST" });
      toast(`Synced ${res.syncedCount} PDF SKUs (${res.deletedOld} deleted, ${res.archivedOld} archived)`);
      renderPage();
    } catch (e) {
      toast(e.message, true);
      syncBtn.disabled = false;
    }
  };
  const newProdBtn = document.getElementById("new-product-btn");
  if (newProdBtn) newProdBtn.onclick = () => {
    const body = openModal("Add product", `<form id="product-form" class="form-grid">${productFormFields()}<div class="span-2 actions" style="margin-top:8px"><button class="btn" type="submit">Add product</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    const form = body.querySelector("#product-form");
    bindProductRateCalc(form);
    form.onsubmit = async (event) => { event.preventDefault(); try { await api("/api/products", { method: "POST", body: normalizeProductPayload(event.currentTarget) }); closeModal(); toast("Product added"); renderPage(); } catch (e) { toast(e.message, true); } };
  };
  const newSchemeBtn = document.getElementById("new-scheme-btn");
  if (newSchemeBtn) newSchemeBtn.onclick = () => {
    const body = openModal("Add scheme", `<form id="scheme-form" class="form-grid">${input("Scheme name", "name", "text", "", "required")}${select("Product", "productId", `<option value="">Choose product…</option>${products.map((p) => `<option value="${esc(p.id)}">${esc(p.brand.name)} · ${esc(p.name)}</option>`).join("")}`, true)}${input("Free pieces", "freePieces", "number", "0", 'min="0" step="1"')}${input("Discount %", "discountPercent", "number", "0", 'min="0" max="100" step="0.001"')}${input("Notes", "description")}<div class="span-2 actions" style="margin-top:8px"><button class="btn">Create scheme</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#scheme-form").onsubmit = async (event) => { event.preventDefault(); const payload = Object.fromEntries(new FormData(event.currentTarget)); try { await api("/api/schemes", { method: "POST", body: { name: payload.name, description: payload.description, productRules: [{ productId: payload.productId, freePieces: Number(payload.freePieces || 0), discountPercent: payload.discountPercent || "0" }] } }); closeModal(); toast("Scheme created"); renderPage(); } catch (e) { toast(e.message, true); } };
  };
  main.querySelectorAll("[data-edit-product]").forEach((button) => button.addEventListener("click", () => {
    const product = products.find((p) => p.id === button.dataset.editProduct); if (!product) return;
    const rate = product.rates[0] || {};
    const body = openModal(`Edit ${product.name}`, `<form id="edit-product-form" class="form-grid">${productFormFields(product, rate)}<div class="span-2 actions" style="margin-top:8px"><button class="btn">Save</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    const form = body.querySelector("#edit-product-form");
    bindProductRateCalc(form);
    form.onsubmit = async (event) => {
      event.preventDefault();
      try { await api(`/api/products/${product.id}`, { method: "PATCH", body: normalizeProductPayload(event.currentTarget) }); closeModal(); toast("Product updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-rate-history]").forEach((button) => button.addEventListener("click", async () => {
    try {
      const { rates } = await api(`/api/products/${button.dataset.rateHistory}/rates`);
      openModal(`Rate history · ${button.dataset.productName}`, table(["Effective", "Base PC", "Disc.", "GST", "Adv.Tax", "Net PC"], rates.map((r) => `<tr><td>${dateText(r.effectiveAt)}</td><td class="num">${money(r.basePiecePrice)}</td><td class="num">${money(r.discountAmount)}</td><td class="num">${money(r.gstAmount)}</td><td class="num">${money(r.advTaxAmount)}</td><td class="num"><strong>${money(r.pieceRate)}</strong></td></tr>`), "No rate history."), { wide: true });
    } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-edit-scheme]").forEach((button) => button.addEventListener("click", () => {
    const scheme = schemes.find((s) => s.id === button.dataset.editScheme); if (!scheme) return;
    const body = openModal(`Edit ${scheme.name}`, `<form id="edit-scheme-form" class="form-grid">${input("Scheme name", "name", "text", scheme.name, "required")}${input("Notes", "description", "text", scheme.description || "")}<label class="checkbox-row span-2"><input type="checkbox" name="active" ${scheme.active ? "checked" : ""}> Active</label><div class="span-2 actions" style="margin-top:8px"><button class="btn">Save</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#edit-scheme-form").onsubmit = async (event) => {
      event.preventDefault();
      const payload = Object.fromEntries(new FormData(event.currentTarget));
      payload.active = event.currentTarget.elements.active.checked;
      try { await api(`/api/schemes/${scheme.id}`, { method: "PATCH", body: payload }); closeModal(); toast("Scheme updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-delete-product]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete "${button.dataset.productName}"?\nUsed products will be archived instead.`)) return;
    try { const res = await api(`/api/products/${button.dataset.deleteProduct}`, { method: "DELETE" }); toast(res.message || "Deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-delete-scheme]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete scheme "${button.dataset.schemeName}"?`)) return;
    try { const res = await api(`/api/schemes/${button.dataset.deleteScheme}`, { method: "DELETE" }); toast(res.message || "Deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
}

function stockBadge(status) {
  if (status === "in_stock") return statusBadge("cleared", "In stock");
  if (status === "low") return statusBadge("low", "Low stock");
  if (status === "negative") return statusBadge("negative", "Deficit");
  return statusBadge("pending", "Out of stock");
}
function movementLabel(type) {
  const map = {
    opening: ["cleared", "Opening"],
    stock_in: ["cleared", "Received Co."],
    return_in: ["cleared", "Return in"],
    transfer_out: ["pending", "Transfer out"],
    sale: ["picklist", "Sale out"],
    picklist_out: ["picklist", "Pick list out"],
    damage: ["negative", "Damage"],
    adjustment: ["pending", "Manual edit"],
  };
  const [cls, label] = map[type] || ["pending", type];
  return statusBadge(cls, label);
}

async function showInventory(main) {
  const selectedDate = state.inventoryDate || dateInput();
  const data = await api(`/api/inventory?date=${encodeURIComponent(selectedDate)}`);
  const { summary, items, movements } = data;
  const brands = [...new Set(items.map((p) => p.brand))].sort();
  let activeTab = state.inventoryTab || "stock";

  const headActions = `<div class="toolbar">
    <div class="date-nav">
      <button type="button" class="btn secondary small" id="inv-prev-day" title="Previous day">←</button>
      <input type="date" id="inv-date" value="${esc(selectedDate)}" aria-label="Stock date">
      <button type="button" class="btn secondary small" id="inv-today">Today</button>
      <button type="button" class="btn secondary small" id="inv-next-day" title="Next day">→</button>
    </div>
    ${canCollect() ? `<button type="button" class="btn small" id="stock-in-btn">+ Received Co.</button><button type="button" class="btn secondary small" id="transfer-out-btn">Transfer Out</button>` : ""}
    ${isManager() ? `<button type="button" class="btn secondary small" id="bulk-opening-btn">Bulk Edit Stock</button><button type="button" class="btn secondary small" id="sync-excel-stock-btn">Sync 27-Dec Excel (45)</button>` : ""}
    <a class="btn secondary small" href="/api/inventory/export.csv?date=${encodeURIComponent(selectedDate)}">CSV</a>
    <a class="btn secondary small" href="/api/inventory/export.pdf?date=${encodeURIComponent(selectedDate)}" target="_blank" rel="noopener">PDF</a>
  </div>`;

  main.innerHTML = `${pageHead("Inventory", `${selectedDate} · ${summary.skuCount} SKUs · instant edit (no approval needed)`, headActions)}
    <div class="grid kpi-grid report-kpi-grid">
      <div class="kpi"><div class="kpi-label">Closing Stock (PC)</div><div class="kpi-value mono">${Number(summary.totalClosing || 0).toLocaleString("en-PK")}</div><div class="kpi-foot">Opening: ${Number(summary.totalOpening || 0).toLocaleString("en-PK")} pc</div></div>
      <div class="kpi"><div class="kpi-label">Closing Cartons</div><div class="kpi-value mono">${Number(summary.totalCartons || 0).toLocaleString("en-PK")}</div><div class="kpi-foot">${summary.skuCount} active SKUs</div></div>
      <div class="kpi"><div class="kpi-label">Total Weight</div><div class="kpi-value mono">${esc(summary.totalTons)} Tons</div><div class="kpi-foot">Net product weight</div></div>
      <div class="kpi"><div class="kpi-label">Stock Value</div><div class="kpi-value mono">${money(summary.totalValue)}</div><div class="kpi-foot">Valued at Net PC rate</div></div>
      <div class="kpi"><div class="kpi-label">Day Movement</div><div class="kpi-value mono" style="font-size:16px">-${Number(summary.totalSale || 0).toLocaleString("en-PK")} sold</div><div class="kpi-foot">+${Number(summary.totalReceived || 0).toLocaleString("en-PK")} rec · -${Number(summary.totalTransfer || 0).toLocaleString("en-PK")} trf</div></div>
    </div>
    <div class="report-tabs" role="tablist" aria-label="Inventory view">
      <button type="button" class="report-tab" data-inv-tab="stock">Stock Sheet</button>
      <button type="button" class="report-tab" data-inv-tab="movements">Stock History</button>
    </div>
    <div id="inventory-body"></div>`;

  const setInvDate = (next) => { state.inventoryDate = next || dateInput(); renderPage(); };
  document.getElementById("inv-date").onchange = (e) => setInvDate(e.target.value);
  document.getElementById("inv-prev-day").onclick = () => setInvDate(shiftDateStr(selectedDate, -1));
  document.getElementById("inv-next-day").onclick = () => setInvDate(shiftDateStr(selectedDate, 1));
  document.getElementById("inv-today").onclick = () => setInvDate(dateInput());

  const renderTab = () => {
    state.inventoryTab = activeTab;
    main.querySelectorAll("[data-inv-tab]").forEach((b) => b.classList.toggle("active", b.dataset.invTab === activeTab));
    const bodyEl = document.getElementById("inventory-body");
    if (activeTab === "stock") {
      const brandOpts = `<option value="">All brands</option>${brands.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("")}`;
      const statusOpts = `<option value="">All statuses</option><option value="in_stock">In stock</option><option value="low">Low stock</option><option value="out">Out of stock</option><option value="negative">Deficit</option>`;
      bodyEl.innerHTML = panel(`Stock Sheet · ${selectedDate}`, `<div class="table-toolbar" style="flex-wrap:wrap;gap:8px">
        <input type="search" id="inv-search" class="search-input" placeholder="Search SKU, brand, product…">
        <select id="inv-brand-filter" style="max-width:160px">${brandOpts}</select>
        <select id="inv-status-filter" style="max-width:160px">${statusOpts}</select>
      </div><div id="inv-stock-table"></div>`);
      const renderStockRows = () => {
        const q = (document.getElementById("inv-search").value || "").trim().toLowerCase();
        const bf = document.getElementById("inv-brand-filter").value;
        const sf = document.getElementById("inv-status-filter").value;
        const filtered = items.filter((r) => {
          if (bf && r.brand !== bf) return false;
          if (sf && r.status !== sf) return false;
          if (!q) return true;
          return `${r.sku} ${r.brand} ${r.name}`.toLowerCase().includes(q);
        });
        const sumF = (k) => filtered.reduce((t, r) => t + Number(r[k] || 0), 0);
        const totCs = Math.round(filtered.reduce((t, r) => t + Number(r.closingCartonsExact || 0), 0));
        const totTons = filtered.reduce((t, r) => t + Number(r.tons || 0), 0);
        const rows = filtered.map((r) => `<tr>
          <td><strong>${esc(r.name)}</strong><div class="muted" style="font-size:11px"><span class="mono">${esc(r.sku)}</span> · ${esc(r.brand)} · ${r.piecesPerCarton} pcs/CS</div></td>
          <td class="num">${Number(r.openingQty || 0).toLocaleString("en-PK")}</td>
          <td class="num">${r.receivedCompany > 0 ? `<span class="inv-delta-pos">+${r.receivedCompany.toLocaleString("en-PK")}</span>` : "—"}</td>
          <td class="num">${r.transferOut > 0 ? `<span style="color:var(--amber)">${r.transferOut.toLocaleString("en-PK")}</span>` : "—"}</td>
          <td class="num">${r.saleQty > 0 ? `<span class="inv-delta-neg">${r.saleQty.toLocaleString("en-PK")}</span>` : "—"}</td>
          <td class="num"><strong style="color:${r.closingQty < 0 ? "var(--red)" : ""}">${Number(r.closingQty || 0).toLocaleString("en-PK")}</strong></td>
          <td class="num"><strong>${Number(r.closingCartons || 0).toLocaleString("en-PK")}</strong></td>
          <td class="num">${Number(r.tons || 0) > 0 ? Number(r.tons).toFixed(2) : "—"}</td>
          <td><div class="actions">
            ${canCollect() ? `<button class="btn secondary small" data-inv-adjust="${esc(r.id)}">Edit</button>` : ""}
            <button class="btn secondary small" data-inv-ledger="${esc(r.id)}">History</button>
          </div></td>
        </tr>`);
        const foot = filtered.length ? `<tfoot><tr>
          <td><strong>Total Stock (${filtered.length} SKUs)</strong></td>
          <td class="num"><strong>${sumF("openingQty").toLocaleString("en-PK")}</strong></td>
          <td class="num"><strong>${sumF("receivedCompany").toLocaleString("en-PK")}</strong></td>
          <td class="num"><strong>${sumF("transferOut").toLocaleString("en-PK")}</strong></td>
          <td class="num"><strong>${sumF("saleQty").toLocaleString("en-PK")}</strong></td>
          <td class="num"><strong>${sumF("closingQty").toLocaleString("en-PK")}</strong></td>
          <td class="num"><strong>${totCs.toLocaleString("en-PK")}</strong></td>
          <td class="num"><strong>${totTons.toFixed(2)}</strong></td>
          <td></td>
        </tr></tfoot>` : "";
        document.getElementById("inv-stock-table").innerHTML = `<div class="scroll-table"><table><thead><tr><th>SKU Description</th><th class="num">Opening (PC)</th><th class="num">Received Co.</th><th class="num">Transfer Out</th><th class="num">Sale (PC)</th><th class="num">Closing (PC)</th><th class="num">Closing (CS)</th><th class="num">Tons</th><th>Actions</th></tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td class="empty" colspan="9">No products match filters.</td></tr>`}</tbody>${foot}</table></div>`;
        bindRowActions();
      };
      document.getElementById("inv-search").oninput = renderStockRows;
      document.getElementById("inv-brand-filter").onchange = renderStockRows;
      document.getElementById("inv-status-filter").onchange = renderStockRows;
      renderStockRows();
      return;
    }

    const typeOpts = `<option value="">All types</option><option value="opening">Opening</option><option value="stock_in">Received Co.</option><option value="transfer_out">Transfer out</option><option value="sale">Sale out</option><option value="picklist_out">Pick list out</option><option value="return_in">Return in</option><option value="damage">Damage</option><option value="adjustment">Manual edit</option>`;
    bodyEl.innerHTML = panel(`Stock History (latest ${movements.length})`, `<div class="table-toolbar" style="flex-wrap:wrap;gap:8px">
      <input type="search" id="mov-search" class="search-input" placeholder="Search SKU, product, note, staff…">
      <select id="mov-type-filter" style="max-width:170px">${typeOpts}</select>
    </div><div id="inv-mov-table"></div>`);
    const renderMovRows = () => {
      const q = (document.getElementById("mov-search").value || "").trim().toLowerCase();
      const tf = document.getElementById("mov-type-filter").value;
      const filtered = movements.filter((m) => {
        if (tf && m.type !== tf) return false;
        if (!q) return true;
        return `${m.sku} ${m.brand} ${m.productName} ${m.note || ""} ${m.actor}`.toLowerCase().includes(q);
      });
      const rows = filtered.map((m) => `<tr>
        <td>${dateText(m.occurredAt)}</td>
        <td>${movementLabel(m.type)}</td>
        <td class="mono">${esc(m.sku)}</td>
        <td><strong>${esc(m.productName)}</strong></td>
        <td class="num"><strong class="${m.quantityDelta > 0 ? "inv-delta-pos" : "inv-delta-neg"}">${m.quantityDelta > 0 ? "+" : ""}${m.quantityDelta}</strong></td>
        <td class="num">${m.balanceAfter}</td>
        <td class="num">${money(m.unitCost)}</td>
        <td>${esc(m.note || "—")}</td>
        <td>${esc(m.actor)}</td>
      </tr>`);
      document.getElementById("inv-mov-table").innerHTML = table(["Date", "Type", "SKU", "Product", "Delta", "Balance", "Unit Cost", "Note", "By"], rows, "No stock movements recorded yet.");
    };
    document.getElementById("mov-search").oninput = renderMovRows;
    document.getElementById("mov-type-filter").onchange = renderMovRows;
    renderMovRows();
  };

  const bindRowActions = () => {
    main.querySelectorAll("[data-inv-adjust]").forEach((btn) => btn.onclick = () => {
      const item = items.find((x) => x.id === btn.dataset.invAdjust);
      if (!item) return;
      const body = openModal(`Edit stock · ${item.name}`, `<div class="return-bill-meta">
        <div><span>SKU</span><strong class="mono">${esc(item.sku)}</strong></div>
        <div><span>Current Stock</span><strong>${item.stockQty.toLocaleString("en-PK")} pc</strong></div>
        <div><span>Pcs / CS</span><strong>${item.piecesPerCarton}</strong></div>
        <div><span>Weight / PC</span><strong>${item.netWeight ? `${item.netWeight} kg` : "—"}</strong></div>
      </div>
      <form id="inv-adjust-form" class="form-grid">
        ${select("Action", "mode", `<option value="set">Set exact closing count</option><option value="add">Add Received Company (+)</option><option value="transfer">Transfer Out (-)</option><option value="remove">Remove stock (-)</option><option value="damage">Damage write-off (-)</option>`, true)}
        ${input("Quantity (pieces)", "quantity", "number", String(Math.max(0, item.stockQty)), 'min="0" step="1" required')}
        ${input("Date", "occurredAt", "date", selectedDate, "required")}
        ${input("Reorder alert (pc)", "reorderLevel", "number", String(item.reorderLevel || 0), 'min="0" step="1"')}
        <div class="span-2">${input("Note / destination", "note", "text", "", 'placeholder="Company invoice, Transfer to Pensara, count fix…" maxlength="300"')}</div>
        <div class="span-2 actions" style="margin-top:8px;justify-content:flex-end">
          <button type="button" class="btn secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn">Save immediately</button>
        </div>
      </form>`);
      body.querySelector("[data-close-modal]").onclick = closeModal;
      body.querySelector("#inv-adjust-form").onsubmit = async (event) => {
        event.preventDefault();
        const fd = new FormData(event.currentTarget);
        try {
          await api("/api/inventory/adjust", {
            method: "POST",
            body: {
              productId: item.id,
              mode: fd.get("mode"),
              quantity: Number(fd.get("quantity") || 0),
              occurredAt: fd.get("occurredAt"),
              reorderLevel: Number(fd.get("reorderLevel") || 0),
              note: fd.get("note") || "",
            },
          });
          closeModal();
          toast("Stock updated");
          renderPage();
        } catch (e) { toast(e.message, true); }
      };
    });

    main.querySelectorAll("[data-inv-ledger]").forEach((btn) => btn.onclick = async () => {
      try {
        const res = await api(`/api/inventory/${encodeURIComponent(btn.dataset.invLedger)}/movements`);
        const rows = res.movements.map((m) => `<tr><td>${dateText(m.occurredAt)}</td><td>${movementLabel(m.type)}</td><td class="num"><strong class="${m.quantityDelta > 0 ? "inv-delta-pos" : "inv-delta-neg"}">${m.quantityDelta > 0 ? "+" : ""}${m.quantityDelta}</strong></td><td class="num">${m.balanceAfter}</td><td class="num">${money(m.unitCost)}</td><td>${esc(m.note || "—")}</td><td>${esc(m.actor)}</td></tr>`);
        openModal(`Stock history · ${res.product.name} (${res.product.stockQty.toLocaleString("en-PK")} pc)`, table(["Date", "Type", "Delta", "Balance", "Unit Cost", "Note", "By"], rows, "No movements for this product yet."), { wide: true });
      } catch (e) { toast(e.message, true); }
    });
  };

  main.querySelectorAll("[data-inv-tab]").forEach((b) => b.onclick = () => { activeTab = b.dataset.invTab; renderTab(); });

  const syncExcelBtn = document.getElementById("sync-excel-stock-btn");
  if (syncExcelBtn) syncExcelBtn.onclick = async () => {
    if (!confirm("Load all 45 SKUs and exact 27-Dec-2026 Excel stock (249,970 closing pcs · 2,906 cartons · 18.23 tons)?\n\nExisting Rate Book prices will be preserved.")) return;
    syncExcelBtn.disabled = true;
    try {
      const res = await api("/api/inventory/sync-excel-stock", { method: "POST" });
      toast(`Synced ${res.syncedCount} SKUs (${res.totalClosing.toLocaleString("en-PK")} pcs · ${res.totalTons} Tons)`);
      state.inventoryDate = res.date;
      renderPage();
    } catch (e) {
      toast(e.message, true);
      syncExcelBtn.disabled = false;
    }
  };

  const stockInBtn = document.getElementById("stock-in-btn");
  if (stockInBtn) stockInBtn.onclick = () => {
    const prodOpts = `<option value="">Choose product…</option>${items.map((p) => `<option value="${esc(p.id)}" data-pcs="${p.piecesPerCarton}" data-rate="${esc(p.netRate)}">${esc(p.name)} (${esc(p.sku)})</option>`).join("")}`;
    const lineHtml = () => `<div class="stock-in-row">
      <select data-si-field="productId">${prodOpts}</select>
      <input type="number" min="0" step="1" value="0" data-si-field="cartons" aria-label="Cartons">
      <input type="number" min="0" step="1" value="1" data-si-field="pieces" aria-label="Pieces">
      <input type="number" min="0" step="0.01" value="0" data-si-field="unitCost" aria-label="Unit cost">
      <button type="button" class="btn danger small" data-si-remove title="Remove">×</button>
    </div>`;
    const body = openModal("Received Stock (Company)", `<form id="stock-in-form">
      <div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:12px">
        ${input("Date", "occurredAt", "date", selectedDate, "required")}
        ${input("Company Invoice Ref", "supplierRef", "text", "", 'placeholder="Optional ref no." maxlength="120"')}
        ${input("Notes", "note", "text", "", 'placeholder="Received at warehouse" maxlength="300"')}
      </div>
      <div class="panel-head" style="margin-bottom:6px">
        <h2 style="font-size:14px">Products received</h2>
        <button type="button" class="btn secondary small" id="si-add-line">+ Add row</button>
      </div>
      <div class="stock-in-head"><span>Product</span><span style="text-align:right">CS</span><span style="text-align:right">PC</span><span style="text-align:right">Cost / PC</span><span></span></div>
      <div id="si-lines">${lineHtml()}</div>
      <div class="actions" style="margin-top:14px;justify-content:flex-end">
        <button type="button" class="btn secondary" data-close-modal>Cancel</button>
        <button type="submit" class="btn" id="si-submit">Save Received Stock</button>
      </div>
    </form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    const linesWrap = body.querySelector("#si-lines");
    const bindSiRow = (row) => {
      const sel = row.querySelector('[data-si-field="productId"]');
      const costEl = row.querySelector('[data-si-field="unitCost"]');
      sel.onchange = () => {
        const opt = sel.options[sel.selectedIndex];
        if (opt?.dataset.rate) costEl.value = Number(opt.dataset.rate).toFixed(2);
      };
      row.querySelector("[data-si-remove]").onclick = () => { if (linesWrap.children.length > 1) row.remove(); };
    };
    linesWrap.querySelectorAll(".stock-in-row").forEach(bindSiRow);
    body.querySelector("#si-add-line").onclick = () => {
      linesWrap.insertAdjacentHTML("beforeend", lineHtml());
      bindSiRow(linesWrap.lastElementChild);
    };
    body.querySelector("#stock-in-form").onsubmit = async (event) => {
      event.preventDefault();
      const submit = body.querySelector("#si-submit");
      submit.disabled = true;
      const rows = [...linesWrap.querySelectorAll(".stock-in-row")].map((row) => ({
        productId: row.querySelector('[data-si-field="productId"]').value,
        cartons: Number(row.querySelector('[data-si-field="cartons"]').value || 0),
        pieces: Number(row.querySelector('[data-si-field="pieces"]').value || 0),
        unitCost: row.querySelector('[data-si-field="unitCost"]').value || undefined,
      })).filter((r) => r.productId && (r.cartons > 0 || r.pieces > 0));
      if (!rows.length) { toast("Select at least one product with quantity > 0", true); submit.disabled = false; return; }
      const fd = new FormData(event.currentTarget);
      try {
        const res = await api("/api/inventory/stock-in", {
          method: "POST",
          body: { occurredAt: fd.get("occurredAt"), supplierRef: fd.get("supplierRef") || "", note: fd.get("note") || "", items: rows },
        });
        closeModal();
        toast(`Stock received: +${res.totalAdded.toLocaleString("en-PK")} pcs across ${res.linesRecorded} SKUs`);
        renderPage();
      } catch (e) { toast(e.message, true); submit.disabled = false; }
    };
  };

  const transferBtn = document.getElementById("transfer-out-btn");
  if (transferBtn) transferBtn.onclick = () => {
    const prodOpts = `<option value="">Choose product…</option>${items.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.sku)}) · ${p.stockQty} pc</option>`).join("")}`;
    const lineHtml = () => `<div class="stock-in-row" style="grid-template-columns:minmax(220px,2.8fr) 86px 86px 36px">
      <select data-tr-field="productId">${prodOpts}</select>
      <input type="number" min="0" step="1" value="0" data-tr-field="cartons" aria-label="Cartons">
      <input type="number" min="0" step="1" value="1" data-tr-field="pieces" aria-label="Pieces">
      <button type="button" class="btn danger small" data-tr-remove title="Remove">×</button>
    </div>`;
    const body = openModal("Transfer Out Stock", `<form id="transfer-out-form">
      <div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:12px">
        ${input("Date", "occurredAt", "date", selectedDate, "required")}
        ${input("Destination", "destination", "text", "Pensara", 'required maxlength="120"')}
        ${input("Notes", "note", "text", "", 'placeholder="Optional note" maxlength="300"')}
      </div>
      <div class="panel-head" style="margin-bottom:6px">
        <h2 style="font-size:14px">Products transferred</h2>
        <button type="button" class="btn secondary small" id="tr-add-line">+ Add row</button>
      </div>
      <div class="stock-in-head" style="grid-template-columns:minmax(220px,2.8fr) 86px 86px 36px"><span>Product</span><span style="text-align:right">CS</span><span style="text-align:right">PC</span><span></span></div>
      <div id="tr-lines">${lineHtml()}</div>
      <div class="actions" style="margin-top:14px;justify-content:flex-end">
        <button type="button" class="btn secondary" data-close-modal>Cancel</button>
        <button type="submit" class="btn" id="tr-submit">Save Transfer</button>
      </div>
    </form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    const linesWrap = body.querySelector("#tr-lines");
    const bindTrRow = (row) => { row.querySelector("[data-tr-remove]").onclick = () => { if (linesWrap.children.length > 1) row.remove(); }; };
    linesWrap.querySelectorAll(".stock-in-row").forEach(bindTrRow);
    body.querySelector("#tr-add-line").onclick = () => { linesWrap.insertAdjacentHTML("beforeend", lineHtml()); bindTrRow(linesWrap.lastElementChild); };
    body.querySelector("#transfer-out-form").onsubmit = async (event) => {
      event.preventDefault();
      const submit = body.querySelector("#tr-submit");
      submit.disabled = true;
      const rows = [...linesWrap.querySelectorAll(".stock-in-row")].map((row) => ({
        productId: row.querySelector('[data-tr-field="productId"]').value,
        cartons: Number(row.querySelector('[data-tr-field="cartons"]').value || 0),
        pieces: Number(row.querySelector('[data-tr-field="pieces"]').value || 0),
      })).filter((r) => r.productId && (r.cartons > 0 || r.pieces > 0));
      if (!rows.length) { toast("Select at least one product with quantity > 0", true); submit.disabled = false; return; }
      const fd = new FormData(event.currentTarget);
      try {
        const res = await api("/api/inventory/transfer-out", {
          method: "POST",
          body: { occurredAt: fd.get("occurredAt"), destination: fd.get("destination") || "Pensara", note: fd.get("note") || "", items: rows },
        });
        closeModal();
        toast(`Transferred -${res.totalTransferred.toLocaleString("en-PK")} pcs to ${res.destination}`);
        renderPage();
      } catch (e) { toast(e.message, true); submit.disabled = false; }
    };
  };

  const bulkBtn = document.getElementById("bulk-opening-btn");
  if (bulkBtn) bulkBtn.onclick = () => {
    const body = openModal("Bulk Edit Stock & Reorder Levels", `<form id="bulk-opening-form">
      <div class="field" style="margin-bottom:10px">${input("Note (optional)", "note", "text", "Warehouse stock count", 'maxlength="300"')}</div>
      <div class="bulk-stock-table">
        <table>
          <thead><tr><th>SKU</th><th>Product</th><th class="num" style="width:110px">Current PC</th><th class="num" style="width:120px">New Stock PC</th><th class="num" style="width:120px">Reorder Level</th></tr></thead>
          <tbody>
            ${items.map((p) => `<tr data-bulk-id="${esc(p.id)}">
              <td class="mono">${esc(p.sku)}</td>
              <td><strong>${esc(p.name)}</strong><div class="muted" style="font-size:11px">${esc(p.brand)} · ${p.piecesPerCarton} pcs/CS</div></td>
              <td class="num">${p.stockQty}</td>
              <td class="num"><input type="number" step="1" data-bulk-field="targetQty" value="${p.stockQty}"></td>
              <td class="num"><input type="number" min="0" step="1" data-bulk-field="reorderLevel" value="${p.reorderLevel || 0}"></td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
      <div class="actions" style="margin-top:14px;justify-content:flex-end">
        <button type="button" class="btn secondary" data-close-modal>Cancel</button>
        <button type="submit" class="btn" id="bulk-save-btn">Save All Changes</button>
      </div>
    </form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#bulk-opening-form").onsubmit = async (event) => {
      event.preventDefault();
      const saveBtn = body.querySelector("#bulk-save-btn");
      saveBtn.disabled = true;
      const rows = [...body.querySelectorAll("[data-bulk-id]")].map((tr) => ({
        productId: tr.dataset.bulkId,
        targetQty: Number(tr.querySelector('[data-bulk-field="targetQty"]').value || 0),
        reorderLevel: Number(tr.querySelector('[data-bulk-field="reorderLevel"]').value || 0),
      }));
      try {
        const res = await api("/api/inventory/opening-bulk", {
          method: "POST",
          body: { note: body.querySelector('[name="note"]').value || "Bulk stock edit", items: rows },
        });
        closeModal();
        toast(`Updated ${res.stockUpdated} stock balances and ${res.reorderUpdated} reorder levels`);
        renderPage();
      } catch (e) { toast(e.message, true); saveBtn.disabled = false; }
    };
  };

  renderTab();
}

const EXPENSE_CATS = [
  ["fuel", "Fuel"],
  ["loading", "Loading / Unloading"],
  ["dsr_allowance", "DSR Allowance"],
  ["vehicle", "Vehicle / Maintenance"],
  ["rent_utilities", "Rent & Utilities"],
  ["salary", "Salary / Wages"],
  ["other", "Other"],
];
const expenseCatLabel = (key) => EXPENSE_CATS.find(([k]) => k === key)?.[1] || key;

async function showExpenses(main) {
  const today = dateInput();
  const weekAgo = shiftDateStr(today, -6);
  const monthStart = `${today.slice(0, 8)}01`;
  const dsrsData = await api("/api/import-dsrs");
  const dsrs = dsrsData.dsrs || [];
  const dsrOpts = (selected = "", blank = "None / General") => `<option value="">${blank}</option>${dsrs.map((d) => `<option value="${esc(d.id)}" ${d.id === selected ? "selected" : ""}>${esc(d.name)}</option>`).join("")}`;
  const catOpts = (selected = "", blank = "All categories") => `${blank ? `<option value="">${blank}</option>` : ""}${EXPENSE_CATS.map(([k, l]) => `<option value="${k}" ${k === selected ? "selected" : ""}>${esc(l)}</option>`).join("")}`;
  const payOpts = (selected = "cash") => [["cash", "Cash"], ["bank_transfer", "Bank transfer"], ["mobile_wallet", "Mobile wallet"], ["cheque", "Cheque"], ["other", "Other"]].map(([k, l]) => `<option value="${k}" ${k === selected ? "selected" : ""}>${l}</option>`).join("");

  main.innerHTML = `${pageHead("Expenses", "Daily route, warehouse & operating costs", canCollect() ? `<button type="button" class="btn" id="new-expense-btn">+ Add expense</button>` : "")}
    <div class="panel" style="margin-bottom:16px">
      <div class="report-presets">
        <button type="button" class="preset-btn" data-exp-preset="today">Today</button>
        <button type="button" class="preset-btn" data-exp-preset="yesterday">Yesterday</button>
        <button type="button" class="preset-btn active" data-exp-preset="week">Last 7 days</button>
        <button type="button" class="preset-btn" data-exp-preset="month">This month</button>
      </div>
      <div class="report-filters" style="margin-top:10px">
        ${input("From", "exp-from", "date", weekAgo)}
        ${input("To", "exp-to", "date", today)}
        ${select("Category", "exp-category", catOpts())}
        ${select("DSR", "exp-dsr", dsrOpts("", "All DSRs"))}
        <button type="button" class="btn" id="load-expenses">Apply</button>
      </div>
    </div>
    <div id="expense-kpis" class="grid kpi-grid kpi-grid-3"></div>
    <div id="expense-output" style="margin-top:16px"></div>`;

  const loadExpenses = async () => {
    const query = new URLSearchParams({
      from: document.getElementById("exp-from").value,
      to: document.getElementById("exp-to").value,
    });
    const cat = document.getElementById("exp-category").value;
    const dsr = document.getElementById("exp-dsr").value;
    if (cat) query.set("category", cat);
    if (dsr) query.set("dsrId", dsr);
    const data = await api(`/api/expenses?${query}`);
    const s = data.summary;
    const topLabel = s.topCategory ? `${expenseCatLabel(s.topCategory.key)} (${money(s.topCategory.amount)})` : "—";
    document.getElementById("expense-kpis").innerHTML = `
      <div class="kpi"><div class="kpi-label">Total Expenses</div><div class="kpi-value mono">${money(s.totalAmount)}</div><div class="kpi-foot">${data.from} to ${data.to}</div></div>
      <div class="kpi"><div class="kpi-label">Entries</div><div class="kpi-value mono">${s.count}</div><div class="kpi-foot">Recorded expenses</div></div>
      <div class="kpi"><div class="kpi-label">Top Category</div><div class="kpi-value" style="font-size:16px">${esc(topLabel)}</div><div class="kpi-foot">Highest spend</div></div>`;
    const rows = data.expenses.map((e) => `<tr>
      <td class="mono">${esc(e.expenseDate)}</td>
      <td>${statusBadge("pending", expenseCatLabel(e.category))}</td>
      <td><strong>${esc(e.description)}</strong></td>
      <td>${esc(e.dsrName || "—")}</td>
      <td>${esc(e.paymentMethod.replaceAll("_", " "))}</td>
      <td class="num"><strong>${money(e.amount)}</strong></td>
      <td>${esc(e.createdBy)}</td>
      <td><div class="actions">
        ${canCollect() ? `<button class="btn secondary small" data-edit-exp="${esc(e.id)}">Edit</button>` : ""}
        ${isManager() ? `<button class="btn danger small" data-delete-exp="${esc(e.id)}">Delete</button>` : ""}
      </div></td>
    </tr>`);
    const foot = rows.length ? `<tfoot><tr><td colspan="5"><strong>Total (${rows.length} entries)</strong></td><td class="num"><strong>${money(s.totalAmount)}</strong></td><td colspan="2"></td></tr></tfoot>` : "";
    document.getElementById("expense-output").innerHTML = panel(`Expenses (${rows.length})`, `<div class="scroll-table"><table><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>DSR</th><th>Method</th><th class="num">Amount</th><th>By</th><th>Actions</th></tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td class="empty" colspan="8">No expenses recorded for this range.</td></tr>`}</tbody>${foot}</table></div>`);

    document.querySelectorAll("[data-edit-exp]").forEach((btn) => btn.onclick = () => {
      const exp = data.expenses.find((x) => x.id === btn.dataset.editExp);
      if (!exp) return;
      const body = openModal("Edit Expense", `<form id="exp-edit-form" class="form-grid">
        ${input("Date", "expenseDate", "date", exp.expenseDate, "required")}
        ${select("Category", "category", catOpts(exp.category, ""), true)}
        <div class="span-2">${input("Description", "description", "text", exp.description, 'required maxlength="240"')}</div>
        ${input("Amount (Rs)", "amount", "number", exp.amount, 'min="0.01" step="0.01" required')}
        ${select("Method", "paymentMethod", payOpts(exp.paymentMethod), true)}
        <div class="span-2">${select("DSR (optional)", "dsrId", dsrOpts(exp.dsrId || ""))}</div>
        <div class="span-2 actions" style="margin-top:8px;justify-content:flex-end"><button type="button" class="btn secondary" data-close-modal>Cancel</button><button type="submit" class="btn">Save</button></div>
      </form>`);
      body.querySelector("[data-close-modal]").onclick = closeModal;
      body.querySelector("#exp-edit-form").onsubmit = async (event) => {
        event.preventDefault();
        const payload = Object.fromEntries(new FormData(event.currentTarget));
        if (!payload.dsrId) payload.dsrId = null;
        try { await api(`/api/expenses/${exp.id}`, { method: "PATCH", body: payload }); closeModal(); toast("Expense updated"); loadExpenses(); } catch (e) { toast(e.message, true); }
      };
    });
    document.querySelectorAll("[data-delete-exp]").forEach((btn) => btn.onclick = async () => {
      if (!confirm("Delete this expense record?")) return;
      try { await api(`/api/expenses/${btn.dataset.deleteExp}`, { method: "DELETE" }); toast("Expense deleted"); loadExpenses(); } catch (e) { toast(e.message, true); }
    });
  };

  const newBtn = document.getElementById("new-expense-btn");
  if (newBtn) newBtn.onclick = () => {
    const body = openModal("Add Expense", `<form id="exp-create-form" class="form-grid">
      ${input("Date", "expenseDate", "date", today, "required")}
      ${select("Category", "category", catOpts("fuel", ""), true)}
      <div class="span-2">${input("Description", "description", "text", "", 'required maxlength="240" placeholder="Diesel for Van01, loading labor…"')}</div>
      ${input("Amount (Rs)", "amount", "number", "", 'min="0.01" step="0.01" required')}
      ${select("Method", "paymentMethod", payOpts("cash"), true)}
      <div class="span-2">${select("DSR (optional)", "dsrId", dsrOpts(""))}</div>
      <div class="span-2 actions" style="margin-top:8px;justify-content:flex-end"><button type="button" class="btn secondary" data-close-modal>Cancel</button><button type="submit" class="btn">Save Expense</button></div>
    </form>`);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#exp-create-form").onsubmit = async (event) => {
      event.preventDefault();
      const payload = Object.fromEntries(new FormData(event.currentTarget));
      if (!payload.dsrId) payload.dsrId = null;
      try { await api("/api/expenses", { method: "POST", body: payload }); closeModal(); toast("Expense added"); loadExpenses(); } catch (e) { toast(e.message, true); }
    };
  };

  main.querySelectorAll("[data-exp-preset]").forEach((btn) => btn.onclick = () => {
    main.querySelectorAll("[data-exp-preset]").forEach((b) => b.classList.toggle("active", b === btn));
    const p = btn.dataset.expPreset;
    const f = document.getElementById("exp-from");
    const t = document.getElementById("exp-to");
    if (p === "today") { f.value = today; t.value = today; }
    else if (p === "yesterday") { const y = shiftDateStr(today, -1); f.value = y; t.value = y; }
    else if (p === "week") { f.value = weekAgo; t.value = today; }
    else if (p === "month") { f.value = monthStart; t.value = today; }
    loadExpenses();
  });
  document.getElementById("load-expenses").onclick = loadExpenses;
  ["exp-from", "exp-to", "exp-category", "exp-dsr"].forEach((id) => { document.getElementById(id).onchange = loadExpenses; });
  await loadExpenses();
}
async function showBill(main) {
  const [{ shops }, { products }] = await Promise.all([api("/api/shops"), api("/api/products")]);
  state.lines = state.lines.length ? state.lines : [{ productId: "", cartons: 0, pieces: 1, quantity: 1, unitRate: "0", discountAmount: "0", schemeEnabled: false }];
  const shopOptions = `<option value="">Choose shop…</option>${shops.map((s) => `<option value="${esc(s.id)}" ${state.preloadShopId === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}`;
  const productOptions = (selected = "") => `<option value="">Choose product…</option>${products.map((p) => `<option value="${esc(p.id)}" ${selected === p.id ? "selected" : ""}>${esc(p.brand.name)} · ${esc(p.name)} [Stock: ${Number(p.stockQty || 0)} pc]</option>`).join("")}`;
  const getTaxRate = () => Math.max(0, Number(document.getElementById("taxPercent")?.value || 0));
  const getSchemeContext = () => {
    const schemeId = document.getElementById("bill-scheme")?.value || "";
    const enabled = Boolean(document.getElementById("use-schemes")?.checked && schemeId);
    const scheme = enabled ? state.shopSchemes?.find((s) => s.id === schemeId) : null;
    return { schemeId, enabled, scheme };
  };
  const computeLine = (line) => {
    const product = products.find((p) => p.id === line.productId);
    const pcsPerCs = Number(product?.piecesPerCarton || 1);
    const cartons = Math.max(0, Number(line.cartons || 0));
    const pieces = Math.max(0, Number(line.pieces || 0));
    const quantity = cartons * pcsPerCs + pieces;
    const rate = Math.max(0, Number(line.unitRate || 0));
    const gross = quantity * rate;
    const taxPercent = getTaxRate();
    const tax = Math.round(gross * taxPercent) / 100;
    const { enabled, scheme } = getSchemeContext();
    const rule = scheme?.products.find((entry) => entry.productId === line.productId) || null;
    const schemeDiscount = rule ? Math.round(gross * Number(rule.discountPercent || 0)) / 100 : 0;
    let schemeBenefit = "—";
    if (rule) schemeBenefit = `${rule.freePieces} free · ${money(schemeDiscount)}`;
    else if (enabled && line.productId) schemeBenefit = "N/A";
    const manualDiscount = Math.max(0, Number(line.discountAmount || 0));
    return { product, cartons, pieces, quantity, rate, gross, tax, schemeDiscount, schemeBenefit, manualDiscount };
  };
  const renderLineRow = (line, index) => {
    const c = computeLine(line);
    return `<tr data-line="${index}">
      <td class="row-no">${index + 1}</td>
      <td><select data-line-field="productId" aria-label="Product" style="min-width:210px">${productOptions(line.productId)}</select></td>
      <td class="num"><input class="num-input" type="number" min="0" step="1" data-line-field="cartons" aria-label="Cartons" value="${esc(line.cartons ?? 0)}" style="min-width:74px"></td>
      <td class="num"><input class="num-input" type="number" min="0" step="1" data-line-field="pieces" aria-label="Loose pieces" value="${esc(line.pieces ?? 0)}" style="min-width:74px"></td>
      <td class="num mono"><strong data-out="qty">${c.quantity}</strong></td>
      <td class="num"><input class="num-input" type="number" min="0" step="0.0001" data-line-field="unitRate" aria-label="Rate per piece" value="${esc(line.unitRate ?? "0")}" style="min-width:96px"></td>
      <td class="num mono" data-out="gross">${money(c.gross)}</td>
      <td class="num mono" data-out="tax">${money(c.tax)}</td>
      <td class="num"><input class="num-input" type="number" min="0" step="0.01" data-line-field="discountAmount" aria-label="Discount" value="${esc(line.discountAmount ?? "0")}" style="min-width:92px"></td>
      <td><span class="bill-scheme-pill" data-out="scheme">${esc(c.schemeBenefit)}</span></td>
      <td style="text-align:center"><button type="button" class="btn danger small remove-line" title="Remove line" data-index="${index}">×</button></td>
    </tr>`;
  };

  main.innerHTML = `${pageHead("Create bill", "", `<a class="btn secondary small" href="/history" data-goto="history">Bill history</a>`)}
    <form id="bill-form">
      <div class="bill-top-grid">
        <section class="panel">
          <div class="panel-head"><h2>Customer</h2></div>
          ${select("Shop", "shopId", shopOptions)}
          <label class="checkbox-row"><input type="checkbox" id="custom-shop"> Create new shop</label>
          <div id="custom-shop-fields" class="hidden form-grid" style="margin-top:8px">
            ${input("Shop name", "customName")}
            ${input("Contact name", "customOwner")}
            ${input("Phone", "customPhone", "tel")}
            ${input("Address", "customAddress")}
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Tax &amp; Schemes</h2></div>
          <div class="form-grid">
            ${input("Tax %", "taxPercent", "number", "0", 'min="0" max="100" step="0.001"')}
            ${input("Bill discount (Rs)", "discountAmount", "number", "0", 'min="0" step="0.01"')}
          </div>
          <label class="checkbox-row" style="margin-top:6px"><input type="checkbox" id="use-schemes"> Apply shop scheme</label>
          <div class="field" style="margin-top:8px">
            <label for="bill-scheme">Scheme</label>
            <select id="bill-scheme" disabled><option value="">Select shop first</option></select>
          </div>
        </section>
      </div>

      <section class="panel">
        <div class="panel-head">
          <h2>Line items</h2>
          <button class="btn secondary small" type="button" id="add-line">+ Add line</button>
        </div>
        <div class="scroll-table">
          <table class="bill-table">
            <thead>
              <tr>
                <th style="width:40px;text-align:center">#</th>
                <th>Product</th>
                <th class="num">Cartons</th>
                <th class="num">Pieces</th>
                <th class="num">Total Qty</th>
                <th class="num">Rate (Rs)</th>
                <th class="num">Gross</th>
                <th class="num">Tax</th>
                <th class="num">Discount (Rs)</th>
                <th>Scheme</th>
                <th style="width:42px"></th>
              </tr>
            </thead>
            <tbody id="bill-lines-body">${state.lines.map(renderLineRow).join("")}</tbody>
            <tfoot>
              <tr>
                <td colspan="2">Total</td>
                <td class="num" id="bill-foot-cartons">0</td>
                <td class="num" id="bill-foot-pieces">0</td>
                <td class="num" id="bill-foot-qty">0</td>
                <td></td>
                <td class="num" id="bill-foot-gross">Rs 0.00</td>
                <td class="num" id="bill-foot-tax">Rs 0.00</td>
                <td class="num" id="bill-foot-disc">Rs 0.00</td>
                <td colspan="2"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <div class="bill-footer-grid">
        <section class="panel">
          <div class="field" style="margin:0">
            <label for="bill-notes">Notes</label>
            <textarea id="bill-notes" name="notes" maxlength="500" placeholder="Optional delivery or billing notes…"></textarea>
          </div>
        </section>
        <section class="panel bill-summary-card">
          <div class="panel-head" style="margin:0"><h2>Bill summary</h2></div>
          <div class="totals">
            <div class="total-row"><span>Gross amount</span><strong class="mono" id="sum-gross">Rs 0.00</strong></div>
            <div class="total-row"><span id="sum-tax-label">Tax (0.000%)</span><strong class="mono" id="sum-tax">Rs 0.00</strong></div>
            <div class="total-row"><span>Discounts</span><strong class="mono" id="sum-disc">Rs 0.00</strong></div>
            <div class="total-row final"><span>Final bill</span><strong class="mono" id="sum-final">Rs 0.00</strong></div>
          </div>
          <button class="btn" type="submit" style="width:100%;padding:12px 16px;font-size:14px">Post invoice</button>
        </section>
      </div>
    </form>`;

  const form = document.getElementById("bill-form");
  const shopSelect = document.getElementById("shopId");
  const tbody = document.getElementById("bill-lines-body");

  const updateTotals = () => {
    let totalCartons = 0, totalPieces = 0, totalQty = 0, gross = 0, lineDisc = 0, schemeDisc = 0;
    for (const line of state.lines) {
      const c = computeLine(line);
      line.quantity = c.quantity;
      totalCartons += c.cartons;
      totalPieces += c.pieces;
      totalQty += c.quantity;
      gross += c.gross;
      lineDisc += c.manualDiscount;
      schemeDisc += c.schemeDiscount;
    }
    const taxPercent = getTaxRate();
    const tax = Math.round(gross * taxPercent) / 100;
    const billDisc = Math.max(0, Number(form.elements.discountAmount.value || 0));
    const totalDisc = lineDisc + schemeDisc + billDisc;
    const final = gross + tax - totalDisc;
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt("bill-foot-cartons", String(totalCartons));
    setTxt("bill-foot-pieces", String(totalPieces));
    setTxt("bill-foot-qty", String(totalQty));
    setTxt("bill-foot-gross", money(gross));
    setTxt("bill-foot-tax", money(tax));
    setTxt("bill-foot-disc", money(lineDisc));
    setTxt("sum-gross", money(gross));
    setTxt("sum-tax-label", `Tax (${taxPercent.toFixed(3)}%)`);
    setTxt("sum-tax", money(tax));
    setTxt("sum-disc", money(totalDisc));
    setTxt("sum-final", money(final));
  };

  const updateRowOutputs = (index) => {
    const row = tbody.querySelector(`tr[data-line="${index}"]`);
    if (!row || !state.lines[index]) return;
    const c = computeLine(state.lines[index]);
    state.lines[index].quantity = c.quantity;
    const qEl = row.querySelector('[data-out="qty"]');
    const gEl = row.querySelector('[data-out="gross"]');
    const tEl = row.querySelector('[data-out="tax"]');
    const sEl = row.querySelector('[data-out="scheme"]');
    if (qEl) qEl.textContent = String(c.quantity);
    if (gEl) gEl.textContent = money(c.gross);
    if (tEl) tEl.textContent = money(c.tax);
    if (sEl) sEl.textContent = c.schemeBenefit;
  };

  const updateAllRowOutputs = () => {
    state.lines.forEach((_, idx) => updateRowOutputs(idx));
    updateTotals();
  };

  const bindLines = () => {
    tbody.querySelectorAll("tr[data-line]").forEach((row) => {
      const index = Number(row.dataset.line);
      row.querySelectorAll("[data-line-field]").forEach((control) => {
        const handler = () => {
          const key = control.dataset.lineField;
          if (!state.lines[index]) return;
          state.lines[index][key] = control.value;
          if (key === "productId") {
            const product = products.find((p) => p.id === control.value);
            const rate = product?.rates[0]?.pieceRate || "0";
            state.lines[index].unitRate = rate;
            const rateInput = row.querySelector('[data-line-field="unitRate"]');
            if (rateInput) rateInput.value = rate;
          }
          updateRowOutputs(index);
          updateTotals();
        };
        control.addEventListener(control.tagName === "SELECT" ? "change" : "input", handler);
      });
      row.querySelector(".remove-line").addEventListener("click", () => {
        state.lines.splice(index, 1);
        if (!state.lines.length) state.lines.push({ productId: "", cartons: 0, pieces: 1, quantity: 1, unitRate: "0", discountAmount: "0" });
        redraw();
      });
    });
  };

  const redraw = () => {
    tbody.innerHTML = state.lines.map(renderLineRow).join("");
    bindLines();
    updateTotals();
  };

  async function refreshShopSchemes() {
    const selectEl = document.getElementById("bill-scheme");
    if (!shopSelect.value) {
      state.shopSchemes = [];
      selectEl.innerHTML = `<option value="">Select shop first</option>`;
      selectEl.disabled = true;
      updateAllRowOutputs();
      return;
    }
    try {
      const data = await api(`/api/schemes?shopId=${encodeURIComponent(shopSelect.value)}`);
      state.shopSchemes = data.schemes.filter((scheme) => scheme.enabledForShop);
      selectEl.innerHTML = `<option value="">No scheme</option>${state.shopSchemes.map((scheme) => `<option value="${esc(scheme.id)}">${esc(scheme.name)}</option>`).join("")}`;
      selectEl.disabled = !document.getElementById("use-schemes").checked;
      updateAllRowOutputs();
    } catch (error) {
      state.shopSchemes = [];
      selectEl.innerHTML = `<option value="">${esc(error.message)}</option>`;
      selectEl.disabled = true;
    }
  }

  bindLines();
  updateTotals();
  document.getElementById("add-line").onclick = () => {
    state.lines.push({ productId: "", cartons: 0, pieces: 1, quantity: 1, unitRate: "0", discountAmount: "0" });
    redraw();
  };
  document.getElementById("custom-shop").onchange = (event) => document.getElementById("custom-shop-fields").classList.toggle("hidden", !event.target.checked);
  shopSelect.onchange = refreshShopSchemes;
  document.getElementById("bill-scheme").onchange = updateAllRowOutputs;
  document.getElementById("use-schemes").onchange = (event) => {
    document.getElementById("bill-scheme").disabled = !event.target.checked || !shopSelect.value;
    updateAllRowOutputs();
  };
  form.elements.taxPercent.oninput = updateAllRowOutputs;
  form.elements.discountAmount.oninput = updateTotals;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const submitBtn = form.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const custom = document.getElementById("custom-shop").checked;
      const { enabled: schemesOn, schemeId: selectedScheme, scheme } = getSchemeContext();
      const body = {
        shopId: custom ? undefined : shopSelect.value,
        customShop: custom ? { name: form.elements.customName.value, ownerName: form.elements.customOwner.value, phone: form.elements.customPhone.value, address: form.elements.customAddress.value } : undefined,
        taxPercent: form.elements.taxPercent.value || "0",
        discountAmount: form.elements.discountAmount.value || "0",
        notes: form.elements.notes.value,
        orderId: state.pendingOrderId || undefined,
        idempotencyKey: crypto.randomUUID(),
        lines: state.lines.map((line) => {
          const c = computeLine(line);
          const applies = schemesOn && Boolean(scheme?.products.some((entry) => entry.productId === line.productId));
          return {
            productId: line.productId,
            cartons: c.cartons,
            pieces: c.pieces,
            quantity: c.quantity,
            unitRate: String(line.unitRate || "0"),
            discountAmount: String(line.discountAmount || "0"),
            schemeEnabled: applies,
            schemeId: applies ? selectedScheme : undefined,
          };
        }),
      };
      const result = await api("/api/invoices", { method: "POST", body });
      state.lines = [];
      state.pendingOrderId = null;
      state.preloadShopId = null;
      main.innerHTML = `${pageHead("Invoice posted")}<div class="panel"><div class="profile-header"><div class="avatar">✓</div><div><h2>${esc(result.invoice.invoiceNo)}</h2><p class="subtle">${esc(result.invoice.shop.name)} · ${money(result.invoice.netAmount)}</p></div></div><div class="actions" style="margin-top:20px"><a class="btn" href="/api/invoices/${encodeURIComponent(result.invoice.id)}/pdf" target="_blank" rel="noopener">Print / PDF</a><button class="btn secondary" data-next="bill">Create another bill</button><button class="btn secondary" data-goto="returns">Go to Returns</button></div></div>`;
      main.querySelector("[data-next]").onclick = () => navigate("bill");
    } catch (e) {
      toast(e.message, true);
      submitBtn.disabled = false;
    }
  };
}
async function showScan(main) {
  const [{ imports }, { dsrs }, { products }] = await Promise.all([api("/api/imports"), api("/api/import-dsrs"), api("/api/products")]);
  state.imports = imports; state.importDsrs = dsrs; state.rateProducts = products;
  state.scanKind ||= state.user.role === "order_booker" ? "bill" : "picklist";
  if (state.user.role === "dsr") state.scanDsrId = state.user.id;
  const dsrOptions = (selected = "") => `<option value="">Select DSR…</option>${state.importDsrs.map(d => `<option value="${esc(d.id)}" ${d.id === selected ? "selected" : ""}>${esc(d.name)}</option>`).join("")}`;
  const rows = imports.map(item => `<tr><td><button class="btn secondary small" data-import="${esc(item.id)}">${esc(item.parsedData?.picklistNo || item.originalName)}</button></td><td>${esc(item.parsedData?.dsrName || "—")}</td><td>${dateText(item.createdAt)}</td><td>${statusBadge(item.status)}</td><td class="num">${item.parsedData?.extractedLineCount ?? "—"}</td><td><div class="actions"><button class="btn secondary small" data-import="${esc(item.id)}">Open</button><a class="btn secondary small" href="/api/imports/${encodeURIComponent(item.id)}/pdf" target="_blank" rel="noopener">Print</a><button class="btn danger small" data-delete-import="${esc(item.id)}" data-import-name="${esc(item.parsedData?.picklistNo || item.originalName)}">Delete</button></div></td></tr>`);
  main.innerHTML = `${pageHead("Scan & bill", "", isManager() ? `<button type="button" class="btn secondary" id="new-import-dsr">+ Add DSR</button>` : "")}
    <div class="scan-bar">
      ${select("Type", "scan-kind", '<option value="picklist">Pick list</option><option value="bill">Bill</option>')}
      <div id="scan-dsr-wrap">${select("DSR", "scan-dsr", dsrOptions(state.scanDsrId), true)}</div>
    </div>
    <div id="scan-step2" class="scan-upload-grid">
      <section class="panel">
        <div class="panel-head"><h2>Upload file</h2><span class="pill">PDF / JPG / PNG · 20 MB</span></div>
        <form id="document-form">
          <div class="compact-drop">
            <input type="file" id="document" name="document" accept="application/pdf,image/jpeg,image/png" required>
            <p>Multi-page PDFs are extracted together.</p>
          </div>
          <button class="btn" style="margin-top:12px">Extract file</button>
        </form>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Paste text</h2></div>
        <form id="paste-form">
          <div class="field"><textarea id="paste-text" name="text" required placeholder="Paste copied PDF text here…"></textarea></div>
          <button class="btn secondary" style="margin-top:12px">Extract text</button>
        </form>
      </section>
    </div>
    <div id="import-editor" style="margin-top:16px"></div>
    <div id="imports-table-wrap" style="margin-top:16px">${panel("Recent imports", `<div class="table-toolbar"><input type="search" id="import-search" class="search-input" placeholder="Search document, DSR, status…"></div>${table(["Document", "DSR", "Date", "Status", "Rows", "Actions"], rows, "No imports yet.")}`)}</div>`;
  bindSearch("import-search", document.getElementById("imports-table-wrap"));
  const mode = document.getElementById("scan-kind");
  const dsr = document.getElementById("scan-dsr");
  mode.value = state.scanKind;
  const sync = () => {
    state.scanKind = mode.value; state.scanDsrId = dsr.value;
    document.getElementById("scan-dsr-wrap").hidden = mode.value !== "picklist";
    const disabled = mode.value === "picklist" && !dsr.value;
    document.querySelectorAll("#scan-step2 button").forEach(b => b.disabled = disabled);
  };
  mode.onchange = sync; dsr.onchange = sync; sync();
  const newDsr = document.getElementById("new-import-dsr");
  if (newDsr) newDsr.onclick = () => {
    const body = openModal("Add DSR", `<form id="quick-dsr" class="form-grid">${input("Full name", "quick-dsr-name", "text", "", 'required minlength="2" maxlength="120"')}${input("Phone", "quick-dsr-phone", "tel", "", 'maxlength="40"')}<div class="span-2 actions" style="margin-top:8px"><button class="btn">Add & select</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#quick-dsr").onsubmit = async event => {
      event.preventDefault(); const submit = event.currentTarget.querySelector("button"); submit.disabled = true;
      try {
        const result = await api("/api/import-dsrs", { method: "POST", body: { name: document.getElementById("quick-dsr-name").value, phone: document.getElementById("quick-dsr-phone").value } });
        if (!state.importDsrs.some(x => x.id === result.dsr.id)) state.importDsrs.push(result.dsr);
        dsr.innerHTML = dsrOptions(result.dsr.id); mode.value = "picklist"; sync(); closeModal(); toast("DSR added");
      } catch (e) { toast(e.message, true); submit.disabled = false; }
    };
  };
  async function submitImport(event, pasted) {
    event.preventDefault();
    if (mode.value === "picklist" && !dsr.value) return toast("Choose a DSR first", true);
    const button = event.currentTarget.querySelector("button"); button.disabled = true; const label = button.textContent; button.textContent = "Extracting…";
    try {
      const body = pasted ? { text: document.getElementById("paste-text").value, kind: mode.value, dsrId: dsr.value || undefined } : new FormData(event.currentTarget);
      if (!pasted) { body.set("kind", mode.value); if (dsr.value) body.set("dsrId", dsr.value); }
      const result = await api(pasted ? "/api/imports/paste" : "/api/imports", { method: "POST", body });
      toast(result.duplicate ? "Previously imported document opened" : "Extraction complete. Review below.");
      const preview = result.duplicate && mode.value === "picklist" && result.import.parsedData?.kind !== "picklist" ? (await api("/api/imports/" + encodeURIComponent(result.import.id) + "/reparse", { method: "POST", body: { kind: "picklist", dsrId: dsr.value } })).import : result.import;
      await showScan(main); await showImport(preview.id, preview);
    } catch (e) { toast(e.message, true); button.disabled = false; button.textContent = label; }
  }
  document.getElementById("document-form").onsubmit = event => submitImport(event, false);
  document.getElementById("paste-form").onsubmit = event => submitImport(event, true);
  main.querySelectorAll("[data-import]").forEach(button => button.onclick = () => showImport(button.dataset.import));
  main.querySelectorAll("[data-delete-import]").forEach(button => button.onclick = async () => {
    if (!confirm(`Delete imported document "${button.dataset.importName}"?\n\nThis removes the saved import record (posted invoices remain unless deleted separately in Bill History).`)) return;
    try { const res = await api(`/api/imports/${encodeURIComponent(button.dataset.deleteImport)}`, { method: "DELETE" }); toast(res.message || "Import deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  });
}
const pickFields = [
  ["productCode", "Product Code", "text", "105px"],
  ["productName", "Product Description", "text", "220px"],
  ["cartons", "Cartons (CS)", "number", "80px"],
  ["pieces", "Pieces (PC)", "number", "80px"],
  ["netRate", "Net PC (Rs)", "decimal", "105px"],
  ["netAmount", "Net Amount (Rs)", "decimal", "125px"],
  ["weight", "Weight (kg)", "decimal", "92px"],
];
function matchRateProduct(code, name, products = state.rateProducts || []) {
  const cleanCode = String(code || "").trim().toUpperCase();
  if (cleanCode) {
    const bySku = products.find((p) => String(p.sku || "").trim().toUpperCase() === cleanCode);
    if (bySku) return bySku;
  }
  const cleanName = String(name || "").trim().toLowerCase();
  if (cleanName) {
    return products.find((p) => String(p.name || "").trim().toLowerCase() === cleanName) || null;
  }
  return null;
}
const invoiceFields = [
  ["invoiceNo", "Invoice", "text", "130px"],
  ["customerCode", "Customer Code", "text", "125px"],
  ["customerName", "Customer Name", "text", "220px"],
  ["salesRoute", "Sales Route", "text", "120px"],
  ["netAmount", "Net Payable (Rs)", "decimal", "135px"],
];
const billFields = [
  ["productName", "Product", "text", "220px"],
  ["quantity", "Quantity", "number", "90px"],
  ["rate", "Rate (Rs)", "decimal", "110px"],
  ["grossAmount", "Gross (Rs)", "decimal", "120px"],
];
function editableImportRow(fields, item = {}, index = 0) {
  const numClass = (type) => (type === "number" || type === "decimal" ? "num-input" : "");
  return `<tr><td class="row-no">${index + 1}</td>${fields.map(([key, label, type, width]) => `<td class="${type === "number" || type === "decimal" ? "num" : ""}"><input class="${numClass(type)}" aria-label="${esc(label)}" data-field="${key}" value="${esc(item[key] ?? (type === "number" ? 0 : ""))}" type="${type === "number" || type === "decimal" ? "number" : "text"}" ${type === "number" || type === "decimal" ? 'min="0" step="' + (type === "number" ? "1" : "0.001") + '"' : 'maxlength="240"'} style="min-width:${width || "105px"}"></td>`).join("")}<td style="width:42px;text-align:center"><button class="btn danger small" type="button" data-remove-row title="Remove row">×</button></td></tr>`;
}
function importTable(id, fields, rows, footerHtml = "") {
  return `<div class="scroll-table"><table class="picklist-table"><thead><tr><th style="width:42px;text-align:center">No</th>${fields.map(([, label, type]) => `<th class="${type === "number" || type === "decimal" ? "num" : ""}">${esc(label)}</th>`).join("")}<th style="width:42px"></th></tr></thead><tbody id="${id}">${rows.map((r, i) => editableImportRow(fields, r, i)).join("")}</tbody>${footerHtml ? `<tfoot id="${id}-foot">${footerHtml}</tfoot>` : ""}</table></div>`;
}
function importRows(id, fields) {
  return [...document.querySelectorAll("#" + id + " tr")].map((r, i) => Object.fromEntries([["row", i + 1], ...fields.map(([k, , type]) => {
    const raw = r.querySelector('[data-field="' + k + '"]').value.trim();
    return [k, type === "number" ? Number(raw || 0) : raw];
  })]));
}
function renumberRows(id) {
  [...document.querySelectorAll("#" + id + " tr")].forEach((tr, idx) => {
    const cell = tr.querySelector(".row-no");
    if (cell) cell.textContent = String(idx + 1);
  });
}
async function showImport(id, supplied) {
  const item = supplied || state.imports.find((x) => x.id === id);
  if (!item) return;
  const editor = document.getElementById("import-editor");
  if (!editor) return;
  const parsed = item.parsedData || {};
  const isPick = parsed.kind === "picklist";
  const isFinalized = item.status === "finalized" && Boolean(parsed.finalizedSummary);
  const chosenDsr = parsed.dsrId || state.scanDsrId || "";
  const options = `<option value="">Select DSR…</option>${(state.importDsrs || []).map((d) => `<option value="${esc(d.id)}" ${d.id === chosenDsr ? "selected" : ""}>${esc(d.name)}</option>`).join("")}`;
  const fileUrl = "/api/imports/" + encodeURIComponent(id) + "/file";
  const preview = item.mimeType === "application/pdf"
    ? `<iframe class="document-preview" src="${fileUrl}" title="Original document"></iframe>`
    : item.mimeType.startsWith("image/")
      ? `<img class="document-preview" src="${fileUrl}" alt="Original document">`
      : "";
  const shops = isPick ? [] : (await api("/api/shops")).shops;
  if (isPick && !(state.rateProducts && state.rateProducts.length)) {
    state.rateProducts = (await api("/api/products")).products;
  }
  const rateProducts = state.rateProducts || [];
  const hydratedItems = isPick
    ? (parsed.items || []).map((row) => {
        const matched = matchRateProduct(row.productCode, row.productName, rateProducts);
        const pcsPerCs = Number(matched?.piecesPerCarton || 1);
        const hasSavedRate = row.netRate !== undefined && row.netRate !== null && String(row.netRate).trim() !== "";
        const netRateNum = hasSavedRate ? Number(row.netRate) : Number(matched?.rates?.[0]?.pieceRate || 0);
        const qty = Number(row.cartons || 0) * pcsPerCs + Number(row.pieces || 0);
        const hasSavedNet = row.netAmount !== undefined && row.netAmount !== null && String(row.netAmount).trim() !== "";
        const netAmountNum = hasSavedRate && hasSavedNet ? Number(row.netAmount) : qty * netRateNum;
        return { ...row, netRate: netRateNum.toFixed(2), netAmount: netAmountNum.toFixed(2) };
      })
    : (parsed.items || []);
  const shopControl = isPick
    ? ""
    : select("Associate shop", "import-shop", '<option value="">No shop selected</option>' + shops.map((s) => `<option value="${esc(s.id)}" ${item.shopId === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join(""));

  const finalizedBanner = isFinalized
    ? `<div class="finalized-banner"><div><strong>Finalized & Recorded to DSR ${esc(parsed.finalizedSummary.dsrName)}</strong><div class="subtle">${parsed.finalizedSummary.shopsCreated} shops created · ${parsed.finalizedSummary.shopsUpdated} shops updated · ${parsed.finalizedSummary.invoicesPosted} invoices posted (${money(parsed.finalizedSummary.totalNetAmount)})${parsed.finalizedSummary.invoicesSkipped ? ` · ${parsed.finalizedSummary.invoicesSkipped} already existed` : ""}</div></div><div class="actions"><button type="button" class="btn secondary small" data-goto="shops">View Shops</button><button type="button" class="btn secondary small" data-goto="history">Bill History</button><button type="button" class="btn secondary small" id="view-dsr-profile">DSR Profile</button></div></div>`
    : "";

  const reextractBanner = !isPick
    ? `<div class="reextract-banner"><div><strong>Convert to Full-Page Pick List</strong><p class="subtle" style="margin:4px 0 0">Select the DSR and re-extract this document into the full Pick List table layout so you can edit rows, auto-update totals, and finalize to that DSR.</p></div><div class="actions"><div style="min-width:210px">${select("DSR for pick list", "reparse-dsr", options)}</div><button type="button" class="btn" id="reparse-picklist-top">Extract as Pick List</button></div></div>`
    : "";

  const pickListSheetHtml = `
    <div class="picklist-sheet">
      <div class="picklist-topbar">
        <div class="picklist-topbar-left">
          <span class="eyebrow">Pick List Review Sheet</span>
          ${statusBadge(item.status)}
          <span class="pill" id="top-dsr-pill">DSR: ${esc(parsed.dsrName || "Not selected")}</span>
        </div>
        <div class="picklist-topbar-actions">
          <a class="btn secondary small" href="/api/imports/${encodeURIComponent(id)}/pdf" target="_blank" rel="noopener">Print PDF</a>
          ${preview ? `<button type="button" class="btn secondary small" id="toggle-pdf-preview">View Original PDF</button>` : ""}
          <button type="submit" form="review-import" class="btn secondary small" id="save-draft-btn">Save Draft</button>
          <button type="button" class="btn finalize-btn small" id="finalize-picklist-btn" ${isFinalized ? "disabled" : ""}>${isFinalized ? "✓ Finalized" : "✓ Finalize & Record to DSR"}</button>
        </div>
      </div>
      <div class="picklist-paper">
        ${finalizedBanner}
        ${(parsed.warnings || []).map((w) => `<div class="notice warn">${esc(w)}</div>`).join("")}
        <div id="inline-pdf-wrap" class="hidden">${preview}<p class="subtle"><a href="${fileUrl}" target="_blank" rel="noopener">Open original document in new tab ↗</a></p></div>
        <form id="review-import">
          <div class="picklist-doc-title">
            <div><span class="eyebrow">Delivery Document</span></div>
            <h2>Pick List</h2>
            <div class="picklist-print-meta">
              <div><strong>Printed On:</strong> ${esc(parsed.printedOn || dateText(item.createdAt))}</div>
              <div><strong>File:</strong> ${esc(item.originalName)}</div>
            </div>
          </div>

          <div class="picklist-header-grid">
            <div class="picklist-meta-rows">
              <div class="picklist-meta-item"><label for="pick-number">Picklist No</label><input id="pick-number" value="${esc(parsed.picklistNo || "")}" placeholder="e.g. PL0000002736"></div>
              <div class="picklist-meta-item"><label for="pick-date">Delivery Date</label><input id="pick-date" value="${esc(parsed.deliveryDate || "")}" placeholder="DD/MM/YYYY"></div>
              <div class="picklist-meta-item"><label for="pick-warehouse">Warehouse</label><input id="pick-warehouse" value="${esc(parsed.warehouse || "")}" placeholder="Main Warehouse"></div>
              <div class="picklist-meta-item"><label for="pick-van">Van</label><input id="pick-van" value="${esc(parsed.van || "")}" placeholder="Van01"></div>
              <div class="picklist-meta-item"><label for="pick-delivery-person">Delivery Person</label><input id="pick-delivery-person" value="${esc(parsed.deliveryPerson || "")}" placeholder="Code / Name"></div>
              <div class="picklist-meta-item"><label for="pick-route">Route</label><input id="pick-route" value="${esc(parsed.route || "")}" placeholder="Route name"></div>
              <div class="picklist-meta-item"><label for="pick-doc-status">Document Status</label><input id="pick-doc-status" value="${esc(parsed.pickStatus || "Confirmed")}"></div>
              <div class="picklist-meta-item"><label for="review-dsr">Assigned DSR *</label><select id="review-dsr" required>${options}</select></div>
            </div>
            <div class="picklist-company-box">
              <div class="picklist-meta-item"><label for="pick-company">Distributor / Company</label><input id="pick-company" value="${esc(parsed.companyName || "")}" placeholder="Company name"></div>
              <div class="picklist-live-stats" id="picklist-live-stats">
                <div class="picklist-stat"><div class="picklist-stat-label">Product Net</div><div class="picklist-stat-value" id="stat-product-net">Rs 0.00</div></div>
                <div class="picklist-stat"><div class="picklist-stat-label">Customer Net</div><div class="picklist-stat-value" id="stat-net">Rs 0.00</div></div>
                <div class="picklist-stat"><div class="picklist-stat-label">Qty & Weight</div><div class="picklist-stat-value" id="stat-qty">0 CS · 0 PC</div></div>
              </div>
              <div id="review-summary" class="pill-row"></div>
            </div>
          </div>

          <div class="picklist-section-head">
            <div>
              <h3>Product Summary</h3>
              <span class="subtle">Rates are matched from your Rate Book (Net PC) by SKU — edit cartons, pieces, or Net PC to recalculate totals.</span>
            </div>
            <div class="actions">
              <button type="button" class="btn secondary small" id="refresh-rate-book-btn">Refresh Rate Book</button>
              <button type="button" class="btn secondary small" data-add-row="product-review-rows">+ Add Product Row</button>
            </div>
          </div>
          ${importTable("product-review-rows", pickFields, hydratedItems, `<tr><td colspan="3"><strong>Total</strong></td><td class="num" id="foot-cartons">0 CS</td><td class="num" id="foot-pieces">0 PC</td><td class="num">—</td><td class="num"><strong id="foot-product-net">Rs 0.00</strong></td><td class="num" id="foot-weight">0.00 kg</td><td></td></tr>`)}

          <div class="picklist-section-head" style="margin-top:28px">
            <div>
              <h3>Customer Invoices / Shops</h3>
              <span class="subtle">When you click Finalize, each shop & invoice below is recorded under the selected DSR.</span>
            </div>
            <button type="button" class="btn secondary small" data-add-row="invoice-review-rows">+ Add Shop / Invoice Row</button>
          </div>
          ${importTable("invoice-review-rows", invoiceFields, parsed.invoices || [], `<tr><td colspan="5"><strong id="foot-inv-label">Total (0 invoices)</strong></td><td class="num" id="foot-net">Rs 0.00</td><td></td></tr>`)}

          <div class="picklist-printed-compare">
            <div class="panel-head" style="margin-bottom:8px">
              <div><strong>Printed PDF Totals (Reference Check)</strong><p>Automatically compared against your edited table totals above.</p></div>
              <button type="button" class="btn secondary small" id="sync-printed-totals">Sync Printed Totals to Table</button>
            </div>
            <div class="form-grid" style="grid-template-columns:repeat(4,minmax(0,1fr));gap:10px">
              ${input("Printed Cartons", "printed-cartons", "number", parsed.statedCartons ?? "", 'min="0" step="1"')}
              ${input("Printed Pieces", "printed-pieces", "number", parsed.statedPieces ?? "", 'min="0" step="1"')}
              ${input("Printed Weight (kg)", "printed-weight", "number", parsed.statedWeight ?? "", 'min="0" step="0.01"')}
              ${input("Printed Net (Rs)", "printed-net", "number", parsed.statedTotal ?? "", 'min="0" step="0.001"')}
            </div>
          </div>

          <div class="picklist-footer-bar">
            <div class="actions">
              <div style="min-width:170px">${select("Review status", "import-status", ["review", "ready", "finalized", "used", "rejected"].map((s) => `<option value="${s}" ${item.status === s ? "selected" : ""}>${s === "review" ? "Needs review" : s === "ready" ? "Ready" : s === "finalized" ? "Finalized" : s === "used" ? "Used" : "Rejected"}</option>`).join(""))}</div>
            </div>
            <div class="actions">
              <button type="submit" class="btn secondary">Save Draft / Corrections</button>
              <button type="button" class="btn finalize-btn" id="finalize-picklist-btn-bottom" ${isFinalized ? "disabled" : ""}>${isFinalized ? "✓ Already Finalized to DSR" : "✓ Finalize & Record Shops + Invoices to DSR"}</button>
            </div>
          </div>
        </form>

        <details class="picklist-raw-details">
          <summary>Original document & raw extracted text (Re-extract)</summary>
          ${preview}
          <p><a href="${fileUrl}" target="_blank" rel="noopener">Open original document in new tab ↗</a></p>
          <div class="field">
            <label for="import-text">Extracted text</label>
            <textarea id="import-text" class="picklist-raw-text">${esc(item.extractedText)}</textarea>
          </div>
          <div class="actions">
            <button type="button" class="btn secondary small" id="reparse-picklist">Re-extract Pick List from Text</button>
            <span class="subtle">Re-extraction updates the preview above. Click Save Draft or Finalize to persist.</span>
          </div>
        </details>
      </div>
    </div>`;

  const billSheetHtml = panel("3. Review and edit extracted document", `
    ${reextractBanner}
    <form id="review-import">
      ${(parsed.warnings || []).map((w) => `<div class="notice warn">${esc(w)}</div>`).join("")}
      <div id="review-summary" class="pill-row" style="margin:10px 0 14px"></div>
      <div class="picklist-section-head"><h3>Bill items</h3><button type="button" class="btn secondary small" data-add-row="product-review-rows">+ Add row</button></div>
      ${importTable("product-review-rows", billFields, parsed.items || [], `<tr><td colspan="4"><strong>Total</strong></td><td class="num" id="foot-gross">Rs 0.00</td><td></td></tr>`)}
      <div class="form-grid" style="margin-top:14px">
        ${input("Printed bill total (Rs)", "printed-net", "number", parsed.statedTotal ?? "", 'min="0" step="0.001"')}
        ${shopControl}
      </div>
      <div class="picklist-footer-bar">
        <div style="min-width:170px">${select("Review status", "import-status", ["review", "ready", "used", "rejected"].map((s) => `<option value="${s}" ${item.status === s ? "selected" : ""}>${s === "review" ? "Needs review" : s === "ready" ? "Ready" : s === "used" ? "Used" : "Rejected"}</option>`).join(""))}</div>
        <button class="btn">Save corrections</button>
      </div>
    </form>
    <details class="picklist-raw-details" style="margin-top:18px">
      <summary>Original document & extracted text</summary>
      ${preview}
      <p><a href="${fileUrl}" target="_blank" rel="noopener">Open original document in new tab ↗</a></p>
      <div class="field"><label for="import-text">Extracted text</label><textarea id="import-text" class="picklist-raw-text">${esc(item.extractedText)}</textarea></div>
      <button type="button" class="btn secondary small" id="reparse-picklist">Re-extract as Pick List</button>
    </details>`);

  editor.innerHTML = isPick ? pickListSheetHtml : billSheetHtml;

  const fields = isPick ? pickFields : billFields;
  const sum = (rows, key) => rows.reduce((s, r) => s + Math.round(Number(r[key] || 0) * 1000), 0) / 1000;

  function buildPayload() {
    const value = (elId) => document.getElementById(elId)?.value ?? "";
    const items = importRows("product-review-rows", fields);
    const data = { ...parsed, items, extractedLineCount: items.length, statedTotal: value("printed-net") || null };
    if (isPick) {
      data.dsrId = value("review-dsr");
      data.picklistNo = value("pick-number");
      data.deliveryDate = value("pick-date");
      data.warehouse = value("pick-warehouse");
      data.van = value("pick-van");
      data.deliveryPerson = value("pick-delivery-person");
      data.route = value("pick-route");
      data.pickStatus = value("pick-doc-status");
      data.companyName = value("pick-company");
      data.invoices = importRows("invoice-review-rows", invoiceFields);
      data.extractedLineCount = items.length + data.invoices.length;
      data.statedWeight = value("printed-weight") || null;
      data.statedCartons = value("printed-cartons") === "" ? null : Number(value("printed-cartons"));
      data.statedPieces = value("printed-pieces") === "" ? null : Number(value("printed-pieces"));
      data.warnings = [];
    }
    return { data, items };
  }

  function updateProductRowNet(tr, rematched = false) {
    if (!isPick || !tr) return;
    const codeEl = tr.querySelector('[data-field="productCode"]');
    const nameEl = tr.querySelector('[data-field="productName"]');
    const csEl = tr.querySelector('[data-field="cartons"]');
    const pcEl = tr.querySelector('[data-field="pieces"]');
    const rateEl = tr.querySelector('[data-field="netRate"]');
    const netEl = tr.querySelector('[data-field="netAmount"]');
    if (!rateEl || !netEl) return;
    const matched = matchRateProduct(codeEl?.value, nameEl?.value, state.rateProducts || []);
    const pcsPerCs = Number(matched?.piecesPerCarton || 1);
    if (rematched && matched?.rates?.[0]) {
      rateEl.value = Number(matched.rates[0].pieceRate || 0).toFixed(2);
    }
    const qty = Number(csEl?.value || 0) * pcsPerCs + Number(pcEl?.value || 0);
    const rate = Number(rateEl.value || 0);
    netEl.value = (qty * rate).toFixed(2);
  }

  function updateSummary() {
    const products = importRows("product-review-rows", fields);
    const invoices = isPick ? importRows("invoice-review-rows", invoiceFields) : [];
    const productNet = isPick ? sum(products, "netAmount") : 0;
    const gross = isPick ? 0 : sum(products, "grossAmount");
    const net = sum(invoices, "netAmount");
    const cartons = sum(products, "cartons");
    const pieces = sum(products, "pieces");
    const weight = sum(products, "weight");

    const setEl = (elId, txt) => { const node = document.getElementById(elId); if (node) node.textContent = txt; };
    setEl("foot-cartons", `${cartons} CS`);
    setEl("foot-pieces", `${pieces} PC`);
    setEl("foot-product-net", money(productNet));
    setEl("foot-gross", money(gross));
    setEl("foot-weight", `${weight.toFixed(2)} kg`);
    setEl("foot-inv-label", `Total (${invoices.length} ${invoices.length === 1 ? "invoice" : "invoices"})`);
    setEl("foot-net", money(net));
    setEl("stat-product-net", money(productNet));
    setEl("stat-net", money(net));
    setEl("stat-qty", `${cartons} CS · ${pieces} PC · ${weight.toFixed(2)} kg`);

    const dsrSel = document.getElementById("review-dsr");
    if (dsrSel) {
      const label = dsrSel.options[dsrSel.selectedIndex]?.text || "Not selected";
      setEl("top-dsr-pill", `DSR: ${dsrSel.value ? label : "Not selected"}`);
    }

    const check = (elId, actual) => {
      const raw = document.getElementById(elId)?.value;
      return raw !== undefined && raw !== "" && Math.abs(Number(raw) - actual) > 0.005;
    };
    const mismatch = isPick
      ? check("printed-net", net) || check("printed-cartons", cartons) || check("printed-pieces", pieces)
      : check("printed-net", gross);

    const summaryEl = document.getElementById("review-summary");
    if (summaryEl) {
      summaryEl.innerHTML = `<span class="pill">${products.length} products</span>${isPick ? `<span class="pill">${invoices.length} shops / invoices</span>` : `<span class="pill">Gross ${money(gross)}</span>`}${mismatch ? '<span class="status pending">Edited totals differ from printed PDF values</span>' : '<span class="status cleared">Totals match printed values</span>'}`;
    }
    return { mismatch, products, invoices, productNet, gross, net, cartons, pieces, weight };
  }

  editor.querySelectorAll("[data-add-row]").forEach((btn) => {
    btn.onclick = () => {
      const targetId = btn.dataset.addRow;
      const body = document.getElementById(targetId);
      const rowFields = targetId === "invoice-review-rows" ? invoiceFields : fields;
      const defaults = targetId === "invoice-review-rows"
        ? { salesRoute: document.getElementById("pick-route")?.value || "" }
        : (isPick ? { netRate: "0.00", netAmount: "0.00" } : {});
      body.insertAdjacentHTML("beforeend", editableImportRow(rowFields, defaults, body.children.length));
      renumberRows(targetId);
      updateSummary();
    };
  });

  const refreshRatesBtn = document.getElementById("refresh-rate-book-btn");
  if (refreshRatesBtn) {
    refreshRatesBtn.onclick = async () => {
      refreshRatesBtn.disabled = true;
      try {
        state.rateProducts = (await api("/api/products")).products;
        let matchedCount = 0;
        document.querySelectorAll("#product-review-rows tr").forEach((tr) => {
          const code = tr.querySelector('[data-field="productCode"]')?.value;
          const name = tr.querySelector('[data-field="productName"]')?.value;
          if (matchRateProduct(code, name, state.rateProducts)) matchedCount += 1;
          updateProductRowNet(tr, true);
        });
        updateSummary();
        toast(`Rate Book refreshed (${matchedCount} SKUs matched)`);
      } catch (e) {
        toast(e.message, true);
      } finally {
        refreshRatesBtn.disabled = false;
      }
    };
  }

  editor.onclick = (event) => {
    if (event.target.matches("[data-remove-row]")) {
      const tbody = event.target.closest("tbody");
      event.target.closest("tr").remove();
      if (tbody?.id) renumberRows(tbody.id);
      updateSummary();
    }
  };
  const handleRowEdit = (event) => {
    const target = event.target;
    if (isPick && target.closest("#product-review-rows")) {
      const field = target.dataset?.field;
      const tr = target.closest("tr");
      if (field === "productCode" || field === "productName") {
        updateProductRowNet(tr, true);
      } else if (field === "cartons" || field === "pieces" || field === "netRate") {
        updateProductRowNet(tr, false);
      }
    }
    updateSummary();
  };
  editor.oninput = handleRowEdit;
  editor.onchange = handleRowEdit;
  updateSummary();

  const togglePdfBtn = document.getElementById("toggle-pdf-preview");
  if (togglePdfBtn) {
    togglePdfBtn.onclick = () => {
      const wrap = document.getElementById("inline-pdf-wrap");
      wrap.classList.toggle("hidden");
      togglePdfBtn.textContent = wrap.classList.contains("hidden") ? "View Original PDF" : "Hide Original PDF";
    };
  }

  const syncTotalsBtn = document.getElementById("sync-printed-totals");
  if (syncTotalsBtn) {
    syncTotalsBtn.onclick = () => {
      const totals = updateSummary();
      const setVal = (elId, val) => { const el = document.getElementById(elId); if (el) el.value = val; };
      setVal("printed-cartons", String(totals.cartons));
      setVal("printed-pieces", String(totals.pieces));
      setVal("printed-weight", totals.weight.toFixed(2));
      setVal("printed-net", totals.net.toFixed(2));
      updateSummary();
      toast("Printed reference totals synced to edited table values");
    };
  }

  const dsrProfileBtn = document.getElementById("view-dsr-profile");
  if (dsrProfileBtn && parsed.finalizedSummary?.dsrId) {
    dsrProfileBtn.onclick = () => navigate("profile", { profileId: parsed.finalizedSummary.dsrId });
  }

  document.getElementById("review-import").onsubmit = async (event) => {
    event.preventDefault();
    const saveBtns = editor.querySelectorAll('button[type="submit"]');
    saveBtns.forEach((b) => (b.disabled = true));
    const value = (elId) => document.getElementById(elId)?.value ?? "";
    try {
      const { data, items } = buildPayload();
      if (isPick && value("import-status") === "ready" && (!items.length || !data.invoices.length || updateSummary().mismatch)) {
        throw new Error("Check the product and customer rows and printed totals before marking Ready (or click Sync Printed Totals).");
      }
      const extractedText = value("import-text");
      const result = await api("/api/imports/" + encodeURIComponent(id), {
        method: "PATCH",
        body: { parsedData: data, extractedText, status: value("import-status"), ...(isPick ? {} : { shopId: value("import-shop") || null }) },
      });
      toast("Draft corrections saved");
      const main = document.getElementById("import-editor").parentElement;
      await showScan(main);
      await showImport(id, { ...item, ...result.import, extractedText });
    } catch (e) {
      toast(e.message, true);
      saveBtns.forEach((b) => (b.disabled = false));
    }
  };

  async function handleFinalize() {
    const dsrSelect = document.getElementById("review-dsr");
    const dsrId = dsrSelect?.value;
    if (!dsrId) return toast("Please select an Assigned DSR before finalizing", true);
    const dsrLabel = dsrSelect.options[dsrSelect.selectedIndex]?.text || "selected DSR";
    const { data } = buildPayload();
    const totals = updateSummary();
    const validCount = (data.invoices || []).filter((r) => String(r.customerName || "").trim() && Number(r.netAmount || 0) > 0).length;
    if (!validCount) return toast("Add at least one customer shop row with a positive amount", true);
    const ok = confirm(`Finalize Pick List ${data.picklistNo || ""} for DSR ${dsrLabel}?\n\nThis will record:\n• ${validCount} shop invoices totaling ${money(totals.net)}\n• Assign / create shops under ${dsrLabel}\n• Post shop ledger balances\n\nContinue?`);
    if (!ok) return;
    const btns = [document.getElementById("finalize-picklist-btn"), document.getElementById("finalize-picklist-btn-bottom")].filter(Boolean);
    btns.forEach((b) => { b.disabled = true; b.textContent = "Finalizing…"; });
    try {
      const extractedText = document.getElementById("import-text")?.value ?? item.extractedText;
      const result = await api("/api/imports/" + encodeURIComponent(id) + "/finalize", {
        method: "POST",
        body: { parsedData: data, extractedText },
      });
      toast(`Finalized! ${result.summary.invoicesPosted} invoices & shops recorded to ${result.summary.dsrName}.`);
      const main = document.getElementById("import-editor").parentElement;
      await showScan(main);
      await showImport(id, result.import);
    } catch (e) {
      toast(e.message, true);
      btns.forEach((b) => { b.disabled = false; b.textContent = "✓ Finalize & Record to DSR"; });
    }
  }
  const finTop = document.getElementById("finalize-picklist-btn");
  const finBottom = document.getElementById("finalize-picklist-btn-bottom");
  if (finTop) finTop.onclick = handleFinalize;
  if (finBottom) finBottom.onclick = handleFinalize;

  async function handleReparse(button) {
    const selected = document.getElementById(isPick ? "review-dsr" : "reparse-dsr")?.value;
    if (!selected) return toast("Select a DSR first", true);
    button.disabled = true;
    try {
      const result = await api("/api/imports/" + encodeURIComponent(id) + "/reparse", {
        method: "POST",
        body: { kind: "picklist", dsrId: selected, text: document.getElementById("import-text")?.value || item.extractedText },
      });
      await showImport(id, result.import);
      toast("Pick List layout ready — edit any row and click Finalize to record to DSR");
    } catch (e) {
      toast(e.message, true);
      button.disabled = false;
    }
  }
  const reparseBtn = document.getElementById("reparse-picklist");
  if (reparseBtn) reparseBtn.onclick = (e) => handleReparse(e.currentTarget);
  const reparseTopBtn = document.getElementById("reparse-picklist-top");
  if (reparseTopBtn) reparseTopBtn.onclick = (e) => handleReparse(e.currentTarget);

  editor.scrollIntoView({ behavior: "smooth", block: "start" });
}



async function showOrders(main) {
  const [{ orders }, { shops }, { products }] = await Promise.all([api("/api/orders"), api("/api/shops"), api("/api/products")]);
  const rows = orders.map((order) => `<tr><td><strong>${esc(order.shop.name)}</strong></td><td>${dateText(order.createdAt)}</td><td class="num">${order.items.length}</td><td class="num">${money(order.bookedValue)}</td><td>${statusBadge(order.status)}</td><td>${order.invoice ? esc(order.invoice.invoiceNo) : "—"}</td><td><div class="actions">${!order.pickList && ["pending", "picked"].includes(order.status) && ["owner", "admin", "cashier", "dsr"].includes(state.user.role) ? `<button class="btn secondary small" data-create-pick="${esc(order.id)}">Pick list</button>` : ""}${order.pickList?.status === "pending" ? `<button class="btn secondary small" data-complete-pick="${esc(order.pickList.id)}">Complete</button>` : ""}${order.status === "picked" && !order.invoice ? `<button class="btn small" data-convert-order="${esc(order.id)}">Invoice</button>` : ""}${order.status === "pending" ? `<button class="btn secondary small" data-edit-order="${esc(order.id)}">Edit</button>` : ""}${isManager() && order.status !== "invoiced" && order.status !== "cancelled" ? `<button class="btn secondary small" data-cancel-order="${esc(order.id)}">Cancel</button>` : ""}${isManager() && order.status !== "invoiced" ? `<button class="btn danger small" data-delete-order="${esc(order.id)}">Delete</button>` : ""}</div></td></tr>`);
  const shopOptions = `<option value="">Choose shop…</option>${shops.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}`;
  const productOptions = (selected = "") => `<option value="">Choose product…</option>${products.map((p) => `<option value="${esc(p.id)}" ${p.id === selected ? "selected" : ""}>${esc(p.brand.name)} · ${esc(p.name)}</option>`).join("")}`;
  const toolbar = `<div class="toolbar"><input type="search" id="order-search" class="search-input" placeholder="Search shop, status…"><button class="btn" id="new-order-btn">+ New order</button></div>`;
  main.innerHTML = `${pageHead("Orders", `${orders.length} total`, toolbar)}<div id="orders-table-wrap">${panel("Orders", table(["Shop", "Date", "Lines", "Value", "Status", "Invoice", "Actions"], rows))}</div>`;
  bindSearch("order-search", document.getElementById("orders-table-wrap"));
  document.getElementById("new-order-btn").onclick = () => {
    const body = openModal("New order", `<form id="order-form" class="form-grid">${select("Shop", "shopId", shopOptions, true)}${select("Product", "productId", productOptions(), true)}${input("Quantity", "quantity", "number", "1", 'min="1" required')}${input("Notes", "notes")}<div class="span-2 actions" style="margin-top:8px"><button class="btn">Save order</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#order-form").onsubmit = async (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); try { await api("/api/orders", { method: "POST", body: { shopId: form.get("shopId"), notes: form.get("notes"), items: [{ productId: form.get("productId"), quantity: Number(form.get("quantity")) }] } }); closeModal(); toast("Order saved"); renderPage(); } catch (e) { toast(e.message, true); } };
  };
  main.querySelectorAll("[data-edit-order]").forEach((button) => button.addEventListener("click", () => {
    const order = orders.find((o) => o.id === button.dataset.editOrder); if (!order) return;
    const first = order.items[0] || {};
    const body = openModal(`Edit order · ${order.shop.name}`, `<form id="edit-order-form" class="form-grid">${select("Product", "productId", productOptions(first.productId), true)}${input("Quantity", "quantity", "number", first.quantity || 1, 'min="1" required')}<div class="span-2">${input("Notes", "notes", "text", order.notes || "")}</div><div class="span-2 actions" style="margin-top:8px"><button class="btn">Save</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#edit-order-form").onsubmit = async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      try { await api(`/api/orders/${order.id}`, { method: "PATCH", body: { productId: form.get("productId"), quantity: Number(form.get("quantity")), notes: form.get("notes") } }); closeModal(); toast("Order updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-create-pick]").forEach((button) => button.addEventListener("click", async () => { try { await api(`/api/orders/${button.dataset.createPick}/pick-list`, { method: "POST", body: {} }); toast("Pick list created"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-complete-pick]").forEach((button) => button.addEventListener("click", async () => { try { await api(`/api/pick-lists/${button.dataset.completePick}/status`, { method: "PATCH", body: { status: "completed" } }); toast("Pick list completed"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-cancel-order]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Cancel this order?")) return;
    try { await api(`/api/orders/${button.dataset.cancelOrder}/status`, { method: "PATCH", body: { status: "cancelled" } }); toast("Order cancelled"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-delete-order]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Delete this order?")) return;
    try { const res = await api(`/api/orders/${button.dataset.deleteOrder}`, { method: "DELETE" }); toast(res.message || "Deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-convert-order]").forEach((button) => button.addEventListener("click", () => { const order = orders.find((item) => item.id === button.dataset.convertOrder); state.pendingOrderId = order.id; state.preloadShopId = order.shopId; state.lines = order.items.map((item) => ({ productId: item.productId, quantity: item.quantity, cartons: Math.floor(item.quantity / item.product.piecesPerCarton), pieces: item.quantity % item.product.piecesPerCarton, unitRate: String(item.rate), discountAmount: "0" })); navigate("bill"); }));
}

function shiftDateStr(yyyyMmDd, deltaDays) {
  const [y, m, d] = String(yyyyMmDd || dateInput()).split("-").map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return dateInput(dt);
}
async function showReturns(main) {
  const selectedDate = state.returnsDate || dateInput();
  state.returnsDate = selectedDate;
  const [daily, { returns }, { shops }, { products }, { invoices }] = await Promise.all([
    api(`/api/returns/daily?date=${encodeURIComponent(selectedDate)}`),
    api("/api/returns"),
    api("/api/shops"),
    api("/api/products"),
    api("/api/invoices"),
  ]);
  const s = daily.summary;
  const billRows = (daily.entries || []).map((entry) => {
    const isPick = entry.entryType === "picklist";
    const srcBadge = isPick
      ? `<span class="status picklist">Pick list</span>`
      : `<span class="status manual">Manual</span>`;
    const detailText = isPick
      ? `${entry.shopCount} ${entry.shopCount === 1 ? "shop" : "shops"}${entry.route ? ` · ${esc(entry.route)}` : ""}`
      : esc(entry.shopName || "—");
    const statusHtml = entry.confirmed
      ? statusBadge("cleared", "Confirmed")
      : statusBadge("pending", "Pending");
    const retVal = Number(entry.returnedAmount || 0);
    const recVal = Number(entry.receivedAmount || 0);
    const pendVal = Number(entry.pendingAmount || 0);
    const key = `${esc(entry.entryType)}:${esc(entry.id)}`;
    return `<tr>
      <td class="mono"><strong>${esc(entry.reference)}</strong></td>
      <td>${esc(entry.dsr?.name || "—")}</td>
      <td>${srcBadge} <span class="muted">${detailText}</span></td>
      <td class="num">${money(entry.originalNet)}</td>
      <td class="num">${retVal > 0 ? `<span style="color:var(--red);font-weight:700">- ${money(retVal)}</span>` : "—"}</td>
      <td class="num"><strong>${money(entry.finalNetAmount)}</strong></td>
      <td class="num">${recVal > 0 ? `<span style="color:var(--green);font-weight:700">${money(recVal)}</span>` : "—"}</td>
      <td class="num">${pendVal > 0 ? `<span style="color:var(--amber);font-weight:700">${money(pendVal)}</span>` : `<span class="muted">${money(0)}</span>`}</td>
      <td>${statusHtml}</td>
      <td><div class="actions">
        <a class="btn secondary small" href="${isPick ? `/api/imports/${encodeURIComponent(entry.id)}/pdf` : `/api/invoices/${encodeURIComponent(entry.id)}/pdf`}" target="_blank" rel="noopener">Print</a>
        ${canCollect() ? `<button class="btn secondary small" data-bill-return="${key}">Edit / Return</button>` : ""}
        ${canCollect() && !entry.confirmed ? `<button class="btn small" data-bill-confirm="${key}">Confirm</button>` : ""}
        ${canCollect() && entry.confirmed && pendVal > 0 ? `<button class="btn small" data-bill-confirm="${key}">+ Receive</button>` : ""}
      </div></td>
    </tr>`;
  });
  const returnRows = returns.map((record) => `<tr><td><strong>${esc(record.shop.name)}</strong><div class="muted">${dateText(record.createdAt)}</div></td><td>${esc(record.reason)}</td><td>${record.items.map((item) => `${esc(item.product.brand.name)} · ${esc(item.product.name)} × ${item.quantity}`).join("<br>")}</td><td class="num">${money(record.totalAmount)}</td><td>${statusBadge(record.status)}</td><td><div class="actions">${isManager() && record.status === "pending" ? `<button class="btn small" data-return-review="${esc(record.id)}">Approve</button><button class="btn secondary small" data-edit-return="${esc(record.id)}">Edit</button><button class="btn danger small" data-return-reject="${esc(record.id)}">Reject</button>` : ""}${isManager() ? `<button class="btn danger small" data-delete-return="${esc(record.id)}">Delete</button>` : ""}</div></td></tr>`);
  const shopOptions = `<option value="">Choose shop…</option>${shops.map((shop) => `<option value="${esc(shop.id)}">${esc(shop.name)}</option>`).join("")}`;
  const productOptions = `<option value="">Choose product…</option>${products.map((p) => `<option value="${esc(p.id)}">${esc(p.brand.name)} · ${esc(p.name)}</option>`).join("")}`;
  const invoiceOptions = `<option value="">None</option>${invoices.map((invoice) => `<option value="${esc(invoice.id)}">${esc(invoice.invoiceNo)} · ${esc(invoice.shop.name)} · ${money(invoice.netAmount)}</option>`).join("")}`;
  const toolbar = `<div class="toolbar">
    <div class="date-nav">
      <button type="button" class="btn secondary small" id="ret-prev-day" title="Previous day">←</button>
      <input type="date" id="returns-date" value="${esc(selectedDate)}" aria-label="Select date">
      <button type="button" class="btn secondary small" id="ret-today">Today</button>
      <button type="button" class="btn secondary small" id="ret-next-day" title="Next day">→</button>
    </div>
    <input type="search" id="return-search" class="search-input" placeholder="Search pick list, bill, DSR…">
    <button class="btn" id="new-return-btn">+ New return</button>
  </div>`;
  main.innerHTML = `${pageHead("Returns", `${selectedDate} · ${s.billCount} ${s.billCount === 1 ? "entry" : "entries"}`, toolbar)}
    <div class="grid kpi-grid">
      <div class="kpi"><div class="kpi-label">Billed (${s.billCount})</div><div class="kpi-value mono">${money(s.totalBilled)}</div><div class="kpi-foot">${Number(s.totalReturned || 0) > 0 ? `Returns: ${money(s.totalReturned)}` : "No returns"}</div></div>
      <div class="kpi"><div class="kpi-label">Confirmed Net Sale</div><div class="kpi-value mono">${money(s.confirmedNetSale)}</div><div class="kpi-foot">${s.confirmedCount} confirmed · ${s.pendingCount} pending</div></div>
      <div class="kpi"><div class="kpi-label">Received</div><div class="kpi-value mono" style="color:var(--green)">${money(s.totalReceived)}</div><div class="kpi-foot">Cleared collections</div></div>
      <div class="kpi"><div class="kpi-label">Pending Balance</div><div class="kpi-value mono" style="color:${Number(s.totalPendingAmount || 0) > 0 ? "var(--amber)" : ""}">${money(s.totalPendingAmount)}</div><div class="kpi-foot">Remaining due</div></div>
    </div>
    <div id="daily-bills-wrap">${panel("Daily pick lists & manual bills", table(["Pick List / Bill", "DSR", "Details", "Billed", "Returned", "Net Sale", "Received", "Pending", "Status", "Actions"], billRows, `No pick lists or bills found for ${selectedDate}.`))}</div>
    <div style="height:16px"></div>
    <div id="returns-table-wrap">${panel(`Recorded returns (${returns.length})`, table(["Shop / Date", "Reason", "Items", "Amount", "Status", "Actions"], returnRows, "No return records yet."))}</div>`;
  bindSearch("return-search", document.getElementById("daily-bills-wrap"));
  bindSearch("return-search", document.getElementById("returns-table-wrap"));
  const setDate = (next) => { state.returnsDate = next || dateInput(); renderPage(); };
  document.getElementById("returns-date").onchange = (e) => setDate(e.target.value);
  document.getElementById("ret-prev-day").onclick = () => setDate(shiftDateStr(selectedDate, -1));
  document.getElementById("ret-next-day").onclick = () => setDate(shiftDateStr(selectedDate, 1));
  document.getElementById("ret-today").onclick = () => setDate(dateInput());

  const findEntry = (key) => {
    const idx = key.indexOf(":");
    const type = key.slice(0, idx);
    const id = key.slice(idx + 1);
    return (daily.entries || []).find((e) => e.entryType === type && e.id === id);
  };
  const payMethodOptions = [["cash", "Cash"], ["bank_transfer", "Bank transfer"], ["mobile_wallet", "Mobile wallet"], ["cheque", "Cheque"], ["other", "Other"]].map(([v, l]) => `<option value="${v}">${l}</option>`).join("");

  main.querySelectorAll("[data-bill-confirm]").forEach((button) => button.addEventListener("click", () => {
    const entry = findEntry(button.dataset.billConfirm);
    if (!entry) return;
    const isPick = entry.entryType === "picklist";
    const netSale = Number(entry.finalNetAmount || 0);
    const alreadyPaid = Number(entry.receivedAmount || 0);
    const remainingDue = Math.max(0, netSale - alreadyPaid);
    const title = entry.confirmed ? `Receive payment · ${entry.reference}` : `Confirm & Receive · ${entry.reference}`;
    const body = openModal(title, `
      <div class="return-bill-meta">
        <div><span>${isPick ? "Pick list" : "Shop"}</span><strong>${esc(isPick ? `${entry.shopCount} shops` : entry.shopName)}</strong></div>
        <div><span>DSR</span><strong>${esc(entry.dsr?.name || "—")}</strong></div>
        <div><span>Net Sale</span><strong class="mono">${money(netSale)}</strong></div>
        <div><span>Already Paid</span><strong class="mono">${money(alreadyPaid)}</strong></div>
      </div>
      <form id="confirm-receive-form" class="form-grid">
        ${input("Amount received now (Rs)", "receivedAmount", "number", remainingDue.toFixed(2), `min="0" max="${remainingDue.toFixed(2)}" step="0.01" required`)}
        ${select("Payment method", "paymentMethod", payMethodOptions, true)}
        <div class="span-2">${input("Reference / note (optional)", "paymentReference", "text", "", 'maxlength="100" placeholder="Cash received, receipt no…"')}</div>
        <div class="span-2 return-totals-box" style="margin-top:4px">
          <div class="total-row"><span>Net Sale</span><strong class="mono">${money(netSale)}</strong></div>
          <div class="total-row"><span>Already received</span><strong class="mono">${money(alreadyPaid)}</strong></div>
          <div class="total-row"><span>Received now</span><strong class="mono" id="cr-now" style="color:var(--green)">${money(remainingDue)}</strong></div>
          <div class="total-row final"><span>Remaining pending</span><strong class="mono" id="cr-pending" style="color:var(--amber)">Rs 0.00</strong></div>
        </div>
        <div class="span-2 actions" style="margin-top:12px;justify-content:flex-end">
          <button type="button" class="btn secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn" id="cr-submit">${entry.confirmed ? "Save Payment" : "Confirm & Save"}</button>
        </div>
      </form>
    `);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    const amtInput = body.querySelector('[name="receivedAmount"]');
    const recalcCr = () => {
      const now = Math.max(0, Number(amtInput.value || 0));
      const rem = Math.max(0, remainingDue - now);
      const exceeds = now > remainingDue + 0.005;
      body.querySelector("#cr-now").textContent = money(now);
      body.querySelector("#cr-pending").textContent = money(rem);
      body.querySelector("#cr-pending").style.color = exceeds ? "var(--red)" : (rem > 0 ? "var(--amber)" : "var(--green)");
      body.querySelector("#cr-submit").disabled = exceeds;
    };
    amtInput.oninput = recalcCr;
    recalcCr();
    body.querySelector("#confirm-receive-form").onsubmit = async (event) => {
      event.preventDefault();
      const btn = body.querySelector("#cr-submit");
      btn.disabled = true;
      const fd = new FormData(event.currentTarget);
      const receivedVal = String(Number(fd.get("receivedAmount") || 0).toFixed(2));
      const url = isPick
        ? `/api/returns/picklist/${encodeURIComponent(entry.id)}/confirm-sale`
        : `/api/invoices/${encodeURIComponent(entry.id)}/confirm-sale`;
      try {
        const res = await api(url, {
          method: "POST",
          body: {
            items: [],
            receivedAmount: receivedVal,
            paymentMethod: fd.get("paymentMethod") || "cash",
            paymentReference: fd.get("paymentReference") || undefined,
          },
        });
        closeModal();
        toast(`Saved! Received: ${money(res.receivedAmount)} · Pending: ${money(res.pendingAmount)}`);
        renderPage();
      } catch (e) {
        toast(e.message, true);
        btn.disabled = false;
      }
    };
  }));

  main.querySelectorAll("[data-bill-return]").forEach((button) => button.addEventListener("click", () => {
    const entry = findEntry(button.dataset.billReturn);
    if (!entry) return;
    const isPick = entry.entryType === "picklist";
    const bySku = new Map(products.map((p) => [String(p.sku || "").trim().toUpperCase(), p]));
    const sourceItems = isPick
      ? (entry.pickItems || []).map((it) => {
          const prod = bySku.get(String(it.productCode || "").trim().toUpperCase());
          const rate = Number(it.unitRate || 0) > 0 ? Number(it.unitRate) : Number(prod?.rates?.[0]?.pieceRate || 0);
          const totalPieces = Number(it.totalPieces ?? (Number(it.cartons || 0) * Number(prod?.piecesPerCarton || 1) + Number(it.pieces || 0)));
          return {
            productId: it.productId || prod?.id || "",
            productCode: it.productCode || "",
            label: it.productName || prod?.name || "Item",
            meta: `${it.productCode ? `${it.productCode} · ` : ""}${it.cartons || 0}CS ${it.pieces || 0}PC (${totalPieces} pcs)`,
            totalPieces,
            rate,
          };
        })
      : (entry.items || []).map((it) => ({
          productId: it.productId || "",
          productCode: "",
          label: `${it.brandName ? `${it.brandName} · ` : ""}${it.productName}`,
          meta: `Billed ${it.quantity} pcs`,
          totalPieces: Number(it.quantity || 0),
          rate: Number(it.unitRate || 0),
        }));
    const isRateBookFallback = sourceItems.length === 0;
    const displayItems = isRateBookFallback
      ? products.map((p) => ({
          productId: p.id,
          productCode: p.sku || "",
          label: `${p.brand.name} · ${p.name}`,
          meta: p.sku ? `${p.sku} · Rate Book Net PC` : "Rate Book Net PC",
          totalPieces: 0,
          rate: Number(p.rates?.[0]?.pieceRate || 0),
        }))
      : sourceItems;
    const directTableHtml = `<div class="return-pick-list" id="ret-pick-list">
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th class="num" style="width:105px">Net PC (Rs)</th>
            <th class="num" style="width:96px">Return Qty</th>
            <th class="num" style="width:118px">Return Amt (Rs)</th>
          </tr>
        </thead>
        <tbody>
          ${displayItems.map((it) => {
            const missingId = !it.productId;
            return `<tr class="ret-item-row" data-product-id="${esc(it.productId)}">
              <td>
                <div class="ret-prod-name">${esc(it.label)}</div>
                <div class="muted" style="font-size:11px">${esc(it.meta)}${missingId ? ' · <span style="color:var(--red)">SKU not in Rate Book</span>' : ""}</div>
              </td>
              <td class="num"><input type="number" min="0" step="0.01" value="${esc(it.rate.toFixed(2))}" data-ret-field="rate" aria-label="Net PC rate" ${missingId ? "disabled" : ""}></td>
              <td class="num"><input type="number" min="0" ${it.totalPieces > 0 ? `max="${it.totalPieces}"` : ""} step="1" value="0" data-ret-field="quantity" aria-label="Return quantity" ${missingId ? "disabled" : ""}></td>
              <td class="num"><input type="number" min="0" step="0.01" value="0.00" data-ret-field="amount" aria-label="Return amount" ${missingId ? "disabled" : ""}></td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;
    const shopSection = isPick && (entry.shops || []).length > 0
      ? `<details class="pick-shop-toggle">
          <summary>Show shops (${entry.shopCount}) · Optional shop override</summary>
          <div class="pick-shop-body">
            <div class="field" style="margin-bottom:10px">
              <label for="ret-shop-id">Apply return to shop</label>
              <select id="ret-shop-id" name="shopId">${entry.shops.map((sh) => `<option value="${esc(sh.shopId)}">${esc(sh.shopName)} (${esc(sh.invoiceNo)})</option>`).join("")}</select>
            </div>
            <div class="pick-shop-list">
              <table>
                <thead><tr><th>Invoice</th><th>Shop</th><th class="num">Billed</th></tr></thead>
                <tbody>${entry.shops.map((sh) => `<tr><td class="mono">${esc(sh.invoiceNo)}</td><td>${esc(sh.shopName)}</td><td class="num">${money(sh.netAmount)}</td></tr>`).join("")}</tbody>
              </table>
            </div>
          </div>
        </details>`
      : "";
    const originalNet = Number(entry.originalNet || 0);
    const prevReturned = Number(entry.returnedAmount || 0);
    const prevPaid = Number(entry.receivedAmount || 0);
    const itemsTitle = isRateBookFallback
      ? `Rate Book products (${displayItems.length})`
      : (isPick ? `Pick list products (${displayItems.length})` : `Bill products (${displayItems.length})`);
    const itemsSub = isRateBookFallback
      ? "Original pick list import was removed — search and set Return Qty from Rate Book"
      : "Set Return Qty to deduct using Net PC rate";
    const itemsBlockHtml = `<div class="panel-head" style="margin-bottom:8px">
        <div><h2 style="font-size:14px">${itemsTitle}</h2><p class="subtle" style="font-size:11.5px;margin:2px 0 0">${itemsSub}</p></div>
        ${isRateBookFallback ? `<input type="search" id="ret-prod-search" class="search-input" placeholder="Search product or SKU…" style="max-width:210px">` : ""}
      </div>
      ${directTableHtml}`;
    const body = openModal(`Edit & Confirm · ${entry.reference}`, `
      <div class="return-bill-meta">
        <div><span>${isPick ? "Pick list" : "Shop"}</span><strong>${esc(isPick ? `${entry.shopCount} shops` : entry.shopName)}</strong></div>
        <div><span>DSR</span><strong>${esc(entry.dsr?.name || "—")}</strong></div>
        <div><span>Already Paid</span><strong class="mono">${money(prevPaid)}</strong></div>
        <div><span>Original Net</span><strong class="mono">${money(originalNet)}</strong></div>
      </div>
      <form id="bill-confirm-form">
        ${itemsBlockHtml}
        ${shopSection}
        <div class="form-grid" style="margin-top:12px">
          <div class="span-2">${input("Reason", "reason", "text", isPick ? "Pick list return" : "Returned / unsold goods", 'maxlength="500"')}</div>
          ${input("Amount received now (Rs)", "receivedAmount", "number", "0", 'min="0" step="0.01"')}
          ${select("Payment method", "paymentMethod", payMethodOptions, false)}
        </div>
        <div class="return-totals-box">
          <div class="total-row"><span>Original total</span><strong class="mono">${money(originalNet)}</strong></div>
          ${prevReturned > 0 ? `<div class="total-row"><span>Previous returns</span><strong class="mono" style="color:var(--red)">- ${money(prevReturned)}</strong></div>` : ""}
          <div class="total-row"><span>New return total</span><strong class="mono" id="calc-new-ret" style="color:var(--red)">- Rs 0.00</strong></div>
          <div class="total-row final"><span>Final Net Sale</span><strong class="mono" id="calc-final-net">${money(Math.max(0, originalNet - prevReturned))}</strong></div>
          <div class="total-row"><span>Received now</span><strong class="mono" id="calc-rec-now" style="color:var(--green)">Rs 0.00</strong></div>
          <div class="total-row"><span>Remaining pending</span><strong class="mono" id="calc-pending-bal" style="color:var(--amber)">${money(Math.max(0, originalNet - prevReturned - prevPaid))}</strong></div>
        </div>
        <div class="actions" style="margin-top:14px;justify-content:flex-end">
          <button type="button" class="btn secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn" id="confirm-save-btn">Confirm & Save Net Sale</button>
        </div>
      </form>
    `, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    if (isRateBookFallback) bindSearch("ret-prod-search", body.querySelector("#ret-pick-list"));
    const recInput = body.querySelector('[name="receivedAmount"]');
    const getRowEls = () => [...body.querySelectorAll(".ret-item-row")];
    const recalc = () => {
      let newRet = 0;
      getRowEls().forEach((row) => {
        const qty = Number(row.querySelector('[data-ret-field="quantity"]')?.value || 0);
        const amt = Number(row.querySelector('[data-ret-field="amount"]')?.value || 0);
        row.classList.toggle("is-returning", qty > 0 || amt > 0);
        if (amt > 0) newRet += amt;
      });
      const finalNet = Math.max(0, originalNet - prevReturned - newRet);
      const recNow = Math.max(0, Number(recInput.value || 0));
      const pendingBal = Math.max(0, finalNet - prevPaid - recNow);
      const exceeds = (prevReturned + newRet > originalNet + 0.005) || (prevPaid + recNow > finalNet + 0.005);
      body.querySelector("#calc-new-ret").textContent = `- ${money(newRet)}`;
      body.querySelector("#calc-final-net").textContent = money(finalNet);
      body.querySelector("#calc-rec-now").textContent = money(recNow);
      body.querySelector("#calc-pending-bal").textContent = money(pendingBal);
      body.querySelector("#confirm-save-btn").disabled = exceeds;
      body.querySelector("#calc-final-net").style.color = prevReturned + newRet > originalNet + 0.005 ? "var(--red)" : "";
      body.querySelector("#calc-pending-bal").style.color = prevPaid + recNow > finalNet + 0.005 ? "var(--red)" : (pendingBal > 0 ? "var(--amber)" : "var(--green)");
    };
    const bindRow = (row) => {
      const qtyEl = row.querySelector('[data-ret-field="quantity"]');
      const rateEl = row.querySelector('[data-ret-field="rate"]');
      const amtEl = row.querySelector('[data-ret-field="amount"]');
      const syncAmt = () => {
        amtEl.value = (Math.max(0, Number(qtyEl.value || 0)) * Math.max(0, Number(rateEl.value || 0))).toFixed(2);
        recalc();
      };
      qtyEl.oninput = syncAmt;
      rateEl.oninput = syncAmt;
      amtEl.oninput = recalc;
    };
    getRowEls().forEach(bindRow);
    recInput.oninput = recalc;
    recalc();
    body.querySelector("#bill-confirm-form").onsubmit = async (event) => {
      event.preventDefault();
      const submitBtn = body.querySelector("#confirm-save-btn");
      submitBtn.disabled = true;
      const targetShopId = body.querySelector("#ret-shop-id")?.value || undefined;
      const items = [];
      for (const row of getRowEls()) {
        const productId = row.dataset.productId;
        const quantity = Number(row.querySelector('[data-ret-field="quantity"]').value || 0);
        const amount = row.querySelector('[data-ret-field="amount"]').value;
        if (productId && Number(amount) > 0 && quantity > 0) {
          items.push({ productId, ...(targetShopId ? { shopId: targetShopId } : {}), quantity, amount: String(Number(amount).toFixed(2)) });
        }
      }
      const reason = body.querySelector('[name="reason"]').value.trim() || "Returned goods";
      const recNowVal = String(Number(recInput.value || 0).toFixed(2));
      const payMethod = body.querySelector('[name="paymentMethod"]').value || "cash";
      const url = isPick
        ? `/api/returns/picklist/${encodeURIComponent(entry.id)}/confirm-sale`
        : `/api/invoices/${encodeURIComponent(entry.id)}/confirm-sale`;
      try {
        const res = await api(url, { method: "POST", body: { reason, items, receivedAmount: recNowVal, paymentMethod: payMethod } });
        closeModal();
        toast(`Saved! Net: ${money(res.confirmedNetAmount)} · Received: ${money(res.receivedAmount)} · Pending: ${money(res.pendingAmount)}`);
        renderPage();
      } catch (e) {
        toast(e.message, true);
        submitBtn.disabled = false;
      }
    };
  }));

  document.getElementById("new-return-btn").onclick = () => {
    const body = openModal("Submit return", `<form id="return-form" class="form-grid">${select("Shop", "shopId", shopOptions, true)}${select("Invoice (optional)", "invoiceId", invoiceOptions)}${select("Product", "productId", productOptions, true)}${input("Quantity", "quantity", "number", "1", 'min="1" required')}${input("Amount (Rs)", "amount", "number", "", 'min="0.01" step="0.01" required')}${input("Reason", "reason", "text", "", 'required maxlength="500"')}<div class="span-2 actions" style="margin-top:8px"><button class="btn">Submit</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#return-form").onsubmit = async (event) => { event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget)); try { await api("/api/returns", { method: "POST", body: { shopId: data.shopId, invoiceId: data.invoiceId || undefined, reason: data.reason, items: [{ productId: data.productId, quantity: Number(data.quantity), amount: data.amount }] } }); closeModal(); toast("Return submitted"); renderPage(); } catch (e) { toast(e.message, true); } };
  };
  main.querySelectorAll("[data-edit-return]").forEach((button) => button.addEventListener("click", () => {
    const rec = returns.find((r) => r.id === button.dataset.editReturn); if (!rec) return;
    const first = rec.items[0] || {};
    const body = openModal(`Edit return · ${rec.shop.name}`, `<form id="edit-return-form" class="form-grid">${input("Quantity", "quantity", "number", first.quantity || 1, 'min="1" required')}${input("Amount (Rs)", "amount", "number", rec.totalAmount, 'min="0.01" step="0.01" required')}<div class="span-2">${input("Reason", "reason", "text", rec.reason, 'required maxlength="500"')}</div><div class="span-2 actions" style="margin-top:8px"><button class="btn">Save</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#edit-return-form").onsubmit = async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget));
      try { await api(`/api/returns/${rec.id}`, { method: "PATCH", body: { quantity: Number(data.quantity), amount: data.amount, reason: data.reason } }); closeModal(); toast("Return updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-return-review]").forEach((button) => button.addEventListener("click", async () => { try { await api(`/api/returns/${button.dataset.returnReview}/review`, { method: "PATCH", body: { status: "approved" } }); toast("Return approved"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-return-reject]").forEach((button) => button.addEventListener("click", async () => { try { await api(`/api/returns/${button.dataset.returnReject}/review`, { method: "PATCH", body: { status: "rejected" } }); toast("Return rejected"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-delete-return]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Delete this return?\nApproved returns will be reversed from the ledger.")) return;
    try { const res = await api(`/api/returns/${button.dataset.deleteReturn}`, { method: "DELETE" }); toast(res.message || "Deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
}

async function showProfile(main) {
  const profileId = state.profileId || state.user.id;
  const [profile, { shops }] = await Promise.all([api(`/api/profiles/${encodeURIComponent(profileId)}`), api("/api/shops")]);
  const assigned = shops.filter((shop) => profile.shops.includes(shop.id));
  const cleared = profile.payments.filter((payment) => payment.status === "cleared").reduce((sum, payment) => sum + Number(payment.amount), 0);
  const pendingPickLists = profile.pickLists.filter((pick) => pick.status === "pending");
  const outstanding = assigned.reduce((sum, shop) => sum + Number(shop.currentOutstanding), 0);
  const invoiceRows = profile.invoices.map((invoice) => `<tr><td>${esc(invoice.invoiceNo)}</td><td>${dateText(invoice.postedAt)}</td><td>${esc(invoice.shop.name)}</td><td class="num">${money(invoice.netAmount)}</td></tr>`);
  const orderRows = profile.orders.map((order) => `<tr><td>${dateText(order.createdAt)}</td><td>${esc(order.shop.name)}</td><td>${statusBadge(order.status)}</td><td class="num">${money(order.bookedValue)}</td></tr>`);
  const shopRows = assigned.map((shop) => `<tr><td>${esc(shop.name)}</td><td>${esc(shop.phone || "—")}</td><td class="num">${money(shop.creditLimit)}</td><td class="num">${money(shop.currentOutstanding)}</td></tr>`);
  const pickRows = profile.pickLists.map((pick) => `<tr><td>${dateText(pick.createdAt)}</td><td>${esc(pick.shop.name)}</td><td class="num">${pick.items.length}</td><td>${statusBadge(pick.status)}</td></tr>`);
  const historyRows = [...profile.dailyHistory.map((row) => [`Daily · ${row.date}`, row.sales]), ...profile.monthlyHistory.map((row) => [`Monthly · ${row.month}`, row.sales])].map(([label, sales]) => `<tr><td>${esc(label)}</td><td class="num">${money(sales)}</td></tr>`);
  const backTarget = isManager() ? "staff" : "dashboard";
  main.innerHTML = `${pageHead(profile.user.name, `${profile.user.role.replaceAll("_", " ")}${profile.user.employeeCode ? ` · ${profile.user.employeeCode}` : ""}${profile.user.phone ? ` · ${profile.user.phone}` : ""}`, `<a class="btn secondary small" href="${routeHref(backTarget)}" data-back="${backTarget}">← Back</a>`)}<div class="grid kpi-grid">${[["Shops", assigned.length], ["Pick lists", pendingPickLists.length], ["Completed orders", profile.completedOrders], ["Outstanding", money(outstanding)], ["Sales", money(profile.invoiceSales)], ["Collected", money(cleared)], ["Imports pending", profile.imports.filter((item) => item.status === "review").length], ["Pending orders", profile.pendingOrders]].map(([label, value]) => `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div></div>`).join("")}</div><div class="grid two-col">${panel("Shops", table(["Shop", "Phone", "Credit", "Balance"], shopRows))}${panel("Sales history", table(["Period", "Net sales"], historyRows))}${panel("Orders", table(["Date", "Shop", "Status", "Value"], orderRows))}${panel("Pick lists", table(["Date", "Shop", "Lines", "Status"], pickRows))}${panel("Invoices", table(["Invoice", "Date", "Shop", "Net"], invoiceRows))}${panel("Imports", table(["Document", "Date", "Status"], profile.imports.map((item) => `<tr><td>${esc(item.originalName)}</td><td>${dateText(item.createdAt)}</td><td>${statusBadge(item.status)}</td></tr>`)))}</div>`;
  main.querySelector("[data-back]").onclick = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1) return;
    event.preventDefault();
    navigate(event.currentTarget.dataset.back);
  };
}

async function showCollections(main) {
  const { payments } = await api("/api/payments"); const { shops } = await api("/api/shops");
  const rows = payments.map((payment) => `<tr><td><strong>${esc(payment.shop.name)}</strong><div class="muted">${dateText(payment.paymentDate)}</div></td><td>${esc(payment.method.replaceAll("_", " "))}</td><td class="num">${money(payment.amount)}</td><td>${statusBadge(payment.status)}</td><td>${esc(payment.reference || "—")}${payment.proof ? ` · <a href="/api/payments/${esc(payment.id)}/proof" target="_blank" rel="noopener">Proof</a>` : ""}</td><td><div class="actions">${isManager() && ["pending", "under_review"].includes(payment.status) ? `<button class="btn small" data-review="${esc(payment.id)}" data-status="cleared">Clear</button><button class="btn secondary small" data-edit-payment="${esc(payment.id)}">Edit</button><button class="btn danger small" data-review="${esc(payment.id)}" data-status="rejected">Reject</button>` : ""}${isManager() ? `<button class="btn danger small" data-delete-payment="${esc(payment.id)}">Delete</button>` : ""}</div></td></tr>`);
  const shopOptions = `<option value="">Choose shop…</option>${shops.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}`;
  const methodOptions = (sel = "cash") => [["cash", "Cash"], ["bank_transfer", "Bank transfer"], ["mobile_wallet", "Mobile wallet"], ["cheque", "Cheque"], ["other", "Other"]].map(([v, l]) => `<option value="${v}" ${v === sel ? "selected" : ""}>${l}</option>`).join("");
  const denominations = [5000, 1000, 500, 100, 50, 20, 10].map((denom) => `<div class="note-input"><label>Rs ${denom}</label><input type="number" min="0" step="1" name="denom-${denom}" value="0"></div>`).join("");
  const toolbar = `<div class="toolbar"><input type="search" id="payment-search" class="search-input" placeholder="Search shop, method, reference…"><button class="btn" id="new-payment-btn">+ Record payment</button></div>`;
  main.innerHTML = `${pageHead("Collections", `${payments.length} total`, toolbar)}<div id="payments-table-wrap">${panel("Payments", table(["Shop / Date", "Method", "Amount", "Status", "Reference", "Actions"], rows))}</div>`;
  bindSearch("payment-search", document.getElementById("payments-table-wrap"));
  document.getElementById("new-payment-btn").onclick = () => {
    const body = openModal("Record payment", `<form id="payment-form" class="form-grid">${select("Shop", "shopId", shopOptions, true)}${select("Method", "method", methodOptions(), true)}<div id="cash-fields" class="span-2"><div class="note-inputs">${denominations}</div><p id="cash-total" class="subtle">Total: Rs 0.00</p></div><div id="online-fields" class="hidden span-2 form-grid">${input("Amount (Rs)", "amount", "number", "", 'min="0.01" step="0.01"')}${input("Reference", "reference")}${input("Expected clearance", "expectedClearanceAt", "date")}${input("Proof file", "proof", "file", "", 'accept="image/jpeg,image/png,application/pdf"')}</div>${input("Payment date", "paymentDate", "date", dateInput())}<div class="span-2 actions" style="margin-top:8px"><button class="btn">Submit</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`, { wide: true });
    body.querySelector("[data-close-modal]").onclick = closeModal;
    const paymentForm = body.querySelector("#payment-form"); const method = paymentForm.elements.method;
    const updateMethod = () => { const cash = method.value === "cash"; body.querySelector("#cash-fields").classList.toggle("hidden", !cash); body.querySelector("#online-fields").classList.toggle("hidden", cash); };
    method.onchange = updateMethod; updateMethod();
    paymentForm.querySelectorAll("[name^='denom-']").forEach((el) => el.addEventListener("input", () => { const total = [...paymentForm.querySelectorAll("[name^='denom-']")].reduce((sum, node) => sum + Number(node.name.split("-")[1]) * Number(node.value || 0), 0); body.querySelector("#cash-total").textContent = `Total: ${money(total)}`; }));
    paymentForm.onsubmit = async (event) => {
      event.preventDefault(); try {
        const data = new FormData(paymentForm); const methodValue = data.get("method"); const payload = new FormData();
        payload.append("shopId", data.get("shopId")); payload.append("method", methodValue); payload.append("paymentDate", data.get("paymentDate")); payload.append("idempotencyKey", crypto.randomUUID()); if (data.get("expectedClearanceAt")) payload.append("expectedClearanceAt", data.get("expectedClearanceAt"));
        if (methodValue === "cash") { const dens = {}; [5000, 1000, 500, 100, 50, 20, 10].forEach((d) => dens[d] = Number(data.get(`denom-${d}`) || 0)); payload.append("denominations", JSON.stringify(dens)); }
        else { payload.append("amount", data.get("amount")); payload.append("reference", data.get("reference")); if (data.get("proof")?.size) payload.append("proof", data.get("proof")); }
        await api("/api/payments", { method: "POST", body: payload }); closeModal(); toast("Payment submitted"); renderPage();
      } catch (e) { toast(e.message, true); }
    };
  };
  main.querySelectorAll("[data-review]").forEach((button) => button.addEventListener("click", () => {
    const nextStatus = button.dataset.status;
    const label = nextStatus === "cleared" ? "Clear payment" : "Reject payment";
    const body = openModal(label, `<form id="review-pay-form">${input("Note (optional)", "notes", "text", "", 'maxlength="500"')}<div class="actions" style="margin-top:12px"><button class="btn${nextStatus === "rejected" ? " danger" : ""}">${label}</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#review-pay-form").onsubmit = async (event) => {
      event.preventDefault();
      const notes = new FormData(event.currentTarget).get("notes") || "";
      try { await api(`/api/payments/${button.dataset.review}/review`, { method: "PATCH", body: { status: nextStatus, notes } }); closeModal(); toast(nextStatus === "cleared" ? "Payment cleared" : "Payment rejected"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-edit-payment]").forEach((button) => button.addEventListener("click", () => {
    const p = payments.find((x) => x.id === button.dataset.editPayment); if (!p) return;
    const pDate = p.paymentDate ? dateInput(new Date(p.paymentDate)) : dateInput();
    const expDate = p.expectedClearanceAt ? dateInput(new Date(p.expectedClearanceAt)) : "";
    const body = openModal(`Edit payment · ${p.shop.name}`, `<form id="edit-pay-form" class="form-grid">${select("Method", "method", methodOptions(p.method), true)}${input("Amount (Rs)", "amount", "number", p.amount, 'min="0.01" step="0.01" required')}${input("Reference", "reference", "text", p.reference || "")}${input("Payment date", "paymentDate", "date", pDate, "required")}${input("Expected clearance", "expectedClearanceAt", "date", expDate)}<div class="span-2 actions" style="margin-top:8px"><button class="btn">Save</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#edit-pay-form").onsubmit = async (event) => {
      event.preventDefault();
      const payload = Object.fromEntries(new FormData(event.currentTarget));
      if (!payload.expectedClearanceAt) payload.expectedClearanceAt = null;
      try { await api(`/api/payments/${p.id}`, { method: "PATCH", body: payload }); closeModal(); toast("Payment updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-delete-payment]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Delete this payment?\nCleared payments will be reversed from the ledger.")) return;
    try { const res = await api(`/api/payments/${button.dataset.deletePayment}`, { method: "DELETE" }); toast(res.message || "Deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
}

async function showHistory(main) {
  const [{ invoices }, dsrsRes] = await Promise.all([api("/api/invoices"), isManager() ? api("/api/import-dsrs") : Promise.resolve({ dsrs: [] })]);
  const dsrs = dsrsRes.dsrs || [];
  const rows = invoices.map((invoice) => `<tr><td class="mono"><strong>${esc(invoice.invoiceNo)}</strong></td><td>${dateText(invoice.postedAt)}</td><td>${esc(invoice.shop.name)}</td><td>${esc(invoice.dsr?.name || "—")}</td><td class="num">${invoice.items.length}</td><td class="num">${money(invoice.grossAmount)}</td><td class="num">${Number(invoice.taxPercent || 0).toFixed(2)}% · ${money(invoice.taxAmount)}</td><td class="num">${money(invoice.discountAmount)}</td><td class="num"><strong>${money(invoice.netAmount)}</strong></td><td><div class="actions"><a class="btn secondary small" href="/api/invoices/${encodeURIComponent(invoice.id)}/pdf" target="_blank" rel="noopener">PDF</a>${isManager() ? `<button class="btn secondary small" data-edit-inv="${esc(invoice.id)}">Edit</button><button class="btn danger small" data-delete-inv="${esc(invoice.id)}" data-inv-no="${esc(invoice.invoiceNo)}">Delete</button>` : ""}</div></td></tr>`);
  const toolbar = `<div class="toolbar"><input type="search" id="history-search" class="search-input" placeholder="Search invoice, shop, DSR…"></div>`;
  main.innerHTML = `${pageHead("Bill history", `${invoices.length} invoices`, toolbar)}<div id="history-table-wrap">${panel("Invoices", table(["Invoice", "Date", "Shop", "DSR", "Lines", "Gross", "Tax", "Discount", "Net", "Actions"], rows, "No invoices yet."))}</div>`;
  bindSearch("history-search", document.getElementById("history-table-wrap"));
  main.querySelectorAll("[data-edit-inv]").forEach((button) => button.addEventListener("click", () => {
    const inv = invoices.find((i) => i.id === button.dataset.editInv); if (!inv) return;
    const dsrOpts = `<option value="">Unassigned</option>${dsrs.map((d) => `<option value="${esc(d.id)}" ${inv.dsrId === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("")}`;
    const postedDate = inv.postedAt ? dateInput(new Date(inv.postedAt)) : dateInput();
    const body = openModal(`Edit ${inv.invoiceNo}`, `<form id="edit-inv-form" class="form-grid">${input("Date", "postedAt", "date", postedDate, "required")}<div class="field"><label for="inv-dsr">DSR</label><select id="inv-dsr" name="dsrId">${dsrOpts}</select></div><div class="field span-2"><label for="inv-notes">Notes</label><input id="inv-notes" name="notes" maxlength="500" value="${esc(inv.notes || "")}"></div><div class="span-2 actions" style="margin-top:8px"><button class="btn">Save</button><button type="button" class="btn secondary" data-close-modal>Cancel</button></div></form>`);
    body.querySelector("[data-close-modal]").onclick = closeModal;
    body.querySelector("#edit-inv-form").onsubmit = async (event) => {
      event.preventDefault();
      const payload = Object.fromEntries(new FormData(event.currentTarget));
      if (!payload.dsrId) payload.dsrId = null;
      try { await api(`/api/invoices/${inv.id}`, { method: "PATCH", body: payload }); closeModal(); toast("Invoice updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-delete-inv]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete "${button.dataset.invNo}"?\nIts ledger entry will be reversed.`)) return;
    try { const res = await api(`/api/invoices/${button.dataset.deleteInv}`, { method: "DELETE" }); toast(res.message || "Deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
}

async function showReports(main) {
  const today = dateInput();
  const weekAgo = shiftDateStr(today, -6);
  const monthStart = `${today.slice(0, 8)}01`;
  const [shopsData, productsData, dsrsData] = await Promise.all([
    api("/api/shops"),
    api("/api/products"),
    api("/api/import-dsrs"),
  ]);
  const shops = `<option value="">All shops</option>${shopsData.shops.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}`;
  const brands = [...new Set(productsData.products.map((p) => p.brand.name))].sort();
  const brandOptions = `<option value="">All brands</option>${brands.map((brand) => `<option value="${esc(brand)}">${esc(brand)}</option>`).join("")}`;
  const dsrOptions = `<option value="">All DSRs</option>${(dsrsData.dsrs || []).map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("")}`;
  let activeView = state.reportView || "dsr";
  let currentData = null;

  main.innerHTML = `${pageHead("Reports", "DSR-wise, SKU-wise, daily, and invoice sales", `<div class="actions"><button type="button" class="btn secondary small" id="export-csv">Export CSV</button><button type="button" class="btn small" id="export-pdf">Print PDF</button></div>`)}
    <div class="panel" style="margin-bottom:16px">
      <div class="report-presets">
        <button type="button" class="preset-btn" data-preset="today">Today</button>
        <button type="button" class="preset-btn" data-preset="yesterday">Yesterday</button>
        <button type="button" class="preset-btn active" data-preset="week">Last 7 days</button>
        <button type="button" class="preset-btn" data-preset="month">This month</button>
      </div>
      <div class="report-filters" style="margin-top:10px">
        ${input("From", "report-from", "date", weekAgo)}
        ${input("To", "report-to", "date", today)}
        ${select("DSR", "report-dsr", dsrOptions)}
        ${select("Brand", "report-brand", brandOptions)}
        ${select("Shop", "report-shop", shops)}
        <button type="button" class="btn" id="load-report">Apply</button>
      </div>
    </div>
    <div id="report-kpis" class="grid kpi-grid report-kpi-grid"></div>
    <div class="report-tabs" role="tablist" aria-label="Report view">
      <button type="button" class="report-tab" data-view="dsr">DSR-wise</button>
      <button type="button" class="report-tab" data-view="sku">SKU-wise</button>
      <button type="button" class="report-tab" data-view="daily">Daily</button>
      <button type="button" class="report-tab" data-view="invoices">Invoices</button>
      <button type="button" class="report-tab" data-view="stock">Stock Sheet</button>
    </div>
    <div id="report-output"></div>`;

  const buildQuery = (withView = false) => {
    const query = new URLSearchParams({
      from: document.getElementById("report-from").value,
      to: document.getElementById("report-to").value,
    });
    const dsr = document.getElementById("report-dsr").value;
    const brand = document.getElementById("report-brand").value;
    const shop = document.getElementById("report-shop").value;
    if (dsr) query.set("dsrId", dsr);
    if (brand) query.set("brand", brand);
    if (shop) query.set("shopId", shop);
    if (withView) query.set("view", activeView);
    return query;
  };

  const sumNum = (rows, key) => rows.reduce((t, r) => t + Number(r[key] || 0), 0);
  const sumInt = (rows, key) => rows.reduce((t, r) => t + Number(r[key] || 0), 0);

  const renderView = () => {
    state.reportView = activeView;
    main.querySelectorAll(".report-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === activeView));
    const out = document.getElementById("report-output");
    if (!currentData) return;
    const s = currentData.summary;
    const rangeLabel = currentData.from === currentData.to ? currentData.from : `${currentData.from} to ${currentData.to}`;
    const wrapWithFoot = (headers, rows, footHtml, empty) => `<div class="scroll-table"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td class="empty" colspan="${headers.length}">${esc(empty)}</td></tr>`}</tbody>${rows.length ? `<tfoot>${footHtml}</tfoot>` : ""}</table></div>`;

    if (activeView === "dsr") {
      const rows = currentData.byDsr.map((r) => `<tr>
        <td><strong>${esc(r.dsrName)}</strong></td>
        <td class="num">${r.pickListCount}</td>
        <td class="num">${r.invoiceCount}</td>
        <td class="num">${money(r.billed)}</td>
        <td class="num">${Number(r.returned) > 0 ? `<span style="color:var(--red)">- ${money(r.returned)}</span>` : "—"}</td>
        <td class="num"><strong>${money(r.netSale)}</strong></td>
        <td class="num"><span style="color:var(--green)">${money(r.received)}</span></td>
        <td class="num"><span style="color:${Number(r.pending) > 0 ? "var(--amber)" : "var(--muted)"}">${money(r.pending)}</span></td>
      </tr>`);
      const foot = `<tr><td><strong>Total</strong></td><td class="num"><strong>${sumInt(currentData.byDsr, "pickListCount")}</strong></td><td class="num"><strong>${sumInt(currentData.byDsr, "invoiceCount")}</strong></td><td class="num"><strong>${money(s.billed)}</strong></td><td class="num"><strong>${money(s.returned)}</strong></td><td class="num"><strong>${money(s.netSale)}</strong></td><td class="num"><strong>${money(s.received)}</strong></td><td class="num"><strong>${money(s.pending)}</strong></td></tr>`;
      out.innerHTML = panel(`DSR-wise Sales · ${rangeLabel}`, wrapWithFoot(["DSR", "Pick Lists", "Invoices", "Billed", "Returns", "Net Sale", "Received", "Pending"], rows, foot, "No sales found for this range."));
      return;
    }

    if (activeView === "sku") {
      const skuRows = currentData.bySku;
      const rows = skuRows.map((r) => `<tr>
        <td class="mono">${esc(r.sku)}</td>
        <td>${esc(r.brand)}</td>
        <td><strong>${esc(r.productName)}</strong></td>
        <td class="num">${r.dispatchedQty}</td>
        <td class="num">${r.returnedQty > 0 ? `<span style="color:var(--red)">${r.returnedQty}</span>` : "—"}</td>
        <td class="num"><strong>${r.netQty}</strong></td>
        <td class="num">${money(r.netRate)}</td>
        <td class="num">${money(r.billedAmount)}</td>
        <td class="num">${Number(r.returnedAmount) > 0 ? `<span style="color:var(--red)">- ${money(r.returnedAmount)}</span>` : "—"}</td>
        <td class="num"><strong>${money(r.netSale)}</strong></td>
      </tr>`);
      const foot = `<tr><td colspan="3"><strong>Total (${skuRows.length} SKUs)</strong></td><td class="num"><strong>${sumInt(skuRows, "dispatchedQty")}</strong></td><td class="num"><strong>${sumInt(skuRows, "returnedQty")}</strong></td><td class="num"><strong>${sumInt(skuRows, "netQty")}</strong></td><td class="num">—</td><td class="num"><strong>${money(sumNum(skuRows, "billedAmount"))}</strong></td><td class="num"><strong>${money(sumNum(skuRows, "returnedAmount"))}</strong></td><td class="num"><strong>${money(sumNum(skuRows, "netSale"))}</strong></td></tr>`;
      out.innerHTML = `<div id="rep-sku-wrap">${panel(`SKU-wise Sales · ${rangeLabel}`, `<div class="table-toolbar"><input type="search" id="rep-sku-search" class="search-input" placeholder="Search SKU, brand, product…"></div>${wrapWithFoot(["SKU", "Brand", "Product", "Qty Out", "Returned", "Net Qty", "Net PC", "Billed", "Returns", "Net Sale"], rows, foot, "No SKU activity found for this range. (Note: deleted pick list imports don't have SKU rows.)")}`)}</div>`;
      bindSearch("rep-sku-search", document.getElementById("rep-sku-wrap"));
      return;
    }

    if (activeView === "stock") {
      const sheet = currentData.stockSheet || [];
      const ss = currentData.stockSummary || {};
      const rows = sheet.map((r) => `<tr>
        <td><strong>${esc(r.name)}</strong><div class="muted" style="font-size:11px"><span class="mono">${esc(r.sku)}</span> · ${esc(r.brand)}</div></td>
        <td class="num">${Number(r.openingQty || 0).toLocaleString("en-PK")}</td>
        <td class="num">${r.receivedCompany > 0 ? `<span class="inv-delta-pos">+${r.receivedCompany.toLocaleString("en-PK")}</span>` : "—"}</td>
        <td class="num">${r.transferOut > 0 ? `<span style="color:var(--amber)">${r.transferOut.toLocaleString("en-PK")}</span>` : "—"}</td>
        <td class="num">${r.saleQty > 0 ? `<span class="inv-delta-neg">${r.saleQty.toLocaleString("en-PK")}</span>` : "—"}</td>
        <td class="num"><strong>${Number(r.closingQty || 0).toLocaleString("en-PK")}</strong></td>
        <td class="num"><strong>${Number(r.closingCartons || 0).toLocaleString("en-PK")}</strong></td>
        <td class="num">${Number(r.tons || 0) > 0 ? Number(r.tons).toFixed(2) : "—"}</td>
        <td class="num"><strong>${money(r.stockValue)}</strong></td>
      </tr>`);
      const foot = `<tr><td><strong>Total (${ss.skuCount || sheet.length} SKUs)</strong></td><td class="num"><strong>${Number(ss.totalOpening || 0).toLocaleString("en-PK")}</strong></td><td class="num"><strong>${Number(ss.totalReceived || 0).toLocaleString("en-PK")}</strong></td><td class="num"><strong>${Number(ss.totalTransfer || 0).toLocaleString("en-PK")}</strong></td><td class="num"><strong>${Number(ss.totalSale || 0).toLocaleString("en-PK")}</strong></td><td class="num"><strong>${Number(ss.totalClosing || 0).toLocaleString("en-PK")}</strong></td><td class="num"><strong>${Number(ss.totalCartons || 0).toLocaleString("en-PK")}</strong></td><td class="num"><strong>${esc(ss.totalTons || "0.00")}</strong></td><td class="num"><strong>${money(ss.totalValue)}</strong></td></tr>`;
      out.innerHTML = `<div id="rep-stock-wrap">${panel(`Stock Sheet · ${rangeLabel}`, `<div class="table-toolbar"><input type="search" id="rep-stock-search" class="search-input" placeholder="Search SKU, brand, product…"></div>${wrapWithFoot(["SKU Description", "Opening (PC)", "Received Co.", "Transfer Out", "Sale (PC)", "Closing (PC)", "Closing (CS)", "Tons", "Value"], rows, foot, "No stock items found.")}`)}</div>`;
      bindSearch("rep-stock-search", document.getElementById("rep-stock-wrap"));
      return;
    }

    if (activeView === "daily") {
      const rows = currentData.byDate.map((r) => `<tr>
        <td class="mono"><strong>${esc(r.date)}</strong></td>
        <td class="num">${r.pickListCount}</td>
        <td class="num">${r.invoiceCount}</td>
        <td class="num">${money(r.billed)}</td>
        <td class="num">${Number(r.returned) > 0 ? `<span style="color:var(--red)">- ${money(r.returned)}</span>` : "—"}</td>
        <td class="num"><strong>${money(r.netSale)}</strong></td>
        <td class="num"><span style="color:var(--green)">${money(r.received)}</span></td>
        <td class="num"><span style="color:${Number(r.pending) > 0 ? "var(--amber)" : "var(--muted)"}">${money(r.pending)}</span></td>
      </tr>`);
      const foot = `<tr><td><strong>Total (${currentData.byDate.length} days)</strong></td><td class="num"><strong>${sumInt(currentData.byDate, "pickListCount")}</strong></td><td class="num"><strong>${sumInt(currentData.byDate, "invoiceCount")}</strong></td><td class="num"><strong>${money(s.billed)}</strong></td><td class="num"><strong>${money(s.returned)}</strong></td><td class="num"><strong>${money(s.netSale)}</strong></td><td class="num"><strong>${money(s.received)}</strong></td><td class="num"><strong>${money(s.pending)}</strong></td></tr>`;
      out.innerHTML = panel(`Daily Sales · ${rangeLabel}`, wrapWithFoot(["Date", "Pick Lists", "Invoices", "Billed", "Returns", "Net Sale", "Received", "Pending"], rows, foot, "No daily activity found for this range."));
      return;
    }

    const invRows = currentData.invoices.map((i) => `<tr>
      <td class="mono"><strong>${esc(i.invoiceNo)}</strong></td>
      <td class="mono">${esc(i.date)}</td>
      <td>${esc(i.shop)}</td>
      <td>${esc(i.dsr)}</td>
      <td>${statusBadge(i.source === "Pick list" ? "picklist" : "cleared", i.source)}</td>
      <td class="num">${money(i.billed)}</td>
      <td class="num">${Number(i.returned) > 0 ? `<span style="color:var(--red)">- ${money(i.returned)}</span>` : "—"}</td>
      <td class="num"><strong>${money(i.netSale)}</strong></td>
      <td class="num"><span style="color:var(--green)">${money(i.received)}</span></td>
      <td class="num"><span style="color:${Number(i.pending) > 0 ? "var(--amber)" : "var(--muted)"}">${money(i.pending)}</span></td>
    </tr>`);
    const invFoot = `<tr><td colspan="5"><strong>Total (${currentData.invoices.length} invoices)</strong></td><td class="num"><strong>${money(s.billed)}</strong></td><td class="num"><strong>${money(s.returned)}</strong></td><td class="num"><strong>${money(s.netSale)}</strong></td><td class="num"><strong>${money(s.received)}</strong></td><td class="num"><strong>${money(s.pending)}</strong></td></tr>`;
    out.innerHTML = `<div id="rep-inv-wrap">${panel(`Invoices · ${rangeLabel}`, `<div class="table-toolbar"><input type="search" id="rep-inv-search" class="search-input" placeholder="Search invoice, shop, DSR…"></div>${wrapWithFoot(["Invoice", "Date", "Shop", "DSR", "Source", "Billed", "Returns", "Net Sale", "Received", "Pending"], invRows, invFoot, "No invoices found for this range.")}`)}</div>`;
    bindSearch("rep-inv-search", document.getElementById("rep-inv-wrap"));
  };

  const loadData = async () => {
    const out = document.getElementById("report-output");
    out.innerHTML = `<div class="panel"><p class="subtle">Loading report…</p></div>`;
    try {
      currentData = await api(`/api/reports/overview?${buildQuery(false)}`);
      const s = currentData.summary;
      document.getElementById("report-kpis").innerHTML = `
        <div class="kpi"><div class="kpi-label">Billed</div><div class="kpi-value mono">${money(s.billed)}</div><div class="kpi-foot">${s.pickListCount} pick lists · ${s.invoiceCount} invoices</div></div>
        <div class="kpi"><div class="kpi-label">Returns</div><div class="kpi-value mono" style="color:${Number(s.returned) > 0 ? "var(--red)" : ""}">${money(s.returned)}</div><div class="kpi-foot">Approved returns</div></div>
        <div class="kpi"><div class="kpi-label">Net Sale</div><div class="kpi-value mono">${money(s.netSale)}</div><div class="kpi-foot">Billed minus returns</div></div>
        <div class="kpi"><div class="kpi-label">Received</div><div class="kpi-value mono" style="color:var(--green)">${money(s.received)}</div><div class="kpi-foot">Cleared collections</div></div>
        <div class="kpi"><div class="kpi-label">Pending</div><div class="kpi-value mono" style="color:${Number(s.pending) > 0 ? "var(--amber)" : ""}">${money(s.pending)}</div><div class="kpi-foot">Remaining due</div></div>`;
      renderView();
    } catch (e) {
      out.innerHTML = `<div class="panel"><p class="subtle" style="color:var(--red)">${esc(e.message)}</p></div>`;
      toast(e.message, true);
    }
  };

  main.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.onclick = () => {
      main.querySelectorAll(".preset-btn").forEach((b) => b.classList.toggle("active", b === btn));
      const p = btn.dataset.preset;
      const fromEl = document.getElementById("report-from");
      const toEl = document.getElementById("report-to");
      if (p === "today") { fromEl.value = today; toEl.value = today; }
      else if (p === "yesterday") { const y = shiftDateStr(today, -1); fromEl.value = y; toEl.value = y; }
      else if (p === "week") { fromEl.value = weekAgo; toEl.value = today; }
      else if (p === "month") { fromEl.value = monthStart; toEl.value = today; }
      loadData();
    };
  });
  main.querySelectorAll(".report-tab").forEach((btn) => {
    btn.onclick = () => { activeView = btn.dataset.view; renderView(); };
  });
  document.getElementById("load-report").onclick = loadData;
  ["report-dsr", "report-brand", "report-shop", "report-from", "report-to"].forEach((id) => {
    document.getElementById(id).onchange = loadData;
  });
  document.getElementById("export-csv").onclick = () => { window.location.href = `/api/reports/export.csv?${buildQuery(true)}`; };
  document.getElementById("export-pdf").onclick = () => { window.open(`/api/reports/export.pdf?${buildQuery(true)}`, "_blank", "noopener"); };
  await loadData();
}

function auditBadgeClass(action) {
  const a = String(action || "").toLowerCase();
  if (/(delete|deactivat|reject|cancel)/.test(a)) return "audit-bad";
  if (/(creat|finaliz|approv|clear|init)/.test(a)) return "audit-good";
  return "audit-info";
}
function formatAuditMeta(metadata) {
  if (!metadata || typeof metadata !== "object") return "—";
  const entries = Object.entries(metadata).filter(([, v]) => v !== undefined && v !== null && v !== "");
  if (!entries.length) return "—";
  return `<div class="meta-pills">${entries.map(([k, v]) => `<span class="meta-pill"><strong>${esc(k)}:</strong> ${esc(typeof v === "object" ? JSON.stringify(v) : v)}</span>`).join("")}</div>`;
}
async function showAudit(main) {
  if (!isManager()) throw new Error("Only owners and administrators can view the audit log.");
  const { logs } = await api("/api/audit");
  const entityTypes = [...new Set(logs.map((l) => l.entityType).filter(Boolean))].sort();
  const renderRows = (list) => list.map((log) => `<tr><td>${dateText(log.createdAt)} <span class="muted">${new Date(log.createdAt).toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}</span></td><td><strong>${esc(log.actor?.name || "System")}</strong></td><td><span class="status ${auditBadgeClass(log.action)}">${esc(log.action)}</span></td><td>${esc(log.entityType)}${log.entityId ? `<div class="muted mono">${esc(log.entityId.slice(0, 12))}</div>` : ""}</td><td>${formatAuditMeta(log.metadata)}</td></tr>`);
  const toolbar = `<div class="toolbar"><input type="search" id="audit-search" class="search-input" placeholder="Search actor, action…"><select id="audit-entity"><option value="">All types</option>${entityTypes.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("")}</select></div>`;
  main.innerHTML = `${pageHead("Audit log", `${logs.length} events`, toolbar)}<div id="audit-table-wrap">${panel("Activity", table(["Time", "Actor", "Action", "Record", "Details"], renderRows(logs)))}</div>`;
  const applyFilter = () => {
    const q = (document.getElementById("audit-search").value || "").trim().toLowerCase();
    const ent = document.getElementById("audit-entity").value;
    const filtered = logs.filter((log) => {
      if (ent && log.entityType !== ent) return false;
      if (!q) return true;
      const hay = `${log.actor?.name || ""} ${log.action} ${log.entityType} ${log.entityId || ""} ${JSON.stringify(log.metadata || {})}`.toLowerCase();
      return hay.includes(q);
    });
    document.getElementById("audit-table-wrap").innerHTML = panel(`Activity (${filtered.length})`, table(["Time", "Actor", "Action", "Record", "Details"], renderRows(filtered)));
  };
  document.getElementById("audit-search").addEventListener("input", applyFilter);
  document.getElementById("audit-entity").addEventListener("change", applyFilter);
}

appRoot.addEventListener("click", (event) => {
  const gotoBtn = event.target.closest("[data-goto]");
  if (gotoBtn && !gotoBtn.matches("[data-page]")) {
    event.preventDefault();
    navigate(gotoBtn.dataset.goto);
  }
});
async function init() {
  try {
    const me = await api("/api/me");
    state.user = me.user;
    state.csrf = me.csrfToken || "";
    const route = parseRoute();
    state.page = route.page;
    state.profileId = route.profileId;
    await renderShell();
  } catch {
    try { await getCsrf(); const setup = await api("/api/setup/status"); renderLogin(setup.setupRequired); }
    catch (error) { appRoot.innerHTML = `<div class="login-wrap"><div class="login-card-wrap" style="grid-column:1/-1"><div class="card"><span class="brand-mark">!</span><h2>ScanBill could not connect</h2><p class="subtle">The app or database is not ready yet. Refresh this page once deployment is healthy.</p><p class="notice error">${esc(error.message)}</p></div></div></div>`; }
  }
}
init();


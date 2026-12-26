const appRoot = document.getElementById("app");
const VALID_PAGES = new Set(["dashboard", "shops", "staff", "products", "bill", "scan", "orders", "returns", "collections", "history", "reports", "audit", "profile"]);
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
const nav = [
  ["dashboard", "⌂", "Overview", "All"], ["shops", "▦", "Shops", "All"], ["staff", "♙", "Staff", "Manage"],
  ["products", "◈", "Rate book", "Manage"], ["bill", "＋", "Create bill", "Work"], ["scan", "▤", "Scan & bill", "Work"],
  ["orders", "☷", "Orders", "Work"], ["returns", "↩", "Returns", "Work"], ["collections", "◉", "Collections", "Work"], ["history", "▱", "Bill history", "Work"],
  ["reports", "▥", "Reports", "Insights"], ["audit", "◷", "Audit log", "Insights"],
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
function pageHead(title, description, right = "") { return `<header class="page-head"><div><div class="eyebrow">ScanBill Studio</div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${right}</header>`; }
function panel(title, content, subtitle = "") { return `<section class="panel"><div class="panel-head"><div><h2>${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ""}</div></div>${content}</section>`; }
function statusBadge(value) { return `<span class="status ${esc(String(value).toLowerCase())}">${esc(String(value).replaceAll("_", " "))}</span>`; }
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
      <button type="button" class="icon-btn" id="sidebar-toggle" title="Toggle sidebar" aria-label="Toggle sidebar">☰</button>
      <a class="wordmark" href="/dashboard" data-nav-link="dashboard"><span class="brand-mark">S</span> <span>ScanBill Studio</span></a>
    </div>
    <div class="user-area">
      <div class="appearance-wrap">
        <button type="button" class="icon-btn" id="appearance-btn" title="Theme & sidebar colors" aria-label="Theme and sidebar colors">🎨</button>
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
    const pages = { dashboard: showDashboard, shops: showShops, staff: showStaff, products: showProducts, bill: showBill, scan: showScan, orders: showOrders, returns: showReturns, collections: showCollections, history: showHistory, reports: showReports, audit: showAudit, profile: showProfile };
    await (pages[state.page] || showDashboard)(main);
  } catch (error) { main.innerHTML = `${pageHead("Something went wrong", "The page could not be loaded.")}<div class="notice error">${esc(error.message)}</div>`; }
}

async function showDashboard(main) {
  const to = state.dashboardRange?.to || dateInput(); const from = state.dashboardRange?.from || dateInput(new Date(Date.now() - 6 * 86400000));
  const query = new URLSearchParams({ from, to });
  const [data, performance] = await Promise.all([api(`/api/dashboard?${query}`), isManager() ? api(`/api/dashboard/performance?${query}`) : Promise.resolve(null)]);
  const right = `<div class="toolbar"><input id="dash-from" type="date" value="${from}"><input id="dash-to" type="date" value="${to}"><button class="btn secondary small" id="dash-refresh">Update</button></div>`;
  const performancePanels = performance ? `<div style="height:16px"></div><div class="grid two-col">${panel("DSR and order booker performance", table(["Role", "Staff member", "Invoices", "Sales"], performance.staff.map((row) => `<tr><td>${esc(row.role)}</td><td>${esc(row.name)}</td><td>${row.invoices}</td><td>${money(row.sales)}</td></tr>`)))}${panel("Brand sales", table(["Brand", "Sales"], performance.brands.map((row) => `<tr><td>${esc(row.brand)}</td><td>${money(row.sales)}</td></tr>`)))}${panel("Shop outstanding balances", table(["Shop", "Outstanding"], performance.shops.map((row) => `<tr><td>${esc(row.name)}</td><td>${money(row.outstanding)}</td></tr>`)))}</div>` : "";
  main.innerHTML = `${pageHead("Distributor overview", "A live view of posted sales, orders, collections and balances.", right)}<div class="grid kpi-grid">${[
    ["Net sales", money(data.totalSales), `${data.invoiceCount} posted invoices`], ["Orders booked", money(data.bookedOrderValue), `${Object.values(data.orders).reduce((n, x) => n + x.count, 0)} orders`],
    ["Verified collections", money(data.cashAndOnlineCollected), "Cleared cash and online payments"], ["Outstanding", money(data.totalOutstanding), `${data.shopCount} active shops`],
  ].map(([label, value, foot]) => `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value mono">${esc(value)}</div><div class="kpi-foot">${esc(foot)}</div></div>`).join("")}</div><div class="grid two-col">${panel("Order status", `<div class="pill-row">${Object.entries(data.orders).map(([key, value]) => `<span class="pill">${esc(key)} · ${value.count} · ${money(value.bookedValue)}</span>`).join("") || "No orders in this date range."}</div>`, "Booked order value is separate from invoiced sales.")}${panel("Payments to review", `<div class="kpi-value">${data.unverifiedPayments.count}</div><p class="subtle">${money(data.unverifiedPayments.amount)} pending or under review. These do not reduce shop balances until cleared.</p><button class="btn secondary small" data-goto="collections">Review collections</button>`)}</div>${performancePanels}<div style="height:16px"></div>${panel("Quick actions", `<div class="actions"><button class="btn" data-goto="bill">Create a bill</button><button class="btn secondary" data-goto="scan">Import a document</button><button class="btn secondary" data-goto="collections">Record collection</button></div>`)}`;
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
  const rows = data.shops.map((shop) => `<tr><td><strong>${esc(shop.name)}</strong><div class="muted">${esc(shop.phone || "No phone")}${shop.territory ? ` · ${esc(shop.territory)}` : ""}</div></td><td>${esc(shop.assignedDsr?.name || "—")}</td><td>${esc(shop.orderBooker?.name || "—")}</td><td class="num">${money(shop.creditLimit)}</td><td class="num"><strong>${money(shop.currentOutstanding)}</strong></td><td>${statusBadge(shop.active ? "active" : "cancelled").replace("cancelled", "Inactive")}</td><td><div class="actions"><button class="btn secondary small" data-ledger="${esc(shop.id)}">Ledger</button>${isManager() ? `<button class="btn secondary small" data-edit-shop="${esc(shop.id)}">Edit</button><button class="btn danger small" data-delete-shop="${esc(shop.id)}" data-shop-name="${esc(shop.name)}">Delete</button>` : ""}<button class="btn secondary small" data-schemes="${esc(shop.id)}">Schemes</button></div></td></tr>`);
  const form = `<form id="shop-form" class="form-grid">${input("Shop name", "name", "text", "", "required")}${input("Owner / contact", "ownerName")}${input("Phone", "phone", "tel")}${input("Territory", "territory")}${input("Credit limit (Rs)", "creditLimit", "number", "0", "min=\"0\" step=\"0.01\"")}${input("Opening balance (Rs)", "openingBalance", "number", "0", "step=\"0.01\"")}${input("Address", "address")}${isManager() ? `<div class="field"><label>Assigned DSR</label><select name="assignedDsrId">${assigneeOptions(dsrs)}</select></div><div class="field"><label>Order Booker</label><select name="orderBookerId">${assigneeOptions(bookers)}</select></div>` : ""}<div class="span-2"><button class="btn" type="submit">Add shop</button></div></form>`;
  const right = `<input type="search" id="shop-search" class="search-input" placeholder="Search shops, DSR, territory…">`;
  main.innerHTML = `${pageHead("Shops & credit", "Assignments, credit limits and balances from posted ledger entries.", right)}<div id="shop-ledger"></div><div class="grid two-col" style="margin-top:16px"><div id="shop-table-wrap">${panel("Shop directory", table(["Shop", "DSR", "Order Booker", "Credit limit", "Outstanding", "Status", "Actions"], rows), "Pending payment proofs do not affect the outstanding balance.")}</div>${panel("Add a shop", form)}</div>`;
  bindSearch("shop-search", document.getElementById("shop-table-wrap"));
  document.getElementById("shop-form").onsubmit = async (event) => { event.preventDefault(); try { const body = Object.fromEntries(new FormData(event.currentTarget)); await api("/api/shops", { method: "POST", body }); toast("Shop created"); renderPage(); } catch (e) { toast(e.message, true); } };
  const target = document.getElementById("shop-ledger");
  main.querySelectorAll("[data-ledger]").forEach((button) => button.addEventListener("click", async () => {
    try {
      const detail = await api(`/api/shops/${button.dataset.ledger}`);
      const history = table(["Date", "Description", "Debit", "Credit"], detail.ledger.map((row) => `<tr><td>${dateText(row.occurredAt)}</td><td>${esc(row.description)}</td><td class="num">${money(row.debit)}</td><td class="num">${money(row.credit)}</td></tr>`));
      const content = `<div class="pill-row"><span class="pill">Purchases ${money(detail.totals.purchases)}</span><span class="pill">Approved returns ${money(detail.totals.returns)}</span><span class="pill">Verified payments ${money(detail.totals.verifiedPayments)}</span></div><div style="height:12px"></div>${history}`;
      target.innerHTML = panel(`${esc(detail.shop.name)} · ${money(detail.currentOutstanding)} outstanding`, content);
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-edit-shop]").forEach((button) => button.addEventListener("click", async () => {
    try {
      const detail = await api(`/api/shops/${button.dataset.editShop}`); const shop = detail.shop;
      const editForm = `<form id="edit-shop-form" class="form-grid">${input("Shop name", "name", "text", shop.name)}${input("Owner / contact", "ownerName", "text", shop.ownerName || "")}${input("Phone", "phone", "tel", shop.phone || "")}${input("Territory", "territory", "text", shop.territory || "")}${input("Credit limit (Rs)", "creditLimit", "number", shop.creditLimit, "min=\"0\" step=\"0.01\"")}${input("Address", "address", "text", shop.address || "")}<div class="field"><label>Assigned DSR</label><select name="assignedDsrId">${assigneeOptions(dsrs, shop.assignedDsrId)}</select></div><div class="field"><label>Order Booker</label><select name="orderBookerId">${assigneeOptions(bookers, shop.orderBookerId)}</select></div><label class="checkbox-row span-2"><input type="checkbox" name="active" ${shop.active ? "checked" : ""}> Active shop</label><div class="span-2 actions"><button class="btn">Save shop</button><button type="button" class="btn secondary" id="cancel-edit-shop">Cancel</button></div></form>`;
      target.innerHTML = panel(`Edit ${esc(shop.name)}`, editForm);
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      document.getElementById("cancel-edit-shop").onclick = () => target.innerHTML = "";
      document.getElementById("edit-shop-form").onsubmit = async (event) => {
        event.preventDefault(); const values = Object.fromEntries(new FormData(event.currentTarget)); values.active = event.currentTarget.elements.active.checked;
        try { await api(`/api/shops/${shop.id}`, { method: "PATCH", body: values }); toast("Shop updated"); renderPage(); } catch (e) { toast(e.message, true); }
      };
    } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-delete-shop]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete shop "${button.dataset.shopName}"?\n\nIf it has invoices or payments, it will be archived (marked inactive) instead.`)) return;
    try { const res = await api(`/api/shops/${button.dataset.deleteShop}`, { method: "DELETE" }); toast(res.message || "Shop deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-schemes]").forEach((button) => button.addEventListener("click", async () => {
    try {
      const result = await api(`/api/schemes?shopId=${encodeURIComponent(button.dataset.schemes)}`);
      const controls = result.schemes.map((scheme) => `<label class="checkbox-row"><input type="checkbox" data-scheme-id="${esc(scheme.id)}" ${scheme.enabledForShop ? "checked" : ""}> ${esc(scheme.name)}</label>`).join("");
      target.innerHTML = panel("Shop scheme settings", controls || "No active schemes have been configured.");
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      target.querySelectorAll("[data-scheme-id]").forEach((toggle) => toggle.addEventListener("change", async () => {
        try { await api(`/api/shops/${button.dataset.schemes}/schemes/${toggle.dataset.schemeId}`, { method: "PUT", body: { enabled: toggle.checked } }); toast("Shop scheme setting saved"); }
        catch (e) { toggle.checked = !toggle.checked; toast(e.message, true); }
      }));
    } catch (e) { toast(e.message, true); }
  }));
}

async function showStaff(main) {
  if (!isManager()) throw new Error("Only an owner or administrator can manage staff.");
  const data = await api("/api/users");
  const rows = data.users.map((user) => `<tr><td><strong>${esc(user.name)}</strong><div class="muted">${esc(user.email)}</div></td><td>${esc(user.employeeCode || "—")}</td><td>${esc(user.phone || "—")}</td><td>${esc(user.role.replaceAll("_", " "))}<div class="muted">${esc(user.dsrProfile?.territory || user.orderBooker?.territory || "")}</div></td><td>${statusBadge(user.active ? "cleared" : "rejected").replace("cleared", "Active").replace("rejected", "Inactive")}</td><td><div class="actions"><a class="btn secondary small" href="${routeHref("profile", user.id)}" data-profile="${esc(user.id)}">Profile</a><button class="btn secondary small" data-edit-user="${esc(user.id)}">Edit</button><button class="btn secondary small" data-toggle-user="${esc(user.id)}" data-active="${user.active}">${user.active ? "Deactivate" : "Activate"}</button><button class="btn danger small" data-delete-user="${esc(user.id)}" data-user-name="${esc(user.name)}">Delete</button></div></td></tr>`);
  const roleOptions = `<option value="dsr">DSR / Sales representative</option><option value="order_booker">Order Booker</option><option value="cashier">Cashier / collection operator</option><option value="admin">Administrator</option>`;
  main.innerHTML = `${pageHead("Staff profiles", "Manage staff access, territories and employee codes.", `<input type="search" id="staff-search" class="search-input" placeholder="Search staff, role, territory…">`)}<div id="staff-edit-wrap"></div><div id="staff-table-wrap">${panel("Team members", table(["Staff member", "Code", "Phone", "Role", "Status", "Actions"], rows))}</div><div style="height:16px"></div>${panel("Create staff account", `<form id="staff-form" class="form-grid">${input("Full name", "name", "text", "", "required")}${input("Email", "email", "email", "", "required")}${input("Phone", "phone", "tel")}${input("Employee code", "employeeCode")}${select("Role", "role", roleOptions, true)}${input("Territory (DSR / booker)", "territory")}${input("Initial password (12+ characters)", "password", "password", "", "required minlength=\"12\"")}<div class="span-2"><button class="btn" type="submit">Create account</button></div></form>`)}`;
  bindSearch("staff-search", document.getElementById("staff-table-wrap"));
  document.getElementById("staff-form").onsubmit = async (event) => { event.preventDefault(); try { const body = Object.fromEntries(new FormData(event.currentTarget)); await api("/api/users", { method: "POST", body }); toast("Staff account created"); renderPage(); } catch (e) { toast(e.message, true); } };
  main.querySelectorAll("[data-edit-user]").forEach((button) => button.addEventListener("click", () => {
    const user = data.users.find((u) => u.id === button.dataset.editUser); if (!user) return;
    const territory = user.dsrProfile?.territory || user.orderBooker?.territory || "";
    const wrap = document.getElementById("staff-edit-wrap");
    wrap.innerHTML = `<div style="margin-bottom:16px">${panel(`Edit ${esc(user.name)}`, `<form id="edit-staff-form" class="form-grid">${input("Full name", "name", "text", user.name, "required")}${input("Phone", "phone", "tel", user.phone || "")}${input("Employee code", "employeeCode", "text", user.employeeCode || "")}${input("Territory", "territory", "text", territory)}<label class="checkbox-row span-2"><input type="checkbox" name="active" ${user.active ? "checked" : ""}> Active account</label><div class="span-2 actions"><button class="btn">Save changes</button><button type="button" class="btn secondary" id="cancel-edit-staff">Cancel</button></div></form>`)}</div>`;
    wrap.scrollIntoView({ behavior: "smooth", block: "start" });
    document.getElementById("cancel-edit-staff").onclick = () => wrap.innerHTML = "";
    document.getElementById("edit-staff-form").onsubmit = async (event) => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(event.currentTarget));
      body.active = event.currentTarget.elements.active.checked;
      try { await api(`/api/users/${user.id}`, { method: "PATCH", body }); toast("Staff profile updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-toggle-user]").forEach((button) => button.addEventListener("click", async () => { const active = button.dataset.active !== "true"; try { await api(`/api/users/${button.dataset.toggleUser}`, { method: "PATCH", body: { active } }); toast(active ? "Account activated" : "Account deactivated"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-delete-user]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete staff member "${button.dataset.userName}"?\n\nIf they have linked records, the account will be deactivated instead.`)) return;
    try { const res = await api(`/api/users/${button.dataset.deleteUser}`, { method: "DELETE" }); toast(res.message || "Staff account removed"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-profile]").forEach((link) => link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1) return;
    event.preventDefault();
    navigate("profile", { profileId: link.dataset.profile });
  }));
}

async function showProducts(main) {
  const [{ products }, { schemes }] = await Promise.all([api("/api/products"), api("/api/schemes")]);
  const rows = products.map((product) => `<tr><td><strong>${esc(product.brand.name)}</strong></td><td>${esc(product.name)}</td><td>${esc(product.sku)}</td><td class="num">${product.piecesPerCarton}</td><td class="num">${money(product.rates[0]?.pieceRate)}</td><td class="num">${money(product.rates[0]?.cartonRate)}</td><td>${dateText(product.rates[0]?.effectiveAt)}</td><td>${statusBadge(product.active ? "cleared" : "rejected").replace("cleared", "Active").replace("rejected", "Inactive")}</td><td><div class="actions">${isManager() ? `<button class="btn secondary small" data-edit-product="${esc(product.id)}">Edit / Rates</button><button class="btn danger small" data-delete-product="${esc(product.id)}" data-product-name="${esc(product.name)}">Delete</button>` : ""}</div></td></tr>`);
  const schemeRows = schemes.map((scheme) => `<tr><td><strong>${esc(scheme.name)}</strong></td><td>${scheme.products.map((row) => `${esc(row.product.name)} · ${row.freePieces} free · ${row.discountPercent}%`).join("; ")}</td><td>${statusBadge(scheme.active ? "cleared" : "rejected").replace("cleared", "Active").replace("rejected", "Inactive")}</td><td>${isManager() ? `<button class="btn danger small" data-delete-scheme="${esc(scheme.id)}" data-scheme-name="${esc(scheme.name)}">Delete</button>` : ""}</td></tr>`);
  const form = `<form id="product-form" class="form-grid">${input("Brand", "brand", "text", "", "required")}${input("Product name", "name", "text", "", "required")}${input("SKU", "sku", "text", "", "required")}${input("Pieces per carton", "piecesPerCarton", "number", "1", "min=\"1\" required")}${input("Piece rate (Rs)", "pieceRate", "number", "0", "min=\"0\" step=\"0.0001\" required")}${input("Carton rate (Rs)", "cartonRate", "number", "0", "min=\"0\" step=\"0.01\"")}${input("Rate effective date", "effectiveAt", "date", dateInput())}<div class="span-2"><button class="btn" type="submit">Add to rate book</button></div></form>`;
  const schemeForm = `<form id="scheme-form" class="form-grid">${input("Scheme name", "name", "text", "", "required")}${select("Product", "productId", `<option value="">Choose product…</option>${products.map((p) => `<option value="${esc(p.id)}">${esc(p.brand.name)} · ${esc(p.name)}</option>`).join("")}`, true)}${input("Free pieces per billed line", "freePieces", "number", "0", "min=\"0\" step=\"1\"")}${input("Optional discount %", "discountPercent", "number", "0", "min=\"0\" max=\"100\" step=\"0.001\"")}<div class="span-2"><button class="btn secondary">Create optional scheme</button></div></form>`;
  main.innerHTML = `${pageHead("Product rate book", "Brand catalogue with effective, historical carton and piece rates.", `<input type="search" id="product-search" class="search-input" placeholder="Search brand, product, SKU…">`)}<div id="product-edit-wrap"></div><div id="product-table-wrap">${panel("Current catalogue", table(["Brand", "Product", "SKU", "Pcs / carton", "Piece rate", "Carton rate", "Effective", "Status", "Actions"], rows))}</div><div style="height:16px"></div>${isManager() ? panel("Add product and starting rate", form) : ""}<div style="height:16px"></div>${panel("Optional schemes", table(["Scheme", "Product rule", "Status", ""], schemeRows, "No schemes yet."))}${isManager() ? `<div style="height:16px"></div>${panel("Create a scheme rule", schemeForm, "Schemes are off by default. Enable a scheme for a shop and select it on each bill.")}` : ""}`;
  bindSearch("product-search", document.getElementById("product-table-wrap"));
  const productForm = document.getElementById("product-form");
  if (productForm) productForm.onsubmit = async (event) => { event.preventDefault(); const body = Object.fromEntries(new FormData(event.currentTarget)); body.piecesPerCarton = Number(body.piecesPerCarton); try { await api("/api/products", { method: "POST", body }); toast("Product and rate added"); renderPage(); } catch (e) { toast(e.message, true); } };
  main.querySelectorAll("[data-edit-product]").forEach((button) => button.addEventListener("click", () => {
    const product = products.find((p) => p.id === button.dataset.editProduct); if (!product) return;
    const wrap = document.getElementById("product-edit-wrap");
    const rate = product.rates[0] || {};
    wrap.innerHTML = `<div style="margin-bottom:16px">${panel(`Edit ${esc(product.name)}`, `<form id="edit-product-form" class="form-grid">${input("Brand", "brand", "text", product.brand.name, "required")}${input("Product name", "name", "text", product.name, "required")}${input("SKU", "sku", "text", product.sku, "required")}${input("Pieces per carton", "piecesPerCarton", "number", product.piecesPerCarton, "min=\"1\" required")}${input("New piece rate (Rs)", "pieceRate", "number", rate.pieceRate || "0", "min=\"0\" step=\"0.0001\"")}${input("New carton rate (Rs)", "cartonRate", "number", rate.cartonRate || "0", "min=\"0\" step=\"0.01\"")}${input("Rate effective date", "effectiveAt", "date", dateInput())}<div class="span-2 actions"><button class="btn">Save product & rate</button><button type="button" class="btn secondary" id="cancel-edit-product">Cancel</button></div></form>`, "Posted invoices keep their historical prices.")}</div>`;
    wrap.scrollIntoView({ behavior: "smooth", block: "start" });
    document.getElementById("cancel-edit-product").onclick = () => wrap.innerHTML = "";
    document.getElementById("edit-product-form").onsubmit = async (event) => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(event.currentTarget));
      body.piecesPerCarton = Number(body.piecesPerCarton);
      try { await api(`/api/products/${product.id}`, { method: "PATCH", body }); toast("Product and rate updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-delete-product]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete product "${button.dataset.productName}"?\n\nIf used in invoices/orders, it will be archived instead.`)) return;
    try { const res = await api(`/api/products/${button.dataset.deleteProduct}`, { method: "DELETE" }); toast(res.message || "Product removed"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-delete-scheme]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete scheme "${button.dataset.schemeName}"?`)) return;
    try { const res = await api(`/api/schemes/${button.dataset.deleteScheme}`, { method: "DELETE" }); toast(res.message || "Scheme deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  const schemeFormEl = document.getElementById("scheme-form");
  if (schemeFormEl) schemeFormEl.onsubmit = async (event) => { event.preventDefault(); const body = Object.fromEntries(new FormData(event.currentTarget)); try { await api("/api/schemes", { method: "POST", body: { name: body.name, productRules: [{ productId: body.productId, freePieces: Number(body.freePieces || 0), discountPercent: body.discountPercent || "0" }] } }); toast("Scheme created; assign it to shops to make it available"); renderPage(); } catch (e) { toast(e.message, true); } };
}
async function showBill(main) {
  const [{ shops }, { products }] = await Promise.all([api("/api/shops"), api("/api/products")]);
  state.lines = state.lines.length ? state.lines : [{ productId: "", cartons: 0, pieces: 1, quantity: 1, unitRate: "0", discountAmount: "0", schemeEnabled: false }];
  const shopOptions = `<option value="">Choose shop…</option>${shops.map((s) => `<option value="${esc(s.id)}" ${state.preloadShopId === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}`;
  const taxRate = () => Number(document.getElementById("taxPercent")?.value || 0);
  const lineRows = () => state.lines.map((line, index) => {
    const product = products.find((p) => p.id === line.productId);
    const quantity = Number(line.quantity || 0);
    const gross = quantity * Number(line.unitRate || 0);
    const lineTax = Math.round(gross * taxRate()) / 100;
    const schemeId = document.getElementById("bill-scheme")?.value;
    const schemeEnabled = document.getElementById("use-schemes")?.checked && Boolean(schemeId);
    const schemeRule = schemeEnabled ? state.shopSchemes?.find((scheme) => scheme.id === schemeId)?.products.find((entry) => entry.productId === line.productId) : null;
    const schemeDiscount = schemeRule ? Math.round(gross * Number(schemeRule.discountPercent)) / 100 : 0;
    const schemeBenefit = schemeRule ? `${schemeRule.freePieces} free · ${money(schemeDiscount)} discount` : schemeEnabled ? "Not applicable" : "None";
    return `<div class="line-editor" data-line="${index}"><div class="field"><label>Product</label><select data-line-field="productId"><option value="">Choose product…</option>${products.map((p) => `<option value="${esc(p.id)}" ${line.productId === p.id ? "selected" : ""}>${esc(p.brand.name)} · ${esc(p.name)}</option>`).join("")}</select></div><div class="field"><label>Cartons</label><input type="number" min="0" step="1" data-line-field="cartons" value="${esc(line.cartons ?? 0)}"></div><div class="field"><label>Loose pieces</label><input type="number" min="0" step="1" data-line-field="pieces" value="${esc(line.pieces ?? 1)}"></div><div class="field"><label>Qty (pieces)</label><input readonly value="${quantity}" title="${product ? `${quantity} pieces; ${product.piecesPerCarton} pieces per carton` : "Choose a product"}"></div><div class="field"><label>Rate (Rs / pc)</label><input type="number" min="0" step="0.0001" data-line-field="unitRate" value="${esc(line.unitRate)}"></div><div class="field"><label>Gross Amount</label><input readonly value="${money(gross)}"></div><div class="field"><label>Tax %</label><input readonly value="${taxRate().toFixed(3)}%"></div><div class="field"><label>Tax Amount</label><input readonly value="${money(lineTax)}"></div><div class="field"><label>Scheme benefit</label><div class="pill">${esc(schemeBenefit)}</div></div><div class="field"><label>Manual discount (Rs)</label><input type="number" min="0" step="0.01" data-line-field="discountAmount" value="${esc(line.discountAmount || 0)}"></div><button class="btn danger small remove-line" title="Remove line" data-index="${index}">×</button></div>`;
  }).join("");
  main.innerHTML = `${pageHead("Create a bill", "Select rates, apply manual cuts or optional schemes, and post a tax-inclusive invoice.")}<form id="bill-form"><div class="grid two-col"><div class="panel"><div class="panel-head"><div><h2>Bill details</h2><p>Historical invoices keep their original rates.</p></div></div>${select("Shop", "shopId", shopOptions)}<label class="checkbox-row"><input type="checkbox" id="custom-shop"> Create a new shop while billing</label><div id="custom-shop-fields" class="hidden form-grid">${input("Shop name", "customName")}${input("Contact name", "customOwner")}${input("Phone", "customPhone", "tel")}${input("Address", "customAddress")}</div><hr class="divider"><div class="panel-head"><div><h2>Products</h2><p>Tax % and Tax Amount appear directly beside Gross Amount.</p></div><button class="btn secondary small" type="button" id="add-line">+ Add line</button></div><div id="bill-lines">${lineRows()}</div><hr class="divider"><div class="form-grid">${input("Tax %", "taxPercent", "number", "0", "min=\"0\" max=\"100\" step=\"0.001\"")}${input("Bill discount (Rs)", "discountAmount", "number", "0", "min=\"0\" step=\"0.01\"")}</div><label class="checkbox-row"><input type="checkbox" id="use-schemes"> Enable an applicable customer scheme for this bill</label><div class="field"><label for="bill-scheme">Selected shop scheme</label><select id="bill-scheme" disabled><option value="">Choose a shop first</option></select></div><div class="field"><label for="bill-notes">Notes</label><input id="bill-notes" name="notes" maxlength="500"></div></div><div><div id="bill-preview"></div><div style="height:14px"></div>${panel("Posting rules", `<p class="subtle">Posting records an immutable invoice and adds its net amount to the shop ledger in one database transaction. To correct a posted bill, submit a sales return.</p><button class="btn" type="submit" style="width:100%">Post invoice</button>`)}</div></div></form>`;
  const form = document.getElementById("bill-form"); const shopSelect = document.getElementById("shopId");
  const refresh = () => {
    const gross = state.lines.reduce((sum, line) => sum + Math.max(0, Number(line.quantity || 0)) * Math.max(0, Number(line.unitRate || 0)), 0);
    const taxPercent = Number(form.elements.taxPercent.value || 0); const tax = Math.round(gross * taxPercent) / 100;
    const selectedScheme = document.getElementById("bill-scheme").value;
    const schemeEnabled = document.getElementById("use-schemes").checked && Boolean(selectedScheme);
    const schemeDiscounts = state.lines.reduce((sum, line) => { const rule = schemeEnabled ? state.shopSchemes?.find((scheme) => scheme.id === selectedScheme)?.products.find((entry) => entry.productId === line.productId) : null; const grossLine = Number(line.quantity || 0) * Number(line.unitRate || 0); return sum + (rule ? Math.round(grossLine * Number(rule.discountPercent)) / 100 : 0); }, 0);
    const discounts = state.lines.reduce((sum, line) => sum + Math.max(0, Number(line.discountAmount || 0)), 0) + schemeDiscounts + Math.max(0, Number(form.elements.discountAmount.value || 0));
    const final = gross + tax - discounts;
    document.getElementById("bill-preview").innerHTML = panel("Bill summary", `<div class="totals" style="width:100%"><div class="total-row"><span>Gross amount</span><strong>${money(gross)}</strong></div><div class="total-row"><span>Tax (${taxPercent.toFixed(3)}%)</span><strong>${money(tax)}</strong></div><div class="total-row"><span>Discounts</span><strong>${money(discounts)}</strong></div><div class="total-row final"><span>Final bill</span><strong>${money(final)}</strong></div></div>`);
  };
  const redraw = () => { document.getElementById("bill-lines").innerHTML = lineRows(); bindLines(); refresh(); };
  const bindLines = () => document.querySelectorAll("[data-line]").forEach((row) => {
    const index = Number(row.dataset.line);
    row.querySelectorAll("[data-line-field]").forEach((control) => control.addEventListener("input", () => {
      const key = control.dataset.lineField; state.lines[index][key] = ["cartons", "pieces"].includes(key) ? Number(control.value || 0) : control.value;
      if (key === "productId") { const product = products.find((p) => p.id === control.value); state.lines[index].unitRate = product?.rates[0]?.pieceRate || "0"; state.lines[index].quantity = Number(state.lines[index].cartons || 0) * Number(product?.piecesPerCarton || 1) + Number(state.lines[index].pieces || 0); }
      const product = products.find((p) => p.id === state.lines[index].productId);
      state.lines[index].quantity = Number(state.lines[index].cartons || 0) * Number(product?.piecesPerCarton || 1) + Number(state.lines[index].pieces || 0);
      redraw();
    }));
    row.querySelector(".remove-line").addEventListener("click", () => { state.lines.splice(index, 1); if (!state.lines.length) state.lines.push({ productId: "", cartons: 0, pieces: 1, quantity: 1, unitRate: "0", discountAmount: "0" }); redraw(); });
  });
  async function refreshShopSchemes() {
    const selectEl = document.getElementById("bill-scheme");
    if (!shopSelect.value) { state.shopSchemes = []; selectEl.innerHTML = `<option value="">Choose a shop first</option>`; selectEl.disabled = true; redraw(); return; }
    try { const data = await api(`/api/schemes?shopId=${encodeURIComponent(shopSelect.value)}`); state.shopSchemes = data.schemes.filter((scheme) => scheme.enabledForShop); selectEl.innerHTML = `<option value="">No scheme</option>${state.shopSchemes.map((scheme) => `<option value="${esc(scheme.id)}">${esc(scheme.name)}</option>`).join("")}`; selectEl.disabled = !document.getElementById("use-schemes").checked; redraw(); }
    catch (error) { state.shopSchemes = []; selectEl.innerHTML = `<option value="">${esc(error.message)}</option>`; selectEl.disabled = true; }
  }
  bindLines(); refresh();
  document.getElementById("add-line").onclick = () => { state.lines.push({ productId: "", cartons: 0, pieces: 1, quantity: 1, unitRate: "0", discountAmount: "0" }); redraw(); };
  document.getElementById("custom-shop").onchange = (event) => document.getElementById("custom-shop-fields").classList.toggle("hidden", !event.target.checked);
  shopSelect.onchange = refreshShopSchemes;
  document.getElementById("bill-scheme").onchange = redraw;
  document.getElementById("use-schemes").onchange = (event) => { document.getElementById("bill-scheme").disabled = !event.target.checked || !shopSelect.value; redraw(); };
  form.elements.taxPercent.oninput = () => { redraw(); refresh(); };
  form.elements.discountAmount.oninput = refresh;
  form.onsubmit = async (event) => {
    event.preventDefault();
    try {
      const custom = document.getElementById("custom-shop").checked;
      const selectedScheme = document.getElementById("bill-scheme").value;
      const schemesOn = document.getElementById("use-schemes").checked && Boolean(selectedScheme);
      const body = { shopId: custom ? undefined : shopSelect.value, customShop: custom ? { name: form.elements.customName.value, ownerName: form.elements.customOwner.value, phone: form.elements.customPhone.value, address: form.elements.customAddress.value } : undefined, taxPercent: form.elements.taxPercent.value || "0", discountAmount: form.elements.discountAmount.value || "0", notes: form.elements.notes.value, orderId: state.pendingOrderId || undefined, idempotencyKey: crypto.randomUUID(), lines: state.lines.map((line) => { const applies = schemesOn && state.shopSchemes?.find((scheme) => scheme.id === selectedScheme)?.products.some((entry) => entry.productId === line.productId); return { ...line, quantity: Number(line.quantity), schemeEnabled: Boolean(applies), schemeId: applies ? selectedScheme : undefined }; }) };
      const result = await api("/api/invoices", { method: "POST", body }); state.lines = []; state.pendingOrderId = null; state.preloadShopId = null;
      main.innerHTML = `${pageHead("Invoice posted", "Your invoice and shop ledger entry were saved together.")}<div class="panel"><div class="profile-header"><div class="avatar">✓</div><div><h2>${esc(result.invoice.invoiceNo)}</h2><p class="subtle">${esc(result.invoice.shop.name)} · ${money(result.invoice.netAmount)}</p></div></div><div class="actions" style="margin-top:20px"><a class="btn" href="/api/invoices/${encodeURIComponent(result.invoice.id)}/pdf" target="_blank" rel="noopener">Print / save PDF</a><button class="btn secondary" data-next="bill">Create another bill</button></div></div>`;
      main.querySelector("[data-next]").onclick = () => navigate("bill");
    } catch (e) { toast(e.message, true); }
  };
}
async function showScan(main) {
  const [{ imports }, { dsrs }] = await Promise.all([api("/api/imports"), api("/api/import-dsrs")]);
  state.imports = imports; state.importDsrs = dsrs;
  state.scanKind ||= state.user.role === "order_booker" ? "bill" : "picklist";
  if (state.user.role === "dsr") state.scanDsrId = state.user.id;
  const dsrOptions = (selected = "") => `<option value="">Select DSR…</option>${state.importDsrs.map(d => `<option value="${esc(d.id)}" ${d.id === selected ? "selected" : ""}>${esc(d.name)}</option>`).join("")}`;
  const rows = imports.map(item => `<tr><td><button class="btn secondary small" data-import="${esc(item.id)}">${esc(item.parsedData?.picklistNo || item.originalName)}</button></td><td>${esc(item.parsedData?.dsrName || "—")}</td><td>${dateText(item.createdAt)}</td><td>${statusBadge(item.status)}</td><td class="num">${item.parsedData?.extractedLineCount ?? "—"}</td><td><div class="actions"><button class="btn secondary small" data-import="${esc(item.id)}">Open</button><button class="btn danger small" data-delete-import="${esc(item.id)}" data-import-name="${esc(item.parsedData?.picklistNo || item.originalName)}">Delete</button></div></td></tr>`);
  main.innerHTML = `${pageHead("Scan & bill", "Select the DSR, upload or paste a pick list, then check and save the extracted information.")}
    ${panel("1. Choose document type and DSR", `<div class="form-grid">${select("Document type", "scan-kind", '<option value="picklist">Delivery pick list</option><option value="bill">Ordinary bill</option>')}
      <div id="scan-dsr-wrap">${select("DSR / delivery representative", "scan-dsr", dsrOptions(state.scanDsrId), true)}</div>
      ${isManager() ? '<div class="span-2"><button type="button" class="btn secondary small" id="new-import-dsr">+ Add DSR</button><div id="dsr-editor"></div></div>' : ""}</div>`, "A pick list is assigned to one delivery representative.")}
    <div id="scan-step2" style="margin-top:16px"><div class="grid two-col">
    ${panel("2. Upload a document", `<form id="document-form"><div class="drop-zone"><strong>Choose a PDF, JPG or PNG</strong><p>Maximum 20 MB. Both pages of a PDF are read together.</p><input type="file" id="document" name="document" accept="application/pdf,image/jpeg,image/png" required></div><button class="btn" style="margin-top:12px">Upload and review</button></form>`)}
    ${panel("Or paste copied PDF text", `<form id="paste-form"><div class="field"><label for="paste-text">Copied pick list or bill text</label><textarea id="paste-text" name="text" required placeholder="Paste all pages of the document here"></textarea></div><button class="btn secondary">Parse and review</button></form>`)}</div></div>
    <div id="import-editor" style="margin-top:16px"></div>
    <div id="imports-table-wrap" style="margin-top:16px">${panel("Recent imports", `<div style="margin-bottom:12px"><input type="search" id="import-search" class="search-input" placeholder="Search imports, DSR, status…"></div>${table(["Document", "DSR", "Imported", "Status", "Rows", "Actions"], rows, "Imported documents will appear here.")}`)}</div>`;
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
    const target = document.getElementById("dsr-editor");
    target.innerHTML = `<form id="quick-dsr" class="form-grid" style="margin-top:12px">${input("DSR full name","quick-dsr-name","text","","required minlength='2' maxlength='120'")}${input("Phone (optional)","quick-dsr-phone","tel","","maxlength='40'")}<div class="span-2"><button class="btn">Add and select DSR</button> <button type="button" class="btn secondary" id="cancel-quick-dsr">Cancel</button><p class="muted">This creates a tracking profile. It does not give the DSR a login.</p></div></form>`;
    document.getElementById("cancel-quick-dsr").onclick = () => target.innerHTML = "";
    document.getElementById("quick-dsr").onsubmit = async event => {
      event.preventDefault(); const submit = event.currentTarget.querySelector("button"); submit.disabled = true;
      try {
        const result = await api("/api/import-dsrs", { method: "POST", body: { name: document.getElementById("quick-dsr-name").value, phone: document.getElementById("quick-dsr-phone").value } });
        if (!state.importDsrs.some(x => x.id === result.dsr.id)) state.importDsrs.push(result.dsr);
        dsr.innerHTML = dsrOptions(result.dsr.id); mode.value = "picklist"; sync(); target.innerHTML = ""; toast("DSR selected");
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
  ["productCode", "Product Code", "text", "110px"],
  ["productName", "Product Description", "text", "240px"],
  ["cartons", "Cartons (CS)", "number", "86px"],
  ["pieces", "Pieces (PC)", "number", "86px"],
  ["grossAmount", "Gross Amount (Rs)", "decimal", "125px"],
  ["weight", "Weight (kg)", "decimal", "96px"],
];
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
                <div class="picklist-stat"><div class="picklist-stat-label">Product Gross</div><div class="picklist-stat-value" id="stat-gross">Rs 0.00</div></div>
                <div class="picklist-stat"><div class="picklist-stat-label">Customer Net</div><div class="picklist-stat-value" id="stat-net">Rs 0.00</div></div>
                <div class="picklist-stat"><div class="picklist-stat-label">Qty & Weight</div><div class="picklist-stat-value" id="stat-qty">0 CS · 0 PC</div></div>
              </div>
              <div id="review-summary" class="pill-row"></div>
            </div>
          </div>

          <div class="picklist-section-head">
            <div>
              <h3>Product Summary</h3>
              <span class="subtle">Edit cartons, pieces, gross amount, or weight — totals update automatically below.</span>
            </div>
            <button type="button" class="btn secondary small" data-add-row="product-review-rows">+ Add Product Row</button>
          </div>
          ${importTable("product-review-rows", pickFields, parsed.items || [], `<tr><td colspan="3"><strong>Total</strong></td><td class="num" id="foot-cartons">0 CS</td><td class="num" id="foot-pieces">0 PC</td><td class="num" id="foot-gross">Rs 0.00</td><td class="num" id="foot-weight">0.00 kg</td><td></td></tr>`)}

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
            <div class="form-grid" style="grid-template-columns:repeat(5,minmax(0,1fr));gap:10px">
              ${input("Printed Cartons", "printed-cartons", "number", parsed.statedCartons ?? "", 'min="0" step="1"')}
              ${input("Printed Pieces", "printed-pieces", "number", parsed.statedPieces ?? "", 'min="0" step="1"')}
              ${input("Printed Gross (Rs)", "printed-gross", "number", parsed.statedGross ?? "", 'min="0" step="0.001"')}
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
      data.statedGross = value("printed-gross") || null;
      data.statedWeight = value("printed-weight") || null;
      data.statedCartons = value("printed-cartons") === "" ? null : Number(value("printed-cartons"));
      data.statedPieces = value("printed-pieces") === "" ? null : Number(value("printed-pieces"));
      data.warnings = [];
    }
    return { data, items };
  }

  function updateSummary() {
    const products = importRows("product-review-rows", fields);
    const invoices = isPick ? importRows("invoice-review-rows", invoiceFields) : [];
    const gross = sum(products, "grossAmount");
    const net = sum(invoices, "netAmount");
    const cartons = sum(products, "cartons");
    const pieces = sum(products, "pieces");
    const weight = sum(products, "weight");

    const setEl = (elId, txt) => { const node = document.getElementById(elId); if (node) node.textContent = txt; };
    setEl("foot-cartons", `${cartons} CS`);
    setEl("foot-pieces", `${pieces} PC`);
    setEl("foot-gross", money(gross));
    setEl("foot-weight", `${weight.toFixed(2)} kg`);
    setEl("foot-inv-label", `Total (${invoices.length} ${invoices.length === 1 ? "invoice" : "invoices"})`);
    setEl("foot-net", money(net));
    setEl("stat-gross", money(gross));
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
      ? check("printed-gross", gross) || check("printed-net", net) || check("printed-cartons", cartons) || check("printed-pieces", pieces)
      : check("printed-net", gross);

    const summaryEl = document.getElementById("review-summary");
    if (summaryEl) {
      summaryEl.innerHTML = `<span class="pill">${products.length} products</span>${isPick ? `<span class="pill">${invoices.length} shops / invoices</span>` : `<span class="pill">Gross ${money(gross)}</span>`}${mismatch ? '<span class="status pending">Edited totals differ from printed PDF values</span>' : '<span class="status cleared">Totals match printed values</span>'}`;
    }
    return { mismatch, products, invoices, gross, net, cartons, pieces, weight };
  }

  editor.querySelectorAll("[data-add-row]").forEach((btn) => {
    btn.onclick = () => {
      const targetId = btn.dataset.addRow;
      const body = document.getElementById(targetId);
      const rowFields = targetId === "invoice-review-rows" ? invoiceFields : fields;
      const defaults = targetId === "invoice-review-rows" ? { salesRoute: document.getElementById("pick-route")?.value || "" } : {};
      body.insertAdjacentHTML("beforeend", editableImportRow(rowFields, defaults, body.children.length));
      renumberRows(targetId);
      updateSummary();
    };
  });

  editor.onclick = (event) => {
    if (event.target.matches("[data-remove-row]")) {
      const tbody = event.target.closest("tbody");
      event.target.closest("tr").remove();
      if (tbody?.id) renumberRows(tbody.id);
      updateSummary();
    }
  };
  editor.oninput = updateSummary;
  editor.onchange = updateSummary;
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
      setVal("printed-gross", totals.gross.toFixed(2));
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
  const rows = orders.map((order) => `<tr><td><strong>${esc(order.shop.name)}</strong></td><td>${dateText(order.createdAt)}</td><td>${order.items.length} lines</td><td class="num">${money(order.bookedValue)}</td><td>${statusBadge(order.status)}</td><td>${order.invoice ? esc(order.invoice.invoiceNo) : "—"}</td><td><div class="actions">${!order.pickList && ["pending", "picked"].includes(order.status) && ["owner", "admin", "cashier", "dsr"].includes(state.user.role) ? `<button class="btn secondary small" data-create-pick="${esc(order.id)}">Create pick list</button>` : ""}${order.pickList?.status === "pending" ? `<button class="btn secondary small" data-complete-pick="${esc(order.pickList.id)}">Complete pick list</button>` : ""}${order.status === "picked" && !order.invoice ? `<button class="btn small" data-convert-order="${esc(order.id)}">Create invoice</button>` : ""}${isManager() && order.status !== "invoiced" && order.status !== "cancelled" ? `<button class="btn secondary small" data-cancel-order="${esc(order.id)}">Cancel</button>` : ""}${isManager() && order.status !== "invoiced" ? `<button class="btn danger small" data-delete-order="${esc(order.id)}">Delete</button>` : ""}</div></td></tr>`);
  const shopOptions = `<option value="">Choose shop…</option>${shops.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}`;
  const productOptions = products.map((p) => `<option value="${esc(p.id)}" data-rate="${esc(p.rates[0]?.pieceRate || 0)}">${esc(p.brand.name)} · ${esc(p.name)}</option>`).join("");
  main.innerHTML = `${pageHead("Orders", "Booked order value is tracked separately from posted invoice sales.", `<input type="search" id="order-search" class="search-input" placeholder="Search shop, status, invoice…">`)}<div id="orders-table-wrap">${panel("Recent orders", table(["Shop", "Booked", "Lines", "Value", "Status", "Invoice", "Actions"], rows))}</div><div style="height:16px"></div>${panel("Book an order", `<form id="order-form" class="form-grid">${select("Shop", "shopId", shopOptions, true)}<div class="field"><label>Product</label><select name="productId" required><option value="">Choose product…</option>${productOptions}</select></div>${input("Quantity", "quantity", "number", "1", "min=\"1\" required")}${input("Notes", "notes")}<div class="span-2"><button class="btn">Save order</button></div></form>`)}`;
  bindSearch("order-search", document.getElementById("orders-table-wrap"));
  document.getElementById("order-form").onsubmit = async (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); try { await api("/api/orders", { method: "POST", body: { shopId: form.get("shopId"), notes: form.get("notes"), items: [{ productId: form.get("productId"), quantity: Number(form.get("quantity")) }] } }); toast("Order booked"); renderPage(); } catch (e) { toast(e.message, true); } };
  main.querySelectorAll("[data-create-pick]").forEach((button) => button.addEventListener("click", async () => { try { await api(`/api/orders/${button.dataset.createPick}/pick-list`, { method: "POST", body: {} }); toast("Pick list created"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-complete-pick]").forEach((button) => button.addEventListener("click", async () => { try { await api(`/api/pick-lists/${button.dataset.completePick}/status`, { method: "PATCH", body: { status: "completed" } }); toast("Pick list completed"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-cancel-order]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Cancel this order?")) return;
    try { await api(`/api/orders/${button.dataset.cancelOrder}/status`, { method: "PATCH", body: { status: "cancelled" } }); toast("Order cancelled"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-delete-order]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Permanently delete this order?")) return;
    try { const res = await api(`/api/orders/${button.dataset.deleteOrder}`, { method: "DELETE" }); toast(res.message || "Order deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
  main.querySelectorAll("[data-convert-order]").forEach((button) => button.addEventListener("click", () => { const order = orders.find((item) => item.id === button.dataset.convertOrder); state.pendingOrderId = order.id; state.preloadShopId = order.shopId; state.lines = order.items.map((item) => ({ productId: item.productId, quantity: item.quantity, cartons: Math.floor(item.quantity / item.product.piecesPerCarton), pieces: item.quantity % item.product.piecesPerCarton, unitRate: String(item.rate), discountAmount: "0" })); navigate("bill"); }));
}

async function showReturns(main) {
  const [{ returns }, { shops }, { products }, { invoices }] = await Promise.all([api("/api/returns"), api("/api/shops"), api("/api/products"), api("/api/invoices")]);
  const rows = returns.map((record) => `<tr><td><strong>${esc(record.shop.name)}</strong><div class="muted">${dateText(record.createdAt)}</div></td><td>${esc(record.reason)}</td><td>${record.items.map((item) => `${esc(item.product.brand.name)} · ${esc(item.product.name)} × ${item.quantity}`).join("<br>")}</td><td class="num">${money(record.totalAmount)}</td><td>${statusBadge(record.status)}</td><td><div class="actions">${isManager() && record.status === "pending" ? `<button class="btn small" data-return-review="${esc(record.id)}">Approve</button><button class="btn danger small" data-return-reject="${esc(record.id)}">Reject</button>` : ""}${isManager() ? `<button class="btn danger small" data-delete-return="${esc(record.id)}">Delete</button>` : ""}</div></td></tr>`);
  const shopOptions = `<option value="">Choose shop…</option>${shops.map((shop) => `<option value="${esc(shop.id)}">${esc(shop.name)}</option>`).join("")}`;
  const productOptions = `<option value="">Choose product…</option>${products.map((p) => `<option value="${esc(p.id)}">${esc(p.brand.name)} · ${esc(p.name)}</option>`).join("")}`;
  const invoiceOptions = `<option value="">No invoice selected</option>${invoices.map((invoice) => `<option value="${esc(invoice.id)}">${esc(invoice.invoiceNo)} · ${esc(invoice.shop.name)} · ${money(invoice.netAmount)}</option>`).join("")}`;
  main.innerHTML = `${pageHead("Sales returns", "Submit a return for review. Only approved returns post a credit to the shop ledger.", `<input type="search" id="return-search" class="search-input" placeholder="Search shop, reason, status…">`)}<div id="returns-table-wrap">${panel("Recent returns", table(["Shop / date", "Reason", "Items", "Amount", "Status", "Actions"], rows))}</div><div style="height:16px"></div>${panel("Submit a return", `<form id="return-form" class="form-grid">${select("Shop", "shopId", shopOptions, true)}${select("Related invoice (optional)", "invoiceId", invoiceOptions)}${select("Product", "productId", productOptions, true)}${input("Quantity", "quantity", "number", "1", "min=\"1\" required")}${input("Return amount (Rs)", "amount", "number", "", "min=\"0.01\" step=\"0.01\" required")}${input("Reason", "reason", "text", "", "required maxlength=\"500\"")}<div class="span-2"><button class="btn">Submit for approval</button></div></form>`)}`;
  bindSearch("return-search", document.getElementById("returns-table-wrap"));
  document.getElementById("return-form").onsubmit = async (event) => { event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget)); try { await api("/api/returns", { method: "POST", body: { shopId: data.shopId, invoiceId: data.invoiceId || undefined, reason: data.reason, items: [{ productId: data.productId, quantity: Number(data.quantity), amount: data.amount }] } }); toast("Return submitted for review"); renderPage(); } catch (e) { toast(e.message, true); } };
  main.querySelectorAll("[data-return-review]").forEach((button) => button.addEventListener("click", async () => { try { await api(`/api/returns/${button.dataset.returnReview}/review`, { method: "PATCH", body: { status: "approved" } }); toast("Return approved and credited to the ledger"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-return-reject]").forEach((button) => button.addEventListener("click", async () => { try { await api(`/api/returns/${button.dataset.returnReject}/review`, { method: "PATCH", body: { status: "rejected" } }); toast("Return rejected; shop balance unchanged"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-delete-return]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Delete this return record?\n\nIf it was approved, the shop ledger credit will be reversed.")) return;
    try { const res = await api(`/api/returns/${button.dataset.deleteReturn}`, { method: "DELETE" }); toast(res.message || "Return deleted"); renderPage(); } catch (e) { toast(e.message, true); }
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
  const pickRows = profile.pickLists.map((pick) => `<tr><td>${dateText(pick.createdAt)}</td><td>${esc(pick.shop.name)}</td><td>${pick.items.length} items</td><td>${statusBadge(pick.status)}</td></tr>`);
  const historyRows = [...profile.dailyHistory.map((row) => [`Daily · ${row.date}`, row.sales]), ...profile.monthlyHistory.map((row) => [`Monthly · ${row.month}`, row.sales])].map(([label, sales]) => `<tr><td>${esc(label)}</td><td class="num">${money(sales)}</td></tr>`);
  const backTarget = isManager() ? "staff" : "dashboard";
  main.innerHTML = `${pageHead("Staff profile", "Assigned shops, orders, collections, documents and sales history.", `<a class="btn secondary small" href="${routeHref(backTarget)}" data-back="${backTarget}">${isManager() ? "Back to staff" : "Back to overview"}</a>`)}<div class="panel"><div class="profile-header"><div class="avatar">${esc(profile.user.name.slice(0,1).toUpperCase())}</div><div><h2>${esc(profile.user.name)}</h2><p class="subtle">${esc(profile.user.role.replaceAll("_", " "))} · ${esc(profile.user.employeeCode || "No employee code")} · ${esc(profile.user.phone || "No phone")}</p></div></div></div><div style="height:16px"></div><div class="grid kpi-grid">${[["Assigned shops", assigned.length], ["Pending pick lists", pendingPickLists.length], ["Completed orders", profile.completedOrders], ["Outstanding", money(outstanding)], ["Sales", money(profile.invoiceSales)], ["Cleared collections", money(cleared)], ["Pending documents", profile.imports.filter((item) => item.status === "review").length], ["Pending orders", profile.pendingOrders]].map(([label,value]) => `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div></div>`).join("")}</div><div class="grid two-col">${panel("Assigned shops", table(["Shop", "Phone", "Credit limit", "Outstanding"], shopRows))}${panel("Daily and monthly sales", table(["Period", "Net sales"], historyRows))}${panel("Orders", table(["Date", "Shop", "Status", "Booked value"], orderRows))}${panel("Pending pick lists", table(["Date", "Shop", "Lines", "Status"], pickRows))}${panel("Posted invoices", table(["Invoice", "Date", "Shop", "Net"], invoiceRows))}${panel("Imported documents", table(["Document", "Date", "Status"], profile.imports.map((item) => `<tr><td>${esc(item.originalName)}</td><td>${dateText(item.createdAt)}</td><td>${statusBadge(item.status)}</td></tr>`)))}</div>`;
  main.querySelector("[data-back]").onclick = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1) return;
    event.preventDefault();
    navigate(event.currentTarget.dataset.back);
  };
}

async function showCollections(main) {
  const { payments } = await api("/api/payments"); const { shops } = await api("/api/shops");
  const rows = payments.map((payment) => `<tr><td><strong>${esc(payment.shop.name)}</strong><div class="muted">${dateText(payment.paymentDate)}</div></td><td>${esc(payment.method.replaceAll("_", " "))}</td><td class="num">${money(payment.amount)}</td><td>${statusBadge(payment.status)}</td><td>${esc(payment.reference || "—")}${payment.proof ? ` · <a href="/api/payments/${esc(payment.id)}/proof" target="_blank" rel="noopener">proof</a>` : ""}</td><td><div class="actions">${isManager() && ["pending", "under_review"].includes(payment.status) ? `<button class="btn small" data-review="${esc(payment.id)}">Clear</button><button class="btn danger small" data-reject="${esc(payment.id)}">Reject</button>` : ""}${isManager() ? `<button class="btn danger small" data-delete-payment="${esc(payment.id)}">Delete</button>` : ""}</div></td></tr>`);
  const shopOptions = `<option value="">Choose shop…</option>${shops.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}`;
  const denominations = [5000, 1000, 500, 100, 50, 20, 10].map((denom) => `<div class="note-input"><label>Rs ${denom}</label><input type="number" min="0" step="1" name="denom-${denom}" value="0"></div>`).join("");
  const form = `<form id="payment-form" class="form-grid">${select("Shop", "shopId", shopOptions, true)}${select("Collection method", "method", `<option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="mobile_wallet">Mobile wallet</option><option value="cheque">Cheque</option><option value="other">Other</option>`, true)}<div id="cash-fields" class="span-2"><div class="note-inputs">${denominations}</div><p id="cash-total" class="subtle">Cash total: Rs 0.00</p></div><div id="online-fields" class="hidden span-2">${input("Amount (Rs)", "amount", "number", "", "min=\"0.01\" step=\"0.01\"")}${input("Transaction reference", "reference")}${input("Expected clearance date", "expectedClearanceAt", "date")}${input("Payment proof", "proof", "file", "", "accept=\"image/jpeg,image/png,application/pdf\"")}</div>${input("Payment date", "paymentDate", "date", dateInput())}<div class="span-2"><button class="btn">Submit collection for verification</button></div></form>`;
  main.innerHTML = `${pageHead("Collection management", "Only cleared collections reduce shop balances. Every submission is recorded for review.", `<input type="search" id="payment-search" class="search-input" placeholder="Search shop, method, reference…">`)}<div id="payments-table-wrap">${panel("Recent collections", table(["Shop / date", "Method", "Amount", "Status", "Reference / proof", "Actions"], rows))}</div><div style="height:16px"></div>${panel("Record cash or online payment", form, "Cash entries remain pending until verified by an owner or administrator.")}`;
  bindSearch("payment-search", document.getElementById("payments-table-wrap"));
  const paymentForm = document.getElementById("payment-form"); const method = paymentForm.elements.method;
  const updateMethod = () => { const cash = method.value === "cash"; document.getElementById("cash-fields").classList.toggle("hidden", !cash); document.getElementById("online-fields").classList.toggle("hidden", cash); };
  method.onchange = updateMethod; updateMethod();
  paymentForm.querySelectorAll("[name^='denom-']").forEach((el) => el.addEventListener("input", () => { const total = [...paymentForm.querySelectorAll("[name^='denom-']")].reduce((sum, node) => sum + Number(node.name.split("-")[1]) * Number(node.value || 0), 0); document.getElementById("cash-total").textContent = `Cash total: ${money(total)}`; }));
  paymentForm.onsubmit = async (event) => {
    event.preventDefault(); try {
      const data = new FormData(paymentForm); const methodValue = data.get("method"); const body = new FormData();
      body.append("shopId", data.get("shopId")); body.append("method", methodValue); body.append("paymentDate", data.get("paymentDate")); body.append("idempotencyKey", crypto.randomUUID()); if (data.get("expectedClearanceAt")) body.append("expectedClearanceAt", data.get("expectedClearanceAt"));
      if (methodValue === "cash") { const denominations = {}; [5000,1000,500,100,50,20,10].forEach((d) => denominations[d] = Number(data.get(`denom-${d}`) || 0)); body.append("denominations", JSON.stringify(denominations)); }
      else { body.append("amount", data.get("amount")); body.append("reference", data.get("reference")); if (data.get("proof")?.size) body.append("proof", data.get("proof")); }
      await api("/api/payments", { method: "POST", body }); toast("Collection submitted for verification"); renderPage();
    } catch (e) { toast(e.message, true); }
  };
  main.querySelectorAll("[data-review]").forEach((button) => button.addEventListener("click", async () => { const notes = prompt("Verification note (optional):") || ""; try { await api(`/api/payments/${button.dataset.review}/review`, { method: "PATCH", body: { status: "cleared", notes } }); toast("Payment cleared and posted to ledger"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-reject]").forEach((button) => button.addEventListener("click", async () => { const notes = prompt("Reason for rejection:") || ""; try { await api(`/api/payments/${button.dataset.reject}/review`, { method: "PATCH", body: { status: "rejected", notes } }); toast("Payment rejected; balance unchanged"); renderPage(); } catch (e) { toast(e.message, true); } }));
  main.querySelectorAll("[data-delete-payment]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Delete this payment record?\n\nIf it was cleared, the shop ledger credit will be reversed.")) return;
    try { const res = await api(`/api/payments/${button.dataset.deletePayment}`, { method: "DELETE" }); toast(res.message || "Payment deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
}

async function showHistory(main) {
  const [{ invoices }, dsrsRes] = await Promise.all([api("/api/invoices"), isManager() ? api("/api/import-dsrs") : Promise.resolve({ dsrs: [] })]);
  const dsrs = dsrsRes.dsrs || [];
  const rows = invoices.map((invoice) => `<tr><td><strong>${esc(invoice.invoiceNo)}</strong></td><td>${dateText(invoice.postedAt)}</td><td>${esc(invoice.shop.name)}</td><td>${esc(invoice.dsr?.name || "—")}</td><td class="num">${invoice.items.length}</td><td class="num">${money(invoice.grossAmount)}</td><td class="num">${Number(invoice.taxPercent || 0).toFixed(2)}% · ${money(invoice.taxAmount)}</td><td class="num">${money(invoice.discountAmount)}</td><td class="num"><strong>${money(invoice.netAmount)}</strong></td><td><div class="actions"><a class="btn secondary small" href="/api/invoices/${encodeURIComponent(invoice.id)}/pdf" target="_blank" rel="noopener">PDF</a>${isManager() ? `<button class="btn secondary small" data-edit-inv="${esc(invoice.id)}">Edit</button><button class="btn danger small" data-delete-inv="${esc(invoice.id)}" data-inv-no="${esc(invoice.invoiceNo)}">Delete</button>` : ""}</div></td></tr>`);
  main.innerHTML = `${pageHead("Bill history", "Posted invoices preserve the rate, tax and discount values used at the time.", `<input type="search" id="history-search" class="search-input" placeholder="Search invoice, shop, DSR…">`)}<div id="invoice-edit-wrap"></div><div id="history-table-wrap">${panel("Invoices", table(["Invoice", "Date", "Shop", "DSR", "Lines", "Gross Amount", "Tax % / amount", "Discounts", "Final", "Actions"], rows, "No invoices have been posted yet."))}</div>`;
  bindSearch("history-search", document.getElementById("history-table-wrap"));
  main.querySelectorAll("[data-edit-inv]").forEach((button) => button.addEventListener("click", () => {
    const inv = invoices.find((i) => i.id === button.dataset.editInv); if (!inv) return;
    const wrap = document.getElementById("invoice-edit-wrap");
    const dsrOpts = `<option value="">Unassigned</option>${dsrs.map((d) => `<option value="${esc(d.id)}" ${inv.dsrId === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("")}`;
    const postedDate = inv.postedAt ? dateInput(new Date(inv.postedAt)) : dateInput();
    wrap.innerHTML = `<div style="margin-bottom:16px">${panel(`Edit ${esc(inv.invoiceNo)} · ${esc(inv.shop.name)}`, `<form id="edit-inv-form" class="form-grid">${input("Posted date", "postedAt", "date", postedDate, "required")}<div class="field"><label for="inv-dsr">Assigned DSR</label><select id="inv-dsr" name="dsrId">${dsrOpts}</select></div><div class="field span-2"><label for="inv-notes">Notes</label><input id="inv-notes" name="notes" maxlength="500" value="${esc(inv.notes || "")}"></div><div class="span-2 actions"><button class="btn">Save invoice</button><button type="button" class="btn secondary" id="cancel-edit-inv">Cancel</button></div></form>`, "Line amounts stay locked to preserve accounting integrity. To change totals, delete and repost or submit a return.")}</div>`;
    wrap.scrollIntoView({ behavior: "smooth", block: "start" });
    document.getElementById("cancel-edit-inv").onclick = () => wrap.innerHTML = "";
    document.getElementById("edit-inv-form").onsubmit = async (event) => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(event.currentTarget));
      if (!body.dsrId) body.dsrId = null;
      try { await api(`/api/invoices/${inv.id}`, { method: "PATCH", body }); toast("Invoice updated"); renderPage(); } catch (e) { toast(e.message, true); }
    };
  }));
  main.querySelectorAll("[data-delete-inv]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`Delete invoice "${button.dataset.invNo}"?\n\nThis will also reverse its debit entry from the shop ledger.`)) return;
    try { const res = await api(`/api/invoices/${button.dataset.deleteInv}`, { method: "DELETE" }); toast(res.message || "Invoice deleted"); renderPage(); } catch (e) { toast(e.message, true); }
  }));
}

async function showReports(main) {
  const from = dateInput(new Date(Date.now() - 6 * 86400000)); const to = dateInput();
  const [shopsData, productsData, usersData] = await Promise.all([api("/api/shops"), api("/api/products"), isManager() ? api("/api/users") : Promise.resolve({ users: [] })]);
  const shops = `<option value="">All accessible shops</option>${shopsData.shops.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}`;
  const brands = [...new Set(productsData.products.map((p) => p.brand.name))].sort();
  const brandOptions = `<option value="">All brands</option>${brands.map((brand) => `<option value="${esc(brand)}">${esc(brand)}</option>`).join("")}`;
  const staff = usersData.users;
  const dsrs = `<option value="">All DSRs</option>${staff.filter((u) => u.role === "dsr").map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("")}`;
  const bookers = `<option value="">All order bookers</option>${staff.filter((u) => u.role === "order_booker").map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("")}`;
  const people = isManager() ? `${select("DSR", "report-dsr", dsrs)}${select("Order Booker", "report-booker", bookers)}` : "";
  main.innerHTML = `${pageHead("Reports", "Review staff performance, shop balances, daily brand sales and date-filtered invoices.")}<div class="panel"><div class="report-filters"><label class="subtle">From <input id="report-from" type="date" value="${from}"></label><label class="subtle">To <input id="report-to" type="date" value="${to}"></label>${select("Shop", "report-shop", shops)}${people}<button class="btn" id="load-report">Run report</button><button class="btn secondary" id="export-csv">Export CSV</button><button class="btn secondary" id="export-pdf">Export PDF</button></div><p class="subtle">Daily brand reports include cartons, pieces, quantity, gross, tax, discounts and final sales. Choose a pack size for 25-piece, 50-piece or other summaries.</p><div class="report-filters"><label class="subtle">Daily report date <input id="brand-date" type="date" value="${to}"></label><label class="subtle">Pieces per pack <input id="piece-size" type="number" min="1" value="25" style="width:90px"></label>${select("Brand", "report-brand", brandOptions)}<button class="btn secondary" id="load-brands">Daily brand report</button></div></div><div id="report-output" style="margin-top:16px"></div>`;
  const filters = () => {
    const query = new URLSearchParams({ from: document.getElementById("report-from").value, to: document.getElementById("report-to").value });
    const shop = document.getElementById("report-shop").value; const dsr = document.getElementById("report-dsr")?.value; const booker = document.getElementById("report-booker")?.value;
    if (shop) query.set("shopId", shop); if (dsr) query.set("dsrId", dsr); if (booker) query.set("orderBookerId", booker);
    return query;
  };
  document.getElementById("load-report").onclick = async () => { try { const report = await api(`/api/reports/summary?${filters()}`); document.getElementById("report-output").innerHTML = panel("Sales summary", `<div class="pill-row"><span class="pill">${report.invoiceCount} invoices</span><span class="pill">Gross ${money(report.gross)}</span><span class="pill">Tax ${money(report.tax)}</span><span class="pill">Discounts ${money(report.discounts)}</span><span class="pill">Net ${money(report.net)}</span></div>${table(["Invoice", "Shop", "DSR", "Order Booker", "Date", "Gross", "Tax", "Discount", "Net"], report.invoices.map((i) => `<tr><td>${esc(i.invoiceNo)}</td><td>${esc(i.shop)}</td><td>${esc(i.dsr || "—")}</td><td>${esc(i.orderBooker || "—")}</td><td>${dateText(i.postedAt)}</td><td class="num">${money(i.gross)}</td><td class="num">${money(i.tax)}</td><td class="num">${money(i.discounts)}</td><td class="num">${money(i.net)}</td></tr>`))}`); } catch (e) { toast(e.message, true); } };
  document.getElementById("load-brands").onclick = async () => { try { const query = filters(); query.set("date", document.getElementById("brand-date").value); query.set("pieceSize", document.getElementById("piece-size").value || "0"); const brand = document.getElementById("report-brand").value; if (brand) query.set("brand", brand); const report = await api(`/api/reports/brands/daily?${query}`); const packSize = Number(report.pieceSize); document.getElementById("report-output").innerHTML = panel(`Daily brand report · ${esc(report.date)} · ${packSize} pieces per pack`, table(["Brand", "Cartons", "Pieces", "Quantity", "Whole packs", "Gross", "Tax", "Discounts", "Final sales"], report.rows.map((row) => `<tr><td>${esc(row.brand)}</td><td class="num">${row.cartons}</td><td class="num">${row.pieces}</td><td class="num">${row.quantity}</td><td>${Math.floor(row.quantity / packSize)} packs · ${row.quantity % packSize} left</td><td class="num">${money(row.gross)}</td><td class="num">${money(row.tax)}</td><td class="num">${money(row.discounts)}</td><td class="num">${money(row.finalSales)}</td></tr>`))); } catch (e) { toast(e.message, true); } };
  document.getElementById("export-csv").onclick = () => { window.location.href = `/api/reports/export.csv?${filters()}`; };
  document.getElementById("export-pdf").onclick = () => { window.location.href = `/api/reports/export.pdf?${filters()}`; };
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
  const renderRows = (list) => list.map((log) => `<tr><td>${dateText(log.createdAt)} <span class="muted">${new Date(log.createdAt).toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}</span></td><td><strong>${esc(log.actor?.name || "System")}</strong></td><td><span class="status ${auditBadgeClass(log.action)}">${esc(log.action)}</span></td><td>${esc(log.entityType)}${log.entityId ? `<div class="muted">${esc(log.entityId.slice(0, 14))}</div>` : ""}</td><td>${formatAuditMeta(log.metadata)}</td></tr>`);
  const toolbar = `<div class="toolbar"><input type="search" id="audit-search" class="search-input" placeholder="Search actor, action, details…"><select id="audit-entity"><option value="">All record types</option>${entityTypes.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("")}</select></div>`;
  main.innerHTML = `${pageHead("Audit log", "A complete chronological record of account, financial, edit, and delete actions.", toolbar)}<div id="audit-table-wrap">${panel(`Recent activity (${logs.length})`, table(["Time", "Actor", "Action", "Record", "Details"], renderRows(logs)))}</div>`;
  const applyFilter = () => {
    const q = (document.getElementById("audit-search").value || "").trim().toLowerCase();
    const ent = document.getElementById("audit-entity").value;
    const filtered = logs.filter((log) => {
      if (ent && log.entityType !== ent) return false;
      if (!q) return true;
      const hay = `${log.actor?.name || ""} ${log.action} ${log.entityType} ${log.entityId || ""} ${JSON.stringify(log.metadata || {})}`.toLowerCase();
      return hay.includes(q);
    });
    document.getElementById("audit-table-wrap").innerHTML = panel(`Recent activity (${filtered.length} of ${logs.length})`, table(["Time", "Actor", "Action", "Record", "Details"], renderRows(filtered)));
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


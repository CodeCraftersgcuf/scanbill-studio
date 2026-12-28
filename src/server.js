import "dotenv/config";
import express from "express";
import helmet from "helmet";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import pg from "pg";
import multer from "multer";
import bcrypt from "bcryptjs";
import PDFDocument from "pdfkit";
import { PrismaClient, Prisma } from "@prisma/client";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { calculateCashTotal, calculateInvoice, decimalString } from "./core/money.js";
import { extractText, parseBillText, parsePickListText, sha256File } from "./core/ocr.js";
import { PDF_CATALOG_META, PDF_MASTER_CATALOG } from "./core/pdfCatalog.js";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_KEYS, piecesToCartonsPieces, stockStatus } from "./core/inventory.js";
import { EXCEL_STOCK_SHEET, EXCEL_STOCK_SHEET_META } from "./core/stockSheet.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const app = express();
const prisma = new PrismaClient();
const { Pool } = pg;
const pgPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, idleTimeoutMillis: 30_000 });
const PgSession = connectPgSimple(session);
const uploadDir = resolve(process.env.UPLOAD_DIR || join(__dirname, "../uploads"));
const maxUploadBytes = Math.min(Number(process.env.MAX_UPLOAD_MB || 20), 20) * 1024 * 1024;
const isProduction = process.env.NODE_ENV === "production";
const roles = ["owner", "admin", "order_booker", "dsr", "cashier"];

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters");
if (isProduction && !process.env.APP_ORIGIN?.startsWith("https://")) throw new Error("APP_ORIGIN must use HTTPS in production");
await mkdir(uploadDir, { recursive: true, mode: 0o700 });

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({
  crossOriginResourcePolicy: { policy: "same-site" },
  referrerPolicy: { policy: "no-referrer" },
  contentSecurityPolicy: {
    directives: {
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:"],
      frameSrc: ["'self'"],
      connectSrc: ["'self'"],
    },
  },
}));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));
app.use(session({
  name: "scanbill.sid",
  store: new PgSession({ pool: pgPool, tableName: "sessions", createTableIfMissing: true, pruneSessionInterval: 60 * 15 }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: isProduction, sameSite: "lax", maxAge: 1000 * 60 * 60 * 10 },
}));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false });
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: maxUploadBytes, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!["application/pdf", "image/jpeg", "image/png"].includes(file.mimetype)) return cb(httpError(400, "Only PDF, JPG and PNG files are supported"));
    cb(null, true);
  },
});

function asyncRoute(fn) { return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next); }
function httpError(status, message) { return Object.assign(new Error(message), { status }); }
function requireAuth(req, _res, next) { if (!req.session.user) return next(httpError(401, "Sign in required")); next(); }
function requireRole(...allowed) { return (req, _res, next) => allowed.includes(req.session.user?.role) ? next() : next(httpError(403, "You do not have permission to perform this action")); }
function ensureCsrf(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  if (origin && process.env.APP_ORIGIN && origin !== process.env.APP_ORIGIN) return next(httpError(403, "Cross-origin request rejected"));
  const token = req.get("x-csrf-token");
  if (!token || !req.session.csrfToken || token.length !== req.session.csrfToken.length || !timingSafeEqual(Buffer.from(token), Buffer.from(req.session.csrfToken))) return next(httpError(403, "Request verification failed; refresh the page and try again"));
  next();
}
app.use("/api", ensureCsrf);

function text(value, name, max = 160) {
  const normalized = String(value ?? "").trim();
  if (!normalized || normalized.length > max) throw httpError(400, `${name} is required and must be at most ${max} characters`);
  return normalized;
}
function optionalText(value, max = 240) {
  if (value === undefined || value === null || value === "") return null;
  const normalized = String(value).trim();
  if (normalized.length > max) throw httpError(400, `Text must be at most ${max} characters`);
  return normalized;
}
function amount(value, name = "amount") {
  try { return new Prisma.Decimal(decimalString(value, name)); }
  catch (error) { throw httpError(400, error.message); }
}
function parseDate(value, name = "date", endOfDay = false) {
  const text = String(value ?? "");
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+05:00`) : new Date(text);
  if (!Number.isFinite(+date)) throw httpError(400, `Invalid ${name}`);
  return date;
}
function pakistanDateString(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
async function validateUploadSignature(file, allowedTypes) {
  const bytes = await readFile(file.path);
  let actual;
  if (bytes.subarray(0, 5).toString("ascii") === "%PDF-") actual = "application/pdf";
  else if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) actual = "image/png";
  else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) actual = "image/jpeg";
  if (!actual || actual !== file.mimetype || !allowedTypes.includes(actual)) throw httpError(400, "The file content does not match a supported document type");
  return actual;
}
function positiveInteger(value, name) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0 || n > 1_000_000) throw httpError(400, `${name} must be a positive whole number`);
  return n;
}
function randomKey() { return randomBytes(18).toString("hex"); }
async function audit(db, actorId, action, entityType, entityId = null, metadata = {}) {
  await db.auditLog.create({ data: { actorId, action, entityType, entityId, metadata } });
}
async function recordStockMovement(tx, { productId, type, quantityDelta, unitCost = 0, referenceType = null, referenceId = null, note = null, createdById = null, occurredAt = new Date() }) {
  const delta = Math.trunc(Number(quantityDelta || 0));
  if (!productId || !Number.isSafeInteger(delta) || delta === 0) return null;
  const updated = await tx.product.update({
    where: { id: productId },
    data: { stockQty: { increment: delta } },
    select: { id: true, stockQty: true },
  });
  const costVal = unitCost instanceof Prisma.Decimal ? unitCost : new Prisma.Decimal(Number(unitCost || 0).toFixed(4));
  return tx.stockMovement.create({
    data: {
      productId,
      type,
      quantityDelta: delta,
      balanceAfter: updated.stockQty,
      unitCost: costVal,
      referenceType,
      referenceId,
      note: note ? String(note).slice(0, 300) : null,
      createdById,
      occurredAt,
    },
  });
}
function accessibleShopWhere(user) {
  if (["owner", "admin", "cashier"].includes(user.role)) return {};
  if (user.role === "dsr") return { assignedDsrId: user.id };
  return { orderBookerId: user.id };
}
async function assertShopAccess(user, shopId) {
  const shop = await prisma.shop.findFirst({ where: { id: shopId, ...accessibleShopWhere(user) } });
  if (!shop) throw httpError(404, "Shop not found");
  return shop;
}
async function ledgerBalance(db, shopId) {
  const rows = await db.shopLedger.aggregate({ where: { shopId }, _sum: { debit: true, credit: true } });
  return new Prisma.Decimal(rows._sum.debit || 0).minus(rows._sum.credit || 0);
}
async function dashboardRange(req) {
  const today = pakistanDateString();
  const from = req.query.from ? parseDate(req.query.from, "start date") : parseDate(pakistanDateString(new Date(Date.now() - 29 * 86400000)), "start date");
  const to = req.query.to ? parseDate(req.query.to, "end date", true) : parseDate(today, "end date", true);
  if (!Number.isFinite(+from) || !Number.isFinite(+to) || from > to) throw httpError(400, "Invalid report date range");
  return { from, to };
}
function shopScopeForUser(user) { return accessibleShopWhere(user); }
function isSafeFilePath(filePath) {
  const absolute = resolve(filePath);
  return absolute.startsWith(`${uploadDir}/`) && basename(absolute) === absolute.slice(uploadDir.length + 1);
}

app.get("/api/health", asyncRoute(async (_req, res) => {
  await prisma.$queryRaw`SELECT 1`;
  res.json({ status: "ok", database: "connected", uptimeSeconds: Math.floor(process.uptime()) });
}));
app.get("/api/setup/status", asyncRoute(async (_req, res) => {
  const owners = await prisma.user.count({ where: { role: "owner" } });
  res.json({ setupRequired: owners === 0 });
}));
app.get("/api/csrf", (req, res) => {
  req.session.csrfToken ||= randomBytes(32).toString("hex");
  res.json({ token: req.session.csrfToken });
});
app.post("/api/setup/owner", loginLimiter, asyncRoute(async (req, res) => {
  const owners = await prisma.user.count({ where: { role: "owner" } });
  if (owners > 0) throw httpError(409, "Initial owner setup is already closed");
  const input = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200), password: z.string().min(8).max(200) }).parse(req.body);
  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await prisma.user.create({ data: { name: input.name, email: input.email.toLowerCase(), passwordHash, role: "owner" } });
  await audit(prisma, user.id, "owner.initialized", "user", user.id);
  await new Promise((resolve, reject) => req.session.regenerate((err) => err ? reject(err) : resolve()));
  req.session.user = { id: user.id, name: user.name, email: user.email, role: user.role };
  req.session.csrfToken = randomBytes(32).toString("hex");
  res.status(201).json({ user: req.session.user, csrfToken: req.session.csrfToken });
}));
app.post("/api/login", loginLimiter, asyncRoute(async (req, res) => {
  const input = z.object({ email: z.string().trim().email().max(200), password: z.string().min(1).max(200) }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
  const valid = user && user.active && await bcrypt.compare(input.password, user.passwordHash);
  if (!valid) throw httpError(401, "Email or password is incorrect");
  await new Promise((resolve, reject) => req.session.regenerate((err) => err ? reject(err) : resolve()));
  req.session.user = { id: user.id, name: user.name, email: user.email, role: user.role };
  req.session.csrfToken = randomBytes(32).toString("hex");
  await audit(prisma, user.id, "auth.login", "user", user.id);
  res.json({ user: req.session.user, csrfToken: req.session.csrfToken });
}));
app.post("/api/logout", requireAuth, asyncRoute(async (req, res) => {
  const userId = req.session.user.id;
  await audit(prisma, userId, "auth.logout", "user", userId);
  req.session.destroy((err) => { if (err) return res.status(500).json({ error: "Could not end the session" }); res.clearCookie("scanbill.sid"); res.status(204).end(); });
}));
app.get("/api/me", requireAuth, (req, res) => res.json({ user: req.session.user, csrfToken: req.session.csrfToken }));

app.get("/api/dashboard", requireAuth, asyncRoute(async (req, res) => {
  const { from, to } = await dashboardRange(req);
  const scopedShopIds = (await prisma.shop.findMany({ where: shopScopeForUser(req.session.user), select: { id: true } })).map((shop) => shop.id);
  const where = { shopId: { in: scopedShopIds }, postedAt: { gte: from, lte: to } };
  const invoices = await prisma.invoice.findMany({ where, select: { netAmount: true, grossAmount: true } });
  const approvedReturns = await prisma.returnRecord.aggregate({
    where: {
      shopId: { in: scopedShopIds },
      status: "approved",
      OR: [
        { invoice: { postedAt: { gte: from, lte: to } } },
        { invoiceId: null, createdAt: { gte: from, lte: to } },
      ],
    },
    _sum: { totalAmount: true },
  });
  const cleared = await prisma.payment.aggregate({ where: { shopId: { in: scopedShopIds }, status: "cleared", clearedAt: { gte: from, lte: to } }, _sum: { amount: true } });
  const pendingPayments = await prisma.payment.aggregate({ where: { shopId: { in: scopedShopIds }, status: { in: ["pending", "under_review"] } }, _sum: { amount: true }, _count: { _all: true } });
  const orders = await prisma.order.groupBy({ by: ["status"], where: { shopId: { in: scopedShopIds }, createdAt: { gte: from, lte: to } }, _count: { _all: true }, _sum: { bookedValue: true } });
  const ledgerRows = await prisma.shopLedger.aggregate({ where: { shopId: { in: scopedShopIds } }, _sum: { debit: true, credit: true } });
  const [expensesAgg, invProducts] = await Promise.all([
    prisma.expense.aggregate({ where: { expenseDate: { gte: from, lte: to } }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.product.findMany({
      where: { active: true },
      select: { stockQty: true, reorderLevel: true, rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1, select: { pieceRate: true } } },
    }),
  ]);
  const sum = (items, key) => items.reduce((value, item) => value.plus(item[key]), new Prisma.Decimal(0)).toFixed(2);
  const totalInvoiced = sum(invoices, "netAmount");
  const totalReturns = new Prisma.Decimal(approvedReturns._sum.totalAmount || 0);
  const totalSales = Prisma.Decimal.max(0, new Prisma.Decimal(totalInvoiced).minus(totalReturns)).toFixed(2);
  const totalExpenses = new Prisma.Decimal(expensesAgg._sum.amount || 0);
  const collectedDec = new Prisma.Decimal(cleared._sum.amount || 0);
  const netCash = collectedDec.minus(totalExpenses);
  let inventoryValue = new Prisma.Decimal(0);
  let totalStockPieces = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  for (const prod of invProducts) {
    const qty = Number(prod.stockQty || 0);
    const rate = new Prisma.Decimal(prod.rates?.[0]?.pieceRate || 0);
    if (qty > 0) inventoryValue = inventoryValue.plus(rate.mul(qty));
    totalStockPieces += qty;
    const st = stockStatus(qty, prod.reorderLevel);
    if (st === "low") lowStockCount += 1;
    if (st === "out" || st === "negative") outOfStockCount += 1;
  }
  const orderRows = Object.fromEntries(orders.map((item) => [item.status, { count: item._count._all, bookedValue: String(item._sum.bookedValue || 0) }]));
  const totalOutstanding = new Prisma.Decimal(ledgerRows._sum.debit || 0).minus(ledgerRows._sum.credit || 0);
  res.json({
    from: from.toISOString(), to: to.toISOString(), totalSales, totalInvoiced, totalReturns: totalReturns.toFixed(2), invoiceCount: invoices.length,
    bookedOrderValue: Object.values(orderRows).reduce((v, item) => v.plus(item.bookedValue), new Prisma.Decimal(0)).toFixed(2),
    orders: orderRows, cashAndOnlineCollected: collectedDec.toFixed(2), unverifiedPayments: { count: pendingPayments._count._all, amount: String(pendingPayments._sum.amount || 0) },
    totalOutstanding: totalOutstanding.toFixed(2), shopCount: scopedShopIds.length,
    totalExpenses: totalExpenses.toFixed(2), expenseCount: expensesAgg._count._all, netCash: netCash.toFixed(2),
    inventoryValue: inventoryValue.toFixed(2), totalStockPieces, lowStockCount, outOfStockCount,
  });
}));

app.get("/api/dashboard/performance", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const { from, to } = await dashboardRange(req);
  const [invoices, shops] = await Promise.all([
    prisma.invoice.findMany({ where: { postedAt: { gte: from, lte: to } }, include: { dsr: { select: { id: true, name: true } }, orderBooker: { select: { id: true, name: true } }, shop: { select: { id: true, name: true } }, items: { include: { product: { include: { brand: true } } } } } }),
    prisma.shop.findMany({ where: { active: true }, include: { ledger: { select: { debit: true, credit: true } } }, orderBy: { name: "asc" } }),
  ]);
  const staff = new Map(); const brands = new Map();
  for (const invoice of invoices) {
    for (const [role, user] of [["DSR", invoice.dsr], ["Order Booker", invoice.orderBooker]]) if (user) {
      const key = `${role}:${user.id}`; const row = staff.get(key) || { role, id: user.id, name: user.name, invoices: 0, sales: new Prisma.Decimal(0) };
      row.invoices += 1; row.sales = row.sales.plus(invoice.netAmount); staff.set(key, row);
    }
    for (const item of invoice.items) {
      const name = item.product.brand.name; const row = brands.get(name) || { brand: name, sales: new Prisma.Decimal(0) };
      const share = invoice.grossAmount.isZero() ? new Prisma.Decimal(0) : item.grossAmount.div(invoice.grossAmount);
      row.sales = row.sales.plus(item.grossAmount.minus(item.discountAmount).plus(invoice.taxAmount.mul(share)).toDecimalPlaces(2)); brands.set(name, row);
    }
  }
  res.json({
    staff: [...staff.values()].map((row) => ({ ...row, sales: row.sales.toFixed(2) })).sort((a, b) => Number(b.sales) - Number(a.sales)),
    brands: [...brands.values()].map((row) => ({ brand: row.brand, sales: row.sales.toFixed(2) })).sort((a, b) => Number(b.sales) - Number(a.sales)),
    shops: shops.map((shop) => ({ id: shop.id, name: shop.name, outstanding: shop.ledger.reduce((sum, entry) => sum.plus(entry.debit).minus(entry.credit), new Prisma.Decimal(0)).toFixed(2) })).sort((a, b) => Number(b.outstanding) - Number(a.outstanding)),
  });
}));

app.get("/api/users", requireAuth, requireRole("owner", "admin"), asyncRoute(async (_req, res) => {
  const users = await prisma.user.findMany({ where: { role: { not: "owner" } }, select: { id: true, name: true, email: true, phone: true, employeeCode: true, role: true, active: true, createdAt: true, dsrProfile: { select: { territory: true } }, orderBooker: { select: { territory: true } } }, orderBy: { createdAt: "desc" } });
  res.json({ users });
}));
app.post("/api/users", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200), phone: z.string().max(40).optional().nullable(), employeeCode: z.string().trim().max(40).optional().nullable(), role: z.enum(["admin", "order_booker", "dsr", "cashier"]), territory: z.string().max(120).optional().nullable(), password: z.string().min(12).max(200) }).parse(req.body);
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({ data: { name: input.name, email: input.email.toLowerCase(), phone: optionalText(input.phone, 40), employeeCode: optionalText(input.employeeCode, 40), passwordHash: await bcrypt.hash(input.password, 12), role: input.role } });
    if (input.role === "dsr") await tx.dsrProfile.create({ data: { userId: created.id, territory: optionalText(input.territory, 120) } });
    if (input.role === "order_booker") await tx.orderBookerProfile.create({ data: { userId: created.id, territory: optionalText(input.territory, 120) } });
    await audit(tx, req.session.user.id, "user.created", "user", created.id, { role: created.role });
    return { id: created.id, name: created.name, email: created.email, phone: created.phone, employeeCode: created.employeeCode, role: created.role, active: created.active };
  });
  res.status(201).json({ user });
}));
app.patch("/api/users/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(2).max(120).optional(), phone: z.string().max(40).nullable().optional(), employeeCode: z.string().max(40).nullable().optional(), territory: z.string().max(120).nullable().optional(), role: z.enum(["admin", "order_booker", "dsr", "cashier"]).optional(), password: z.string().min(12).max(200).optional(), active: z.boolean().optional() }).parse(req.body);
  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.role === "owner") throw httpError(404, "Staff account not found");
    const nextRole = input.role || existing.role;
    const data = {
      name: input.name,
      phone: input.phone === undefined ? undefined : optionalText(input.phone, 40),
      employeeCode: input.employeeCode === undefined ? undefined : optionalText(input.employeeCode, 40),
      role: input.role,
      active: input.active,
      ...(input.password ? { passwordHash: await bcrypt.hash(input.password, 12) } : {}),
    };
    const user = await tx.user.update({ where: { id: existing.id }, data });
    if (nextRole === "dsr" && (input.territory !== undefined || input.role === "dsr")) {
      await tx.dsrProfile.upsert({ where: { userId: user.id }, create: { userId: user.id, territory: optionalText(input.territory, 120) }, update: input.territory !== undefined ? { territory: optionalText(input.territory, 120) } : {} });
    }
    if (nextRole === "order_booker" && (input.territory !== undefined || input.role === "order_booker")) {
      await tx.orderBookerProfile.upsert({ where: { userId: user.id }, create: { userId: user.id, territory: optionalText(input.territory, 120) }, update: input.territory !== undefined ? { territory: optionalText(input.territory, 120) } : {} });
    }
    const fields = Object.keys(input).filter((k) => k !== "password");
    await audit(tx, req.session.user.id, "user.updated", "user", user.id, { fields, ...(input.password ? { passwordReset: true } : {}) });
    return { id: user.id, name: user.name, email: user.email, phone: user.phone, employeeCode: user.employeeCode, role: user.role, active: user.active };
  });
  res.json({ user: updated });
}));
app.delete("/api/users/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const existing = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!existing || existing.role === "owner") throw httpError(404, "Staff account not found");
  const [invCount, ordCount, payCount, impCount, retCount, pickCount] = await Promise.all([
    prisma.invoice.count({ where: { createdById: existing.id } }),
    prisma.order.count({ where: { bookedById: existing.id } }),
    prisma.payment.count({ where: { createdById: existing.id } }),
    prisma.documentImport.count({ where: { createdById: existing.id } }),
    prisma.returnRecord.count({ where: { createdById: existing.id } }),
    prisma.pickList.count({ where: { createdById: existing.id } }),
  ]);
  const linked = invCount + ordCount + payCount + impCount + retCount + pickCount;
  if (linked > 0) {
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: existing.id }, data: { active: false } });
      await audit(tx, req.session.user.id, "user.deactivated", "user", existing.id, { name: existing.name, reason: "has_linked_records", linked });
    });
    return res.json({ mode: "deactivated", message: `${existing.name} has ${linked} linked records and was deactivated instead of permanently deleted.` });
  }
  await prisma.$transaction(async (tx) => {
    await tx.user.delete({ where: { id: existing.id } });
    await audit(tx, req.session.user.id, "user.deleted", "user", existing.id, { name: existing.name, role: existing.role });
  });
  res.json({ mode: "deleted", message: `${existing.name} was deleted.` });
}));

app.get("/api/shops", requireAuth, asyncRoute(async (req, res) => {
  const shops = await prisma.shop.findMany({ where: { ...accessibleShopWhere(req.session.user), active: req.query.includeInactive === "true" ? undefined : true }, include: { assignedDsr: { select: { id: true, name: true } }, orderBooker: { select: { id: true, name: true } } }, orderBy: { name: "asc" } });
  const ledger = await prisma.shopLedger.groupBy({ by: ["shopId"], where: { shopId: { in: shops.map((s) => s.id) } }, _sum: { debit: true, credit: true } });
  const byShop = new Map(ledger.map((row) => [row.shopId, row]));
  res.json({ shops: shops.map((shop) => { const row = byShop.get(shop.id); return { ...shop, currentOutstanding: new Prisma.Decimal(row?._sum.debit || 0).minus(row?._sum.credit || 0).toFixed(2) }; }) });
}));
app.post("/api/shops", requireAuth, requireRole("owner", "admin", "cashier", "dsr", "order_booker"), asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(2).max(140), ownerName: z.string().max(140).optional().nullable(), phone: z.string().max(40).optional().nullable(), address: z.string().max(400).optional().nullable(), territory: z.string().max(120).optional().nullable(), creditLimit: z.string().optional().default("0"), openingBalance: z.string().optional().default("0"), assignedDsrId: z.string().optional().nullable(), orderBookerId: z.string().optional().nullable() }).parse(req.body);
  const actor = req.session.user;
  const dsrId = actor.role === "dsr" ? actor.id : input.assignedDsrId || null;
  const bookerId = actor.role === "order_booker" ? actor.id : input.orderBookerId || null;
  if (dsrId && !(await prisma.user.findFirst({ where: { id: dsrId, role: "dsr", active: true }, select: { id: true } }))) throw httpError(400, "Assigned DSR is not an active DSR account");
  if (bookerId && !(await prisma.user.findFirst({ where: { id: bookerId, role: "order_booker", active: true }, select: { id: true } }))) throw httpError(400, "Assigned order booker is not an active order booker account");
  const shop = await prisma.$transaction(async (tx) => {
    const created = await tx.shop.create({ data: { name: input.name, ownerName: optionalText(input.ownerName, 140), phone: optionalText(input.phone, 40), address: optionalText(input.address, 400), territory: optionalText(input.territory, 120), creditLimit: amount(input.creditLimit, "credit limit"), openingBalance: amount(input.openingBalance, "opening balance"), assignedDsrId: dsrId, orderBookerId: bookerId } });
    if (!created.openingBalance.isZero()) await tx.shopLedger.create({ data: { shopId: created.id, referenceType: "opening_balance", referenceId: created.id, description: "Opening balance", debit: created.openingBalance.greaterThan(0) ? created.openingBalance : 0, credit: created.openingBalance.lessThan(0) ? created.openingBalance.abs() : 0 } });
    await audit(tx, actor.id, "shop.created", "shop", created.id);
    return created;
  });
  res.status(201).json({ shop });
}));
app.patch("/api/shops/:id", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(2).max(140).optional(), ownerName: z.string().max(140).nullable().optional(), phone: z.string().max(40).nullable().optional(), address: z.string().max(400).nullable().optional(), territory: z.string().max(120).nullable().optional(), creditLimit: z.string().optional(), assignedDsrId: z.string().nullable().optional(), orderBookerId: z.string().nullable().optional(), active: z.boolean().optional() }).parse(req.body);
  const data = { ...input, ownerName: input.ownerName === undefined ? undefined : optionalText(input.ownerName, 140), phone: input.phone === undefined ? undefined : optionalText(input.phone, 40), address: input.address === undefined ? undefined : optionalText(input.address, 400), territory: input.territory === undefined ? undefined : optionalText(input.territory, 120), creditLimit: input.creditLimit === undefined ? undefined : amount(input.creditLimit, "credit limit") };
  if (input.assignedDsrId && !(await prisma.user.findFirst({ where: { id: input.assignedDsrId, role: "dsr", active: true }, select: { id: true } }))) throw httpError(400, "Assigned DSR is not an active DSR account");
  if (input.orderBookerId && !(await prisma.user.findFirst({ where: { id: input.orderBookerId, role: "order_booker", active: true }, select: { id: true } }))) throw httpError(400, "Assigned order booker is not an active order booker account");
  const shop = await prisma.$transaction(async (tx) => { const updated = await tx.shop.update({ where: { id: req.params.id }, data }); await audit(tx, req.session.user.id, "shop.updated", "shop", updated.id, { fields: Object.keys(input) }); return updated; });
  res.json({ shop });
}));
app.delete("/api/shops/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const existing = await prisma.shop.findUnique({ where: { id: req.params.id } });
  if (!existing) throw httpError(404, "Shop not found");
  const [invCount, ordCount, payCount, retCount, pickCount] = await Promise.all([
    prisma.invoice.count({ where: { shopId: existing.id } }),
    prisma.order.count({ where: { shopId: existing.id } }),
    prisma.payment.count({ where: { shopId: existing.id } }),
    prisma.returnRecord.count({ where: { shopId: existing.id } }),
    prisma.pickList.count({ where: { shopId: existing.id } }),
  ]);
  const linked = invCount + ordCount + payCount + retCount + pickCount;
  if (linked > 0) {
    await prisma.$transaction(async (tx) => {
      await tx.shop.update({ where: { id: existing.id }, data: { active: false } });
      await audit(tx, req.session.user.id, "shop.deactivated", "shop", existing.id, { name: existing.name, linked });
    });
    return res.json({ mode: "deactivated", message: `${existing.name} has ${linked} linked transactions and was archived (marked inactive).` });
  }
  await prisma.$transaction(async (tx) => {
    await tx.shopLedger.deleteMany({ where: { shopId: existing.id } });
    await tx.shop.delete({ where: { id: existing.id } });
    await audit(tx, req.session.user.id, "shop.deleted", "shop", existing.id, { name: existing.name });
  });
  res.json({ mode: "deleted", message: `${existing.name} was deleted.` });
}));
app.get("/api/shops/:id", requireAuth, asyncRoute(async (req, res) => {
  const shop = await assertShopAccess(req.session.user, req.params.id);
  const [balance, ledger, totals] = await Promise.all([ledgerBalance(prisma, shop.id), prisma.shopLedger.findMany({ where: { shopId: shop.id }, orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: 250 }), prisma.shopLedger.groupBy({ by: ["referenceType"], where: { shopId: shop.id }, _sum: { debit: true, credit: true } })]);
  const amountFor = (type, field) => String(totals.find((row) => row.referenceType === type)?._sum[field] || 0);
  res.json({ shop, currentOutstanding: balance.toFixed(2), totals: { purchases: amountFor("invoice", "debit"), returns: amountFor("return", "credit"), verifiedPayments: amountFor("payment", "credit") }, ledger });
}));

app.get("/api/profiles/:id", requireAuth, asyncRoute(async (req, res) => {
  const actor = req.session.user;
  if (!["owner", "admin", "cashier"].includes(actor.role) && actor.id !== req.params.id) throw httpError(403, "You can only view your own profile");
  const user = await prisma.user.findUnique({ where: { id: req.params.id }, select: { id: true, name: true, email: true, phone: true, employeeCode: true, role: true, active: true, dsrProfile: true, orderBooker: true } });
  if (!user) throw httpError(404, "Profile not found");
  const shopIds = (await prisma.shop.findMany({ where: user.role === "dsr" ? { assignedDsrId: user.id } : user.role === "order_booker" ? { orderBookerId: user.id } : { id: "__none__" }, select: { id: true } })).map((s) => s.id);
  const [invoices, payments, orders, imports, pickLists] = await Promise.all([
    prisma.invoice.findMany({ where: user.role === "dsr" ? { dsrId: user.id } : user.role === "order_booker" ? { orderBookerId: user.id } : { createdById: user.id }, orderBy: { postedAt: "desc" }, take: 100, include: { shop: { select: { id: true, name: true } } } }),
    prisma.payment.findMany({ where: { shopId: { in: shopIds }, createdById: user.id }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, amount: true, status: true, method: true, createdAt: true } }),
    prisma.order.findMany({ where: user.role === "dsr" ? { dsrId: user.id } : user.role === "order_booker" ? { orderBookerId: user.id } : { bookedById: user.id }, orderBy: { createdAt: "desc" }, take: 100, include: { shop: { select: { id: true, name: true } } } }),
    prisma.documentImport.findMany({ where: { createdById: user.id }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, originalName: true, status: true, createdAt: true } }),
    shopIds.length ? prisma.pickList.findMany({ where: { shopId: { in: shopIds } }, include: { shop: { select: { name: true } }, items: { include: { product: { select: { name: true } } } } }, orderBy: { createdAt: "desc" }, take: 100 }) : Promise.resolve([]),
  ]);
  const daily = new Map(); const monthly = new Map();
  for (const invoice of invoices) {
    const day = invoice.postedAt.toISOString().slice(0, 10); const month = day.slice(0, 7);
    daily.set(day, (daily.get(day) || new Prisma.Decimal(0)).plus(invoice.netAmount));
    monthly.set(month, (monthly.get(month) || new Prisma.Decimal(0)).plus(invoice.netAmount));
  }
  res.json({ user, shops: shopIds, invoices, payments, orders, imports, pickLists,
    invoiceSales: invoices.reduce((sum, i) => sum.plus(i.netAmount), new Prisma.Decimal(0)).toFixed(2),
    pendingOrders: orders.filter((order) => ["pending", "picked"].includes(order.status)).length,
    completedOrders: orders.filter((order) => order.status === "invoiced").length,
    dailyHistory: [...daily].map(([date, value]) => ({ date, sales: value.toFixed(2) })),
    monthlyHistory: [...monthly].map(([month, value]) => ({ month, sales: value.toFixed(2) })),
  });
}));

function optionalDecimal(value, name) {
  if (value === undefined) return undefined;
  if (value === null || String(value).trim() === "") return null;
  return amount(value, name);
}
function rateBreakdownSchema() {
  return {
    baseCartonPrice: z.string().optional(),
    basePiecePrice: z.string().optional(),
    amountForGst: z.string().optional(),
    discountAmount: z.string().optional(),
    gstAmount: z.string().optional(),
    advTaxAmount: z.string().optional(),
  };
}
function buildRateData(input, currentRate = null) {
  const pick = (key, label) => {
    const val = input[key];
    if (val !== undefined && String(val).trim() !== "") return amount(val, label);
    return currentRate?.[key] ?? new Prisma.Decimal(0);
  };
  return {
    cartonRate: pick("cartonRate", "carton rate"),
    pieceRate: pick("pieceRate", "piece rate"),
    baseCartonPrice: pick("baseCartonPrice", "base carton price"),
    basePiecePrice: pick("basePiecePrice", "base piece price"),
    amountForGst: pick("amountForGst", "amount for GST"),
    discountAmount: pick("discountAmount", "discount"),
    gstAmount: pick("gstAmount", "GST"),
    advTaxAmount: pick("advTaxAmount", "advance tax"),
  };
}

app.get("/api/products", requireAuth, asyncRoute(async (_req, res) => {
  const products = await prisma.product.findMany({ where: { active: true }, include: { brand: true, rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } }, orderBy: [{ brand: { name: "asc" } }, { name: "asc" }] });
  res.json({ products });
}));
app.get("/api/products/:id/rates", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const rates = await prisma.productRate.findMany({ where: { productId: req.params.id }, orderBy: { effectiveAt: "desc" }, take: 100 });
  res.json({ rates });
}));
app.post("/api/products/sync-pdf-catalog", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const pdfSkus = new Set(PDF_MASTER_CATALOG.map((row) => row.sku));
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const brandMap = new Map();
    for (const row of PDF_MASTER_CATALOG) {
      if (!brandMap.has(row.brand)) {
        const brand = await tx.brand.upsert({ where: { name: row.brand }, create: { name: row.brand }, update: {} });
        brandMap.set(row.brand, brand);
      }
      const brand = brandMap.get(row.brand);
      const product = await tx.product.upsert({
        where: { sku: row.sku },
        create: { brandId: brand.id, sku: row.sku, name: row.name, unit: row.unit, piecesPerCarton: row.piecesPerCarton, netWeight: row.netWeight, active: true },
        update: { brandId: brand.id, name: row.name, unit: row.unit, piecesPerCarton: row.piecesPerCarton, active: true },
      });
      const latest = await tx.productRate.findFirst({ where: { productId: product.id }, orderBy: { effectiveAt: "desc" } });
      const sameRate = latest &&
        new Prisma.Decimal(latest.pieceRate).eq(row.pieceRate) &&
        new Prisma.Decimal(latest.cartonRate).eq(row.cartonRate) &&
        new Prisma.Decimal(latest.baseCartonPrice).eq(row.baseCartonPrice) &&
        new Prisma.Decimal(latest.basePiecePrice).eq(row.basePiecePrice) &&
        new Prisma.Decimal(latest.amountForGst).eq(row.amountForGst) &&
        new Prisma.Decimal(latest.discountAmount).eq(row.discountAmount) &&
        new Prisma.Decimal(latest.gstAmount).eq(row.gstAmount) &&
        new Prisma.Decimal(latest.advTaxAmount).eq(row.advTaxAmount);
      if (!sameRate) {
        await tx.productRate.create({
          data: {
            productId: product.id,
            effectiveAt: now,
            cartonRate: amount(row.cartonRate, "carton rate"),
            pieceRate: amount(row.pieceRate, "piece rate"),
            baseCartonPrice: amount(row.baseCartonPrice, "base carton price"),
            basePiecePrice: amount(row.basePiecePrice, "base piece price"),
            amountForGst: amount(row.amountForGst, "amount for GST"),
            discountAmount: amount(row.discountAmount, "discount"),
            gstAmount: amount(row.gstAmount, "GST"),
            advTaxAmount: amount(row.advTaxAmount, "advance tax"),
          },
        });
      }
    }
    const nonPdfProducts = await tx.product.findMany({ where: { sku: { notIn: [...pdfSkus] } }, select: { id: true } });
    let deletedOld = 0;
    let archivedOld = 0;
    for (const old of nonPdfProducts) {
      const [invItems, ordItems, retItems, pickItems] = await Promise.all([
        tx.invoiceItem.count({ where: { productId: old.id } }),
        tx.orderItem.count({ where: { productId: old.id } }),
        tx.returnItem.count({ where: { productId: old.id } }),
        tx.pickListItem.count({ where: { productId: old.id } }),
      ]);
      if (invItems + ordItems + retItems + pickItems > 0) {
        await tx.product.update({ where: { id: old.id }, data: { active: false } });
        archivedOld += 1;
      } else {
        await tx.product.delete({ where: { id: old.id } });
        deletedOld += 1;
      }
    }
    const summary = { invoiceNo: PDF_CATALOG_META.invoiceNo, syncedCount: PDF_MASTER_CATALOG.length, deletedOld, archivedOld };
    await audit(tx, req.session.user.id, "products.pdf_catalog_synced", "product", null, summary);
    return summary;
  }, { timeout: 30_000 });
  res.json(result);
}));
app.post("/api/products", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ brand: z.string().trim().min(1).max(100), name: z.string().trim().min(1).max(160), sku: z.string().trim().min(1).max(60), unit: z.string().max(30).optional().default("piece"), piecesPerCarton: z.number().int().positive().max(10000).optional().default(1), netWeight: z.string().nullable().optional(), cartonRate: z.string().optional().default("0"), pieceRate: z.string(), effectiveAt: z.string().optional(), ...rateBreakdownSchema() }).parse(req.body);
  const product = await prisma.$transaction(async (tx) => {
    const brand = await tx.brand.upsert({ where: { name: input.brand }, create: { name: input.brand }, update: {} });
    const created = await tx.product.create({ data: { brandId: brand.id, name: input.name, sku: input.sku, unit: input.unit, piecesPerCarton: input.piecesPerCarton, netWeight: optionalDecimal(input.netWeight, "net weight") } });
    await tx.productRate.create({ data: { productId: created.id, effectiveAt: input.effectiveAt ? parseDate(input.effectiveAt, "effective date") : new Date(), ...buildRateData(input) } });
    await audit(tx, req.session.user.id, "product.created", "product", created.id);
    return created;
  });
  res.status(201).json({ product });
}));
app.patch("/api/products/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(1).max(160).optional(), sku: z.string().trim().min(1).max(60).optional(), brand: z.string().trim().min(1).max(100).optional(), unit: z.string().max(30).optional(), piecesPerCarton: z.number().int().positive().max(10000).optional(), netWeight: z.string().nullable().optional(), cartonRate: z.string().optional(), pieceRate: z.string().optional(), effectiveAt: z.string().optional(), active: z.boolean().optional(), ...rateBreakdownSchema() }).parse(req.body);
  const hasRateChange = ["cartonRate", "pieceRate", "baseCartonPrice", "basePiecePrice", "amountForGst", "discountAmount", "gstAmount", "advTaxAmount"].some((k) => input[k] !== undefined);
  const product = await prisma.$transaction(async (tx) => {
    const existing = await tx.product.findUnique({ where: { id: req.params.id } });
    if (!existing) throw httpError(404, "Product not found");
    const brand = input.brand ? await tx.brand.upsert({ where: { name: input.brand }, create: { name: input.brand }, update: {} }) : null;
    const netWeight = input.netWeight !== undefined ? optionalDecimal(input.netWeight, "net weight") : undefined;
    const updated = await tx.product.update({ where: { id: existing.id }, data: { name: input.name, sku: input.sku, unit: input.unit, piecesPerCarton: input.piecesPerCarton, netWeight, active: input.active, brandId: brand?.id } });
    if (hasRateChange) {
      const currentRate = await tx.productRate.findFirst({ where: { productId: existing.id, effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" } });
      await tx.productRate.create({ data: { productId: existing.id, effectiveAt: input.effectiveAt ? parseDate(input.effectiveAt, "effective date") : new Date(), ...buildRateData(input, currentRate) } });
    }
    await audit(tx, req.session.user.id, "product.updated", "product", updated.id, { fields: Object.keys(input) });
    return updated;
  });
  res.json({ product });
}));
app.delete("/api/products/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const existing = await prisma.product.findUnique({ where: { id: req.params.id } });
  if (!existing) throw httpError(404, "Product not found");
  const [invItems, ordItems, retItems, pickItems] = await Promise.all([
    prisma.invoiceItem.count({ where: { productId: existing.id } }),
    prisma.orderItem.count({ where: { productId: existing.id } }),
    prisma.returnItem.count({ where: { productId: existing.id } }),
    prisma.pickListItem.count({ where: { productId: existing.id } }),
  ]);
  const linked = invItems + ordItems + retItems + pickItems;
  if (linked > 0) {
    await prisma.$transaction(async (tx) => {
      await tx.product.update({ where: { id: existing.id }, data: { active: false } });
      await audit(tx, req.session.user.id, "product.deactivated", "product", existing.id, { name: existing.name, sku: existing.sku, linked });
    });
    return res.json({ mode: "deactivated", message: `${existing.name} is used in ${linked} line items and was archived.` });
  }
  await prisma.$transaction(async (tx) => {
    await tx.product.delete({ where: { id: existing.id } });
    await audit(tx, req.session.user.id, "product.deleted", "product", existing.id, { name: existing.name, sku: existing.sku });
  });
  res.json({ mode: "deleted", message: `${existing.name} was deleted.` });
}));
app.get("/api/schemes", requireAuth, asyncRoute(async (req, res) => {
  const schemes = await prisma.scheme.findMany({ where: { active: true }, include: { products: { include: { product: true } } }, orderBy: { name: "asc" } });
  if (!req.query.shopId) return res.json({ schemes });
  await assertShopAccess(req.session.user, String(req.query.shopId));
  const shopSchemes = await prisma.shopScheme.findMany({ where: { shopId: String(req.query.shopId) } });
  const states = new Map(shopSchemes.map((s) => [s.schemeId, s.enabled]));
  res.json({ schemes: schemes.map((s) => ({ ...s, enabledForShop: states.get(s.id) ?? false })) });
}));
app.post("/api/schemes", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(2).max(120), description: z.string().max(400).optional(), productRules: z.array(z.object({ productId: z.string(), freePieces: z.number().int().min(0), discountPercent: z.string().optional().default("0") })).default([]) }).parse(req.body);
  const scheme = await prisma.scheme.create({ data: { name: input.name, description: optionalText(input.description, 400), products: { create: input.productRules.map((rule) => ({ productId: rule.productId, freePieces: rule.freePieces, discountPercent: amount(rule.discountPercent, "scheme discount") })) } }, include: { products: true } });
  await audit(prisma, req.session.user.id, "scheme.created", "scheme", scheme.id);
  res.status(201).json({ scheme });
}));
app.patch("/api/schemes/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(2).max(120).optional(), description: z.string().max(400).nullable().optional(), active: z.boolean().optional() }).parse(req.body);
  const existing = await prisma.scheme.findUnique({ where: { id: req.params.id } });
  if (!existing) throw httpError(404, "Scheme not found");
  const scheme = await prisma.$transaction(async (tx) => {
    const updated = await tx.scheme.update({ where: { id: existing.id }, data: { name: input.name, description: input.description === undefined ? undefined : optionalText(input.description, 400), active: input.active } });
    await audit(tx, req.session.user.id, "scheme.updated", "scheme", updated.id, { fields: Object.keys(input) });
    return updated;
  });
  res.json({ scheme });
}));
app.delete("/api/schemes/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const existing = await prisma.scheme.findUnique({ where: { id: req.params.id } });
  if (!existing) throw httpError(404, "Scheme not found");
  const used = await prisma.invoiceItem.count({ where: { schemeId: existing.id } });
  if (used > 0) {
    await prisma.$transaction(async (tx) => {
      await tx.scheme.update({ where: { id: existing.id }, data: { active: false } });
      await audit(tx, req.session.user.id, "scheme.deactivated", "scheme", existing.id, { name: existing.name, used });
    });
    return res.json({ mode: "deactivated", message: `Scheme ${existing.name} is used on ${used} invoice lines and was deactivated.` });
  }
  await prisma.$transaction(async (tx) => {
    await tx.scheme.delete({ where: { id: existing.id } });
    await audit(tx, req.session.user.id, "scheme.deleted", "scheme", existing.id, { name: existing.name });
  });
  res.json({ mode: "deleted", message: `Scheme ${existing.name} deleted.` });
}));
app.put("/api/shops/:shopId/schemes/:schemeId", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  await assertShopAccess(req.session.user, req.params.shopId);
  const enabled = z.object({ enabled: z.boolean() }).parse(req.body).enabled;
  const row = await prisma.shopScheme.upsert({ where: { shopId_schemeId: { shopId: req.params.shopId, schemeId: req.params.schemeId } }, create: { shopId: req.params.shopId, schemeId: req.params.schemeId, enabled }, update: { enabled } });
  await audit(prisma, req.session.user.id, "shop.scheme.updated", "shop_scheme", `${req.params.shopId}:${req.params.schemeId}`, { enabled });
  res.json({ shopScheme: row });
}));

app.get("/api/orders", requireAuth, asyncRoute(async (req, res) => {
  const where = { shopId: { in: (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id) }, status: req.query.status || undefined };
  const orders = await prisma.order.findMany({ where, include: { shop: { select: { name: true } }, items: { include: { product: { include: { brand: true } } } }, invoice: { select: { id: true, invoiceNo: true } }, pickList: { select: { id: true, status: true } } }, orderBy: { createdAt: "desc" }, take: 200 });
  res.json({ orders });
}));
app.post("/api/orders", requireAuth, requireRole("owner", "admin", "order_booker", "dsr"), asyncRoute(async (req, res) => {
  const input = z.object({ shopId: z.string(), notes: z.string().max(500).optional(), items: z.array(z.object({ productId: z.string(), quantity: z.number().int().positive().max(1000000), rate: z.string().optional() })).min(1).max(200) }).parse(req.body);
  await assertShopAccess(req.session.user, input.shopId);
  const order = await prisma.$transaction(async (tx) => {
    const items = [];
    let bookedValue = new Prisma.Decimal(0);
    for (const item of input.items) {
      const product = await tx.product.findUnique({ where: { id: item.productId }, include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } } });
      if (!product?.active) throw httpError(400, "A selected product is unavailable");
      const rate = amount(item.rate ?? product.rates[0]?.pieceRate?.toString() ?? "0", "rate");
      const lineTotal = rate.mul(item.quantity).toDecimalPlaces(2);
      bookedValue = bookedValue.plus(lineTotal);
      items.push({ productId: item.productId, quantity: item.quantity, rate, lineTotal });
    }
    const created = await tx.order.create({ data: { shopId: input.shopId, bookedById: req.session.user.id, dsrId: req.session.user.role === "dsr" ? req.session.user.id : undefined, orderBookerId: req.session.user.role === "order_booker" ? req.session.user.id : undefined, bookedValue: bookedValue.toDecimalPlaces(2), notes: optionalText(input.notes, 500), items: { create: items } }, include: { items: true } });
    await audit(tx, req.session.user.id, "order.created", "order", created.id, { bookedValue: created.bookedValue.toString() });
    return created;
  });
  res.status(201).json({ order });
}));
app.patch("/api/orders/:id/status", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({ status: z.enum(["pending", "picked", "cancelled"]) }).parse(req.body);
  const order = await prisma.order.findUnique({ where: { id: req.params.id } });
  if (!order || !(await prisma.shop.findFirst({ where: { id: order.shopId, ...accessibleShopWhere(req.session.user) } }))) throw httpError(404, "Order not found");
  if (order.status === "invoiced") throw httpError(409, "An invoiced order cannot be changed");
  const updated = await prisma.order.update({ where: { id: order.id }, data: { status: input.status } });
  await audit(prisma, req.session.user.id, "order.status.changed", "order", updated.id, { status: input.status });
  res.json({ order: updated });
}));
app.patch("/api/orders/:id", requireAuth, requireRole("owner", "admin", "order_booker", "dsr"), asyncRoute(async (req, res) => {
  const input = z.object({ notes: z.string().max(500).nullable().optional(), productId: z.string().optional(), quantity: z.number().int().positive().max(1_000_000).optional() }).parse(req.body);
  const existing = await prisma.order.findUnique({ where: { id: req.params.id }, include: { items: true } });
  if (!existing || !(await prisma.shop.findFirst({ where: { id: existing.shopId, ...accessibleShopWhere(req.session.user) } }))) throw httpError(404, "Order not found");
  if (existing.status !== "pending") throw httpError(409, "Only pending orders can be edited");
  const updated = await prisma.$transaction(async (tx) => {
    let bookedValue = existing.bookedValue;
    if (input.productId && input.quantity) {
      const product = await tx.product.findUnique({ where: { id: input.productId }, include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } } });
      if (!product?.active) throw httpError(400, "Selected product is unavailable");
      const rate = amount(product.rates[0]?.pieceRate?.toString() ?? "0", "rate");
      const lineTotal = rate.mul(input.quantity).toDecimalPlaces(2);
      await tx.orderItem.deleteMany({ where: { orderId: existing.id } });
      await tx.orderItem.create({ data: { orderId: existing.id, productId: product.id, quantity: input.quantity, rate, lineTotal } });
      bookedValue = lineTotal;
    }
    const row = await tx.order.update({ where: { id: existing.id }, data: { notes: input.notes === undefined ? undefined : optionalText(input.notes, 500), bookedValue }, include: { items: true } });
    await audit(tx, req.session.user.id, "order.updated", "order", row.id, { fields: Object.keys(input), bookedValue: bookedValue.toString() });
    return row;
  });
  res.json({ order: updated });
}));
app.delete("/api/orders/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const existing = await prisma.order.findUnique({ where: { id: req.params.id }, include: { invoice: { select: { id: true } }, pickList: { select: { id: true } } } });
  if (!existing) throw httpError(404, "Order not found");
  if (existing.status === "invoiced" || existing.invoice) throw httpError(409, "Cannot delete an invoiced order");
  await prisma.$transaction(async (tx) => {
    if (existing.pickList) await tx.pickList.delete({ where: { id: existing.pickList.id } });
    await tx.order.delete({ where: { id: existing.id } });
    await audit(tx, req.session.user.id, "order.deleted", "order", existing.id, { bookedValue: existing.bookedValue.toString() });
  });
  res.json({ message: "Order deleted." });
}));
app.get("/api/pick-lists", requireAuth, asyncRoute(async (req, res) => {
  const shopIds = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const pickLists = await prisma.pickList.findMany({ where: { shopId: { in: shopIds }, status: req.query.status || undefined }, include: { shop: { select: { id: true, name: true } }, items: { include: { product: { select: { name: true, sku: true } } } } }, orderBy: { createdAt: "desc" }, take: 200 });
  res.json({ pickLists });
}));
app.post("/api/orders/:id/pick-list", requireAuth, requireRole("owner", "admin", "cashier", "dsr"), asyncRoute(async (req, res) => {
  const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: { items: { include: { product: true } } } });
  if (!order || !(await prisma.shop.findFirst({ where: { id: order.shopId, ...accessibleShopWhere(req.session.user) } }))) throw httpError(404, "Order not found");
  if (!["pending", "picked"].includes(order.status)) throw httpError(409, "This order cannot be added to a pick list");
  const pickList = await prisma.$transaction(async (tx) => {
    const created = await tx.pickList.create({ data: { orderId: order.id, shopId: order.shopId, createdById: req.session.user.id, status: "pending", items: { create: order.items.map((item) => ({ productId: item.productId, quantity: item.quantity, cartons: Math.floor(item.quantity / item.product.piecesPerCarton), pieces: item.quantity % item.product.piecesPerCarton })) } }, include: { items: true } });
    await tx.order.update({ where: { id: order.id }, data: { status: "picked" } });
    await audit(tx, req.session.user.id, "pick_list.created", "pick_list", created.id, { orderId: order.id });
    return created;
  });
  res.status(201).json({ pickList });
}));
app.patch("/api/pick-lists/:id/status", requireAuth, requireRole("owner", "admin", "cashier", "dsr"), asyncRoute(async (req, res) => {
  const status = z.object({ status: z.enum(["pending", "completed", "cancelled"]) }).parse(req.body).status;
  const existing = await prisma.pickList.findUnique({ where: { id: req.params.id } });
  if (!existing || !(await prisma.shop.findFirst({ where: { id: existing.shopId, ...accessibleShopWhere(req.session.user) } }))) throw httpError(404, "Pick list not found");
  if (existing.status !== "pending") throw httpError(409, "Pick list is already closed");
  const updated = await prisma.$transaction(async (tx) => { const row = await tx.pickList.update({ where: { id: existing.id }, data: { status } }); await audit(tx, req.session.user.id, "pick_list.status.changed", "pick_list", row.id, { status }); return row; });
  res.json({ pickList: updated });
}));

app.get("/api/returns", requireAuth, asyncRoute(async (req, res) => {
  const shopIds = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const returns = await prisma.returnRecord.findMany({ where: { shopId: { in: shopIds }, status: req.query.status || undefined }, include: { shop: { select: { id: true, name: true } }, items: { include: { product: { include: { brand: true } } } }, createdBy: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 200 });
  res.json({ returns });
}));

async function createInvoice({ actor, shopId, customShop, lines, taxPercent, discountAmount, orderId, notes, idempotencyKey }) {
  const key = idempotencyKey || randomKey();
  const previous = await prisma.invoice.findUnique({ where: { idempotencyKey: key }, include: { items: { include: { product: { include: { brand: true } } } }, shop: true } });
  if (previous) {
    if (previous.createdById !== actor.id || (shopId && previous.shopId !== shopId)) throw httpError(409, "Idempotency key is already in use");
    await assertShopAccess(actor, previous.shopId);
    return previous;
  }
  return prisma.$transaction(async (tx) => {
    let shop;
    if (shopId) {
      shop = await tx.shop.findFirst({ where: { id: shopId, ...accessibleShopWhere(actor) } });
      if (!shop) throw httpError(404, "Shop not found");
    } else if (customShop) {
      const dsrId = actor.role === "dsr" ? actor.id : optionalText(customShop.assignedDsrId, 120);
      const bookerId = actor.role === "order_booker" ? actor.id : optionalText(customShop.orderBookerId, 120);
      if (dsrId && !(await tx.user.findFirst({ where: { id: dsrId, role: "dsr", active: true }, select: { id: true } }))) throw httpError(400, "Assigned DSR is not an active DSR account");
      if (bookerId && !(await tx.user.findFirst({ where: { id: bookerId, role: "order_booker", active: true }, select: { id: true } }))) throw httpError(400, "Assigned order booker is not an active order booker account");
      shop = await tx.shop.create({ data: { name: text(customShop.name, "Shop name", 140), ownerName: optionalText(customShop.ownerName, 140), phone: optionalText(customShop.phone, 40), address: optionalText(customShop.address, 400), assignedDsrId: dsrId, orderBookerId: bookerId } });
      await audit(tx, actor.id, "shop.created.from_bill", "shop", shop.id);
    } else throw httpError(400, "Choose an existing shop or enter a new shop");
    let invoiceLines = [];
    for (const line of lines) {
      const product = await tx.product.findUnique({ where: { id: line.productId }, include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } } });
      if (!product?.active) throw httpError(400, "A selected product is unavailable");
      let schemeProduct = null;
      if (line.schemeEnabled) {
        if (!line.schemeId) throw httpError(400, "Select an applicable customer scheme or disable schemes for this bill");
        const [shopScheme, productRule] = await Promise.all([
          tx.shopScheme.findUnique({ where: { shopId_schemeId: { shopId: shop.id, schemeId: line.schemeId } } }),
          tx.schemeProduct.findUnique({ where: { schemeId_productId: { schemeId: line.schemeId, productId: product.id } } }),
        ]);
        if (!shopScheme?.enabled || !productRule) throw httpError(400, "The selected scheme is not enabled for this shop and product");
        schemeProduct = productRule;
      }
      const quantity = positiveInteger(line.quantity, "Quantity");
      const cartons = Number(line.cartons || 0); const pieces = Number(line.pieces || 0);
      if (!Number.isSafeInteger(cartons) || cartons < 0 || !Number.isSafeInteger(pieces) || pieces < 0) throw httpError(400, "Carton and piece counts must be positive whole numbers");
      if ((cartons || pieces) && cartons * product.piecesPerCarton + pieces !== quantity) throw httpError(400, "Quantity does not match cartons and loose pieces");
      const rate = amount(line.unitRate ?? product.rates[0]?.pieceRate?.toString() ?? "0", "rate");
      const grossAmount = rate.mul(quantity).toDecimalPlaces(2);
      let discount = amount(line.discountAmount ?? "0", "line discount");
      if (schemeProduct) discount = discount.plus(grossAmount.mul(schemeProduct.discountPercent).div(100).toDecimalPlaces(2));
      if (discount.greaterThan(grossAmount)) throw httpError(400, "Combined line and scheme discounts cannot exceed gross amount");
      invoiceLines.push({ product, quantity, rate, grossAmount, discount, cartons, pieces, freePieces: schemeProduct?.freePieces || 0, schemeEnabled: Boolean(line.schemeEnabled), schemeId: line.schemeEnabled ? optionalText(line.schemeId, 120) : null });
    }
    const totals = calculateInvoice(invoiceLines.map((line) => ({ quantity: line.quantity, unitRate: line.rate.toString(), discountAmount: line.discount.toString() })), taxPercent, discountAmount);
    const invoiceNo = `SB-${new Date().toISOString().slice(2, 10).replaceAll("-", "")}-${randomBytes(3).toString("hex").toUpperCase()}`;
    const invoice = await tx.invoice.create({ data: { invoiceNo, idempotencyKey: key, shopId: shop.id, orderId: orderId || undefined, dsrId: actor.role === "dsr" ? actor.id : undefined, orderBookerId: actor.role === "order_booker" ? actor.id : shop.orderBookerId || undefined, createdById: actor.id, grossAmount: amount(totals.grossAmount), taxPercent: amount(taxPercent || "0", "tax percentage"), taxAmount: amount(totals.taxAmount), discountAmount: amount(totals.discountAmount), netAmount: amount(totals.netAmount), notes: optionalText(notes, 500), items: { create: invoiceLines.map((line, index) => ({ productId: line.product.id, schemeId: line.schemeId, quantity: line.quantity, cartons: line.cartons, pieces: line.pieces, freePieces: line.freePieces, unitRate: line.rate, grossAmount: amount(totals.lineTotals[index].grossAmount), discountAmount: amount(totals.lineTotals[index].discountAmount), schemeEnabled: line.schemeEnabled })) } }, include: { items: { include: { product: { include: { brand: true } } } }, shop: true } });
    await tx.shopLedger.create({ data: { shopId: shop.id, referenceType: "invoice", referenceId: invoice.id, description: `Invoice ${invoice.invoiceNo}`, debit: invoice.netAmount } });
    for (const line of invoiceLines) {
      await recordStockMovement(tx, {
        productId: line.product.id,
        type: "sale",
        quantityDelta: -(line.quantity + line.freePieces),
        unitCost: line.rate,
        referenceType: "invoice",
        referenceId: invoice.id,
        note: `Invoice ${invoice.invoiceNo} · ${shop.name}`,
        createdById: actor.id,
        occurredAt: invoice.postedAt,
      });
    }
    if (orderId) {
      const order = await tx.order.findFirst({ where: { id: orderId, shopId: shop.id, status: { in: ["pending", "picked"] } } });
      if (!order) throw httpError(409, "Order is not available for invoicing");
      await tx.order.update({ where: { id: order.id }, data: { status: "invoiced" } });
    }
    await audit(tx, actor.id, "invoice.posted", "invoice", invoice.id, { invoiceNo: invoice.invoiceNo, netAmount: invoice.netAmount.toString(), idempotencyKey: key });
    return invoice;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

app.get("/api/invoices", requireAuth, asyncRoute(async (req, res) => {
  const shopIds = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const invoices = await prisma.invoice.findMany({ where: { shopId: { in: shopIds }, ...(req.query.dsrId ? { dsrId: String(req.query.dsrId) } : {}), ...(req.query.orderBookerId ? { orderBookerId: String(req.query.orderBookerId) } : {}) }, include: { shop: { select: { id: true, name: true } }, dsr: { select: { id: true, name: true } }, items: { include: { product: { include: { brand: true } } } } }, orderBy: { postedAt: "desc" }, take: 200 });
  res.json({ invoices });
}));
app.patch("/api/invoices/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ notes: z.string().max(500).nullable().optional(), postedAt: z.string().optional(), dsrId: z.string().nullable().optional() }).parse(req.body);
  const existing = await prisma.invoice.findUnique({ where: { id: req.params.id } });
  if (!existing) throw httpError(404, "Invoice not found");
  if (input.dsrId && !(await prisma.user.findFirst({ where: { id: input.dsrId, role: "dsr", active: true }, select: { id: true } }))) throw httpError(400, "Assigned DSR is not an active DSR account");
  const nextPostedAt = input.postedAt ? parseDate(input.postedAt, "invoice date") : undefined;
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.invoice.update({
      where: { id: existing.id },
      data: {
        notes: input.notes === undefined ? undefined : optionalText(input.notes, 500),
        dsrId: input.dsrId === undefined ? undefined : input.dsrId,
        postedAt: nextPostedAt,
      },
    });
    if (nextPostedAt) {
      await tx.shopLedger.updateMany({
        where: { shopId: existing.shopId, referenceType: "invoice", referenceId: existing.id },
        data: { occurredAt: nextPostedAt },
      });
    }
    await audit(tx, req.session.user.id, "invoice.updated", "invoice", row.id, { invoiceNo: existing.invoiceNo, fields: Object.keys(input) });
    return row;
  });
  res.json({ invoice: updated });
}));
app.delete("/api/invoices/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const existing = await prisma.invoice.findUnique({ where: { id: req.params.id }, include: { items: true } });
  if (!existing) throw httpError(404, "Invoice not found");
  const [clearedPayments, approvedReturns] = await Promise.all([
    prisma.payment.count({ where: { invoiceId: existing.id, status: "cleared" } }),
    prisma.returnRecord.count({ where: { invoiceId: existing.id, status: "approved" } }),
  ]);
  if (clearedPayments > 0 || approvedReturns > 0) throw httpError(409, "Cannot delete an invoice with cleared payments or approved returns. Remove or reverse those first.");
  await prisma.$transaction(async (tx) => {
    for (const item of existing.items) {
      await recordStockMovement(tx, {
        productId: item.productId,
        type: "adjustment",
        quantityDelta: item.quantity + item.freePieces,
        unitCost: item.unitRate,
        referenceType: "invoice_delete",
        referenceId: existing.id,
        note: `Reversed deleted invoice ${existing.invoiceNo}`,
        createdById: req.session.user.id,
      });
    }
    await tx.shopLedger.deleteMany({ where: { shopId: existing.shopId, referenceType: "invoice", referenceId: existing.id } });
    await tx.invoiceItem.deleteMany({ where: { invoiceId: existing.id } });
    await tx.invoice.delete({ where: { id: existing.id } });
    if (existing.orderId) await tx.order.update({ where: { id: existing.orderId }, data: { status: "picked" } }).catch(() => {});
    await audit(tx, req.session.user.id, "invoice.deleted", "invoice", existing.id, { invoiceNo: existing.invoiceNo, netAmount: existing.netAmount.toString() });
  });
  res.json({ message: `Invoice ${existing.invoiceNo} deleted and reversed from shop ledger.` });
}));
app.post("/api/invoices", requireAuth, requireRole("owner", "admin", "order_booker", "dsr", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({ shopId: z.string().optional(), customShop: z.object({ name: z.string(), ownerName: z.string().optional(), phone: z.string().optional(), address: z.string().optional(), assignedDsrId: z.string().optional(), orderBookerId: z.string().optional() }).optional(), lines: z.array(z.object({ productId: z.string(), quantity: z.number().int().positive(), cartons: z.number().int().min(0).optional(), pieces: z.number().int().min(0).optional(), unitRate: z.string().optional(), discountAmount: z.string().optional(), schemeEnabled: z.boolean().optional(), schemeId: z.string().optional() })).min(1).max(200), taxPercent: z.string().optional().default("0"), discountAmount: z.string().optional().default("0"), orderId: z.string().optional(), notes: z.string().max(500).optional(), idempotencyKey: z.string().max(100).optional() }).parse(req.body);
  const invoice = await createInvoice({ actor: req.session.user, ...input, idempotencyKey: input.idempotencyKey || req.get("idempotency-key") });
  res.status(201).json({ invoice });
}));
function fmtPdfMoney(val) {
  return `Rs ${Number(val || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function drawScanBillHeader(doc, { badge = "VERIFIED COPY", subtitle = "Distributor Billing & Pick List System", pageWidth = 523 } = {}) {
  const left = doc.page.margins.left;
  const top = doc.y;
  // Branded teal rounded logo badge with bold white "S"
  doc.save();
  doc.roundedRect(left, top, 36, 36, 9).fill("#0f766e");
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(20).text("S", left, top + 9, { width: 36, align: "center" });
  doc.restore();
  // Wordmark + subtitle
  doc.fillColor("#0a3330").font("Helvetica-Bold").fontSize(17).text("ScanBill Studio", left + 46, top + 2, { lineBreak: false });
  doc.fillColor("#647874").font("Helvetica").fontSize(9).text(subtitle, left + 46, top + 22, { lineBreak: false });
  // Right-aligned pill badge + timestamp
  const badgeW = 148;
  const badgeX = left + pageWidth - badgeW;
  doc.save();
  doc.roundedRect(badgeX, top + 1, badgeW, 18, 9).fill("#e6f5ef");
  doc.roundedRect(badgeX, top + 1, badgeW, 18, 9).strokeColor("#9fd7bc").lineWidth(0.75).stroke();
  doc.fillColor("#0f6b47").font("Helvetica-Bold").fontSize(7.5).text(badge, badgeX, top + 6.5, { width: badgeW, align: "center" });
  doc.restore();
  const stamp = new Date().toLocaleString("en-PK", { timeZone: "Asia/Karachi", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  doc.fillColor("#647874").font("Helvetica").fontSize(7.5).text(`Generated: ${stamp}`, badgeX, top + 23, { width: badgeW, align: "right" });
  // Divider
  const divY = top + 46;
  doc.save();
  doc.moveTo(left, divY).lineTo(left + pageWidth, divY).strokeColor("#0f766e").lineWidth(1.5).stroke();
  doc.restore();
  doc.y = divY + 12;
  doc.fillColor("#132a27").font("Helvetica");
}

app.get("/api/invoices/:id/pdf", requireAuth, asyncRoute(async (req, res) => {
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id }, include: { shop: true, dsr: { select: { name: true } }, items: { include: { product: { include: { brand: true } } } }, createdBy: { select: { name: true } } } });
  if (!invoice || !(await prisma.shop.findFirst({ where: { id: invoice.shopId, ...accessibleShopWhere(req.session.user) } }))) throw httpError(404, "Invoice not found");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=ScanBill-${invoice.invoiceNo}.pdf`);
  const doc = new PDFDocument({ size: "A4", margin: 36 });
  doc.pipe(res);
  const left = 36, width = 523;
  drawScanBillHeader(doc, { badge: "VERIFIED INVOICE", subtitle: "Official Billing Copy", pageWidth: width });
  // Meta box
  const boxY = doc.y;
  doc.save();
  doc.roundedRect(left, boxY, width, 54, 6).fillAndStroke("#f4faf7", "#cfe3db");
  doc.restore();
  doc.font("Helvetica-Bold").fontSize(9).fillColor("#647874").text("INVOICE NO", left + 12, boxY + 10).text("DATE", left + 190, boxY + 10).text("SHOP", left + 310, boxY + 10);
  doc.font("Helvetica-Bold").fontSize(10.5).fillColor("#132a27").text(invoice.invoiceNo, left + 12, boxY + 23, { width: 170 }).text(invoice.postedAt.toLocaleDateString("en-PK"), left + 190, boxY + 23, { width: 110 }).text(invoice.shop.name, left + 310, boxY + 23, { width: 200 });
  if (invoice.dsr?.name || invoice.shop.phone) {
    doc.font("Helvetica").fontSize(8.5).fillColor("#4b635e").text(`DSR: ${invoice.dsr?.name || "—"}   ·   Contact: ${invoice.shop.ownerName || "—"} ${invoice.shop.phone || ""}`, left + 12, boxY + 39, { width: width - 24 });
  }
  doc.y = boxY + 68;
  // Items header
  const y0 = doc.y;
  doc.save().rect(left, y0, width, 20).fill("#eef6f2").restore();
  doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#35524c")
    .text("Brand / Product", left + 8, y0 + 6, { width: 255 })
    .text("Qty", left + 270, y0 + 6, { width: 55, align: "right" })
    .text("Rate (Rs)", left + 335, y0 + 6, { width: 80, align: "right" })
    .text("Gross (Rs)", left + 425, y0 + 6, { width: 90, align: "right" });
  doc.y = y0 + 24;
  for (const item of invoice.items) {
    if (doc.y > 740) doc.addPage();
    const ry = doc.y;
    doc.font("Helvetica").fontSize(9).fillColor("#132a27")
      .text(`${item.product.brand.name} · ${item.product.name}`, left + 8, ry, { width: 255 })
      .text(String(item.quantity), left + 270, ry, { width: 55, align: "right" })
      .text(Number(item.unitRate).toFixed(2), left + 335, ry, { width: 80, align: "right" })
      .text(Number(item.grossAmount).toFixed(2), left + 425, ry, { width: 90, align: "right" });
    const nextY = ry + 18;
    doc.save().moveTo(left, nextY - 2).lineTo(left + width, nextY - 2).strokeColor("#e5eee9").lineWidth(0.5).stroke().restore();
    doc.y = nextY;
  }
  doc.moveDown(0.8);
  const sumX = left + width - 220;
  const sumY = doc.y;
  doc.save().roundedRect(sumX, sumY, 220, 74, 6).fillAndStroke("#f4faf7", "#cfe3db").restore();
  doc.font("Helvetica").fontSize(9).fillColor("#4b635e")
    .text("Gross amount:", sumX + 12, sumY + 10).text(fmtPdfMoney(invoice.grossAmount), sumX + 12, sumY + 10, { width: 196, align: "right" })
    .text(`Tax (${Number(invoice.taxPercent).toFixed(2)}%):`, sumX + 12, sumY + 25).text(fmtPdfMoney(invoice.taxAmount), sumX + 12, sumY + 25, { width: 196, align: "right" })
    .text("Discount:", sumX + 12, sumY + 40).text(fmtPdfMoney(invoice.discountAmount), sumX + 12, sumY + 40, { width: 196, align: "right" });
  doc.save().moveTo(sumX + 10, sumY + 53).lineTo(sumX + 210, sumY + 53).strokeColor("#cfe3db").lineWidth(0.75).stroke().restore();
  doc.font("Helvetica-Bold").fontSize(11).fillColor("#0a3330")
    .text("Final amount:", sumX + 12, sumY + 57).text(fmtPdfMoney(invoice.netAmount), sumX + 12, sumY + 57, { width: 196, align: "right" });
  doc.y = sumY + 90;
  if (invoice.notes) doc.font("Helvetica").fontSize(8.5).fillColor("#647874").text(`Notes: ${invoice.notes}`, left, doc.y, { width });
  doc.font("Helvetica").fontSize(8).fillColor("#849692").text("ScanBill Studio · Official verified invoice copy", left, 790, { width, align: "center" });
  doc.end();
}));

app.get("/api/payments", requireAuth, asyncRoute(async (req, res) => {
  const shopIds = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const payments = await prisma.payment.findMany({ where: { shopId: { in: shopIds }, status: req.query.status || undefined }, include: { shop: { select: { id: true, name: true } }, createdBy: { select: { id: true, name: true } }, proof: { select: { id: true, mimeType: true } }, denominations: true }, orderBy: { createdAt: "desc" }, take: 200 });
  res.json({ payments });
}));
app.post("/api/payments", requireAuth, requireRole("owner", "admin", "cashier", "order_booker", "dsr"), upload.single("proof"), asyncRoute(async (req, res) => {
  let storedPath;
  try {
    const input = z.object({ shopId: z.string(), invoiceId: z.string().optional(), idempotencyKey: z.string().min(12).max(100), method: z.enum(["cash", "bank_transfer", "mobile_wallet", "cheque", "other"]), amount: z.string().optional(), reference: z.string().max(100).optional(), paymentDate: z.string().optional(), expectedClearanceAt: z.string().optional(), denominations: z.string().optional() }).parse(req.body);
    await assertShopAccess(req.session.user, input.shopId);
    if (input.method !== "cash" && !req.file) throw httpError(400, "Upload proof for an online or bank payment");
    let totalAmount;
    let denominations = [];
    if (input.method === "cash") {
      const counts = input.denominations ? JSON.parse(input.denominations) : {};
      const totals = calculateCashTotal(counts);
      totalAmount = amount(totals.total, "cash total");
      denominations = totals.lines;
      if (input.amount && !totalAmount.equals(amount(input.amount, "cash total"))) throw httpError(400, "Cash total does not match denomination counts");
    } else totalAmount = amount(input.amount, "payment amount");
    if (!totalAmount.greaterThan(0)) throw httpError(400, "Payment amount must be greater than zero");
    if (req.file) { storedPath = req.file.path; await validateUploadSignature(req.file, ["application/pdf", "image/jpeg", "image/png"]); const sha = await sha256File(storedPath); req.file.sha256 = sha; }
    if (input.invoiceId) {
      const invoice = await prisma.invoice.findFirst({ where: { id: input.invoiceId, shopId: input.shopId } });
      if (!invoice) throw httpError(400, "Invoice does not belong to the selected shop");
    }
    const payment = await prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({ data: { shopId: input.shopId, invoiceId: input.invoiceId || undefined, createdById: req.session.user.id, idempotencyKey: input.idempotencyKey, method: input.method, amount: totalAmount, reference: optionalText(input.reference, 100), paymentDate: input.paymentDate ? parseDate(input.paymentDate, "payment date") : new Date(), expectedClearanceAt: input.expectedClearanceAt ? parseDate(input.expectedClearanceAt, "expected clearance date") : undefined, status: "pending", denominations: denominations.length ? { create: denominations.map((line) => ({ denomination: line.denomination, noteCount: line.noteCount })) } : undefined, proof: req.file ? { create: { filePath: storedPath, mimeType: req.file.mimetype, sha256: req.file.sha256 } } : undefined } });
      await audit(tx, req.session.user.id, "payment.submitted", "payment", created.id, { method: created.method, amount: created.amount.toString() });
      return created;
    });
    res.status(201).json({ payment });
  } catch (error) {
    if (storedPath) await unlink(storedPath).catch(() => {});
    throw error;
  }
}));
app.patch("/api/payments/:id/review", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ status: z.enum(["cleared", "rejected", "under_review"]), notes: z.string().max(500).optional() }).parse(req.body);
  const payment = await prisma.$transaction(async (tx) => {
    const existing = await tx.payment.findUnique({ where: { id: req.params.id } });
    if (!existing || !["pending", "under_review"].includes(existing.status)) throw httpError(409, "Payment is not awaiting review");
    const updated = await tx.payment.update({ where: { id: existing.id }, data: { status: input.status, reviewedById: req.session.user.id, verificationNotes: optionalText(input.notes, 500), clearedAt: input.status === "cleared" ? new Date() : undefined } });
    if (input.status === "cleared") await tx.shopLedger.create({ data: { shopId: existing.shopId, referenceType: "payment", referenceId: existing.id, description: `Verified ${existing.method} collection`, credit: existing.amount } });
    await audit(tx, req.session.user.id, "payment.reviewed", "payment", existing.id, { status: input.status });
    return updated;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  res.json({ payment });
}));
app.patch("/api/payments/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ method: z.enum(["cash", "bank_transfer", "mobile_wallet", "cheque", "other"]).optional(), amount: z.string().optional(), reference: z.string().max(100).nullable().optional(), paymentDate: z.string().optional(), expectedClearanceAt: z.string().nullable().optional() }).parse(req.body);
  const existing = await prisma.payment.findUnique({ where: { id: req.params.id } });
  if (!existing) throw httpError(404, "Payment not found");
  if (!["pending", "under_review"].includes(existing.status)) throw httpError(409, "Only pending or under-review payments can be edited");
  const nextAmount = input.amount !== undefined ? amount(input.amount, "payment amount") : undefined;
  if (nextAmount && !nextAmount.greaterThan(0)) throw httpError(400, "Payment amount must be greater than zero");
  const payment = await prisma.$transaction(async (tx) => {
    const updated = await tx.payment.update({
      where: { id: existing.id },
      data: {
        method: input.method,
        amount: nextAmount,
        reference: input.reference === undefined ? undefined : optionalText(input.reference, 100),
        paymentDate: input.paymentDate ? parseDate(input.paymentDate, "payment date") : undefined,
        expectedClearanceAt: input.expectedClearanceAt === undefined ? undefined : (input.expectedClearanceAt ? parseDate(input.expectedClearanceAt, "expected clearance date") : null),
      },
    });
    await audit(tx, req.session.user.id, "payment.updated", "payment", updated.id, { fields: Object.keys(input) });
    return updated;
  });
  res.json({ payment });
}));
app.delete("/api/payments/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const existing = await prisma.payment.findUnique({ where: { id: req.params.id }, include: { proof: true } });
  if (!existing) throw httpError(404, "Payment not found");
  await prisma.$transaction(async (tx) => {
    if (existing.status === "cleared") {
      await tx.shopLedger.deleteMany({ where: { shopId: existing.shopId, referenceType: "payment", referenceId: existing.id } });
    }
    await tx.payment.delete({ where: { id: existing.id } });
    await audit(tx, req.session.user.id, "payment.deleted", "payment", existing.id, { amount: existing.amount.toString(), status: existing.status, method: existing.method });
  });
  if (existing.proof?.filePath && isSafeFilePath(existing.proof.filePath)) {
    await unlink(existing.proof.filePath).catch(() => {});
  }
  res.json({ message: existing.status === "cleared" ? "Cleared payment deleted and reversed from shop ledger." : "Payment deleted." });
}));
app.get("/api/payments/:id/proof", requireAuth, asyncRoute(async (req, res) => {
  const proof = await prisma.paymentProof.findUnique({ where: { paymentId: req.params.id }, include: { payment: { select: { shopId: true } } } });
  if (!proof || !(await prisma.shop.findFirst({ where: { id: proof.payment.shopId, ...accessibleShopWhere(req.session.user) } }))) throw httpError(404, "Payment proof not found");
  if (!isSafeFilePath(proof.filePath)) throw httpError(500, "Stored file path is invalid");
  res.type(proof.mimeType).setHeader("Content-Disposition", "inline").sendFile(proof.filePath);
}));

app.post("/api/returns", requireAuth, requireRole("owner", "admin", "cashier", "dsr", "order_booker"), asyncRoute(async (req, res) => {
  const input = z.object({ shopId: z.string(), invoiceId: z.string().optional(), reason: z.string().trim().min(3).max(500), items: z.array(z.object({ productId: z.string(), quantity: z.number().int().positive(), amount: z.string() })).min(1).max(100) }).parse(req.body);
  await assertShopAccess(req.session.user, input.shopId);
  if (input.invoiceId && !(await prisma.invoice.findFirst({ where: { id: input.invoiceId, shopId: input.shopId }, select: { id: true } }))) throw httpError(400, "Invoice does not belong to the selected shop");
  const validatedItems = input.items.map((item) => {
    const itemAmount = amount(item.amount, "return line amount");
    if (!itemAmount.greaterThan(0)) throw httpError(400, "Return amounts must be greater than zero");
    return { ...item, validatedAmount: itemAmount };
  });
  if (input.invoiceId) {
    const invoiceItems = await prisma.invoiceItem.findMany({ where: { invoiceId: input.invoiceId }, select: { productId: true, quantity: true } });
    const byProduct = new Map(invoiceItems.map((item) => [item.productId, item.quantity]));
    const priorReturns = await prisma.returnRecord.findMany({ where: { invoiceId: input.invoiceId, status: { in: ["pending", "approved"] } }, include: { items: { select: { productId: true, quantity: true } } } });
    const alreadyReturned = new Map();
    for (const record of priorReturns) for (const item of record.items) alreadyReturned.set(item.productId, (alreadyReturned.get(item.productId) || 0) + item.quantity);
    for (const item of validatedItems) if (!byProduct.has(item.productId) || item.quantity + (alreadyReturned.get(item.productId) || 0) > byProduct.get(item.productId)) throw httpError(400, "Return items must match the invoice and not exceed its remaining quantities");
  }
  const totalAmount = validatedItems.reduce((sum, item) => sum.plus(item.validatedAmount), new Prisma.Decimal(0));
  if (!totalAmount.greaterThan(0)) throw httpError(400, "Return amount must be greater than zero");
  const record = await prisma.$transaction(async (tx) => {
    const created = await tx.returnRecord.create({ data: { shopId: input.shopId, invoiceId: input.invoiceId || undefined, createdById: req.session.user.id, reason: input.reason, totalAmount, items: { create: validatedItems.map((item) => ({ productId: item.productId, quantity: item.quantity, amount: item.validatedAmount })) } }, include: { items: true } });
    await audit(tx, req.session.user.id, "return.submitted", "return", created.id, { totalAmount: totalAmount.toString() });
    return created;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  res.status(201).json({ return: record });
}));
app.patch("/api/returns/:id/review", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ status: z.enum(["approved", "rejected"]) }).parse(req.body);
  const record = await prisma.$transaction(async (tx) => {
    const existing = await tx.returnRecord.findUnique({ where: { id: req.params.id }, include: { items: true } });
    if (!existing || existing.status !== "pending") throw httpError(409, "Return is not awaiting review");
    const updated = await tx.returnRecord.update({ where: { id: existing.id }, data: { status: input.status, reviewedById: req.session.user.id, reviewedAt: new Date() } });
    if (input.status === "approved") {
      await tx.shopLedger.create({ data: { shopId: existing.shopId, referenceType: "return", referenceId: existing.id, description: "Approved sales return", credit: existing.totalAmount } });
      for (const item of existing.items) {
        const unitCost = item.quantity > 0 ? new Prisma.Decimal(item.amount).div(item.quantity).toDecimalPlaces(4) : new Prisma.Decimal(0);
        await recordStockMovement(tx, {
          productId: item.productId,
          type: "return_in",
          quantityDelta: item.quantity,
          unitCost,
          referenceType: "return",
          referenceId: existing.id,
          note: `Approved return: ${existing.reason}`,
          createdById: req.session.user.id,
        });
      }
    }
    await audit(tx, req.session.user.id, "return.reviewed", "return", existing.id, { status: input.status });
    return updated;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  res.json({ return: record });
}));
app.patch("/api/returns/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ reason: z.string().trim().min(3).max(500).optional(), amount: z.string().optional(), quantity: z.number().int().positive().max(1_000_000).optional() }).parse(req.body);
  const existing = await prisma.returnRecord.findUnique({ where: { id: req.params.id }, include: { items: true } });
  if (!existing) throw httpError(404, "Return not found");
  if (existing.status !== "pending") throw httpError(409, "Only pending returns can be edited");
  const nextAmount = input.amount !== undefined ? amount(input.amount, "return amount") : undefined;
  if (nextAmount && !nextAmount.greaterThan(0)) throw httpError(400, "Return amount must be greater than zero");
  const record = await prisma.$transaction(async (tx) => {
    const firstItem = existing.items[0];
    if (firstItem && (nextAmount !== undefined || input.quantity !== undefined)) {
      await tx.returnItem.update({
        where: { id: firstItem.id },
        data: {
          ...(nextAmount !== undefined ? { amount: nextAmount } : {}),
          ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        },
      });
    }
    const updated = await tx.returnRecord.update({
      where: { id: existing.id },
      data: {
        reason: input.reason,
        ...(nextAmount !== undefined ? { totalAmount: nextAmount } : {}),
      },
      include: { items: true },
    });
    await audit(tx, req.session.user.id, "return.updated", "return", updated.id, { fields: Object.keys(input) });
    return updated;
  });
  res.json({ return: record });
}));
app.delete("/api/returns/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const existing = await prisma.returnRecord.findUnique({ where: { id: req.params.id }, include: { items: true } });
  if (!existing) throw httpError(404, "Return not found");
  await prisma.$transaction(async (tx) => {
    if (existing.status === "approved") {
      await tx.shopLedger.deleteMany({ where: { shopId: existing.shopId, referenceType: "return", referenceId: existing.id } });
      for (const item of existing.items) {
        await recordStockMovement(tx, {
          productId: item.productId,
          type: "adjustment",
          quantityDelta: -item.quantity,
          referenceType: "return_delete",
          referenceId: existing.id,
          note: "Reversed deleted approved return",
          createdById: req.session.user.id,
        });
      }
    }
    await tx.returnRecord.delete({ where: { id: existing.id } });
    await audit(tx, req.session.user.id, "return.deleted", "return", existing.id, { totalAmount: existing.totalAmount.toString(), status: existing.status });
  });
  res.json({ message: existing.status === "approved" ? "Approved return deleted and reversed from shop ledger." : "Return deleted." });
}));

function extractPicklistNoFromGroup(group) {
  for (const inv of group || []) {
    const match = String(inv.notes || "").match(/^Pick list\s+([^\s·]+)/i);
    if (match?.[1]) return match[1].trim();
  }
  return "";
}

function findMatchingPickImport(importId, group, importMap, recentImports = []) {
  const direct = importMap?.get(importId);
  if (direct) return direct;
  const picklistNo = extractPicklistNoFromGroup(group).toUpperCase();
  const invoiceNos = new Set(
    (group || []).map((inv) => String(inv.invoiceNo || "").trim().toUpperCase()).filter(Boolean)
  );
  for (const candidate of recentImports) {
    const parsed = candidate?.parsedData && typeof candidate.parsedData === "object" ? candidate.parsedData : null;
    if (!parsed || parsed.kind !== "picklist") continue;
    const candNo = String(parsed.picklistNo || "").trim().toUpperCase();
    if (picklistNo && candNo && candNo === picklistNo) return candidate;
    if (invoiceNos.size > 0 && Array.isArray(parsed.invoices)) {
      const hasOverlap = parsed.invoices.some((r) => invoiceNos.has(String(r?.invoiceNo || "").trim().toUpperCase()));
      if (hasOverlap) return candidate;
    }
  }
  return null;
}

app.get("/api/returns/daily", requireAuth, asyncRoute(async (req, res) => {
  const dateStr = req.query.date ? String(req.query.date) : pakistanDateString();
  const from = parseDate(dateStr, "date");
  const to = parseDate(dateStr, "date", true);
  const shopIds = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const invoices = await prisma.invoice.findMany({
    where: { shopId: { in: shopIds }, postedAt: { gte: from, lte: to } },
    include: {
      shop: { select: { id: true, name: true } },
      dsr: { select: { id: true, name: true } },
      items: { include: { product: { include: { brand: true } } } },
      returns: {
        where: { status: { in: ["pending", "approved"] } },
        include: { items: { include: { product: true } } },
      },
    },
    orderBy: [{ postedAt: "desc" }, { id: "desc" }],
  });
  const invoiceIds = invoices.map((i) => i.id);
  const confirmLogs = invoiceIds.length
    ? await prisma.auditLog.findMany({
        where: { action: "invoice.confirmed", entityType: "invoice", entityId: { in: invoiceIds } },
        orderBy: { createdAt: "desc" },
        include: { actor: { select: { name: true } } },
      })
    : [];
  const confirmMap = new Map();
  for (const log of confirmLogs) {
    if (log.entityId && !confirmMap.has(log.entityId)) confirmMap.set(log.entityId, log);
  }
  const clearedPayments = invoiceIds.length
    ? await prisma.payment.groupBy({
        by: ["invoiceId"],
        where: { invoiceId: { in: invoiceIds }, status: "cleared" },
        _sum: { amount: true },
      })
    : [];
  const paidByInvoice = new Map(
    clearedPayments.map((row) => [row.invoiceId, new Prisma.Decimal(row._sum.amount || 0)])
  );

  const pickGroups = new Map();
  const manualInvoices = [];
  for (const inv of invoices) {
    const match = String(inv.idempotencyKey || "").match(/^picklist:([^:]+):/);
    if (match) {
      const importId = match[1];
      if (!pickGroups.has(importId)) pickGroups.set(importId, []);
      pickGroups.get(importId).push(inv);
    } else {
      manualInvoices.push(inv);
    }
  }

  const importIds = [...pickGroups.keys()];
  const [imports, allProducts] = await Promise.all([
    importIds.length
      ? prisma.documentImport.findMany({
          where: { id: { in: importIds } },
          select: { id: true, originalName: true, parsedData: true, createdAt: true },
        })
      : Promise.resolve([]),
    prisma.product.findMany({
      include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } },
      orderBy: [{ active: "desc" }, { name: "asc" }],
    }),
  ]);
  const importMap = new Map(imports.map((imp) => [imp.id, imp]));
  const hasMissingImport = importIds.some((id) => !importMap.has(id));
  const recentImports = hasMissingImport
    ? await prisma.documentImport.findMany({
        select: { id: true, originalName: true, parsedData: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 100,
      })
    : [];
  const productBySku = new Map();
  const productByName = new Map();
  for (const prod of allProducts) {
    const skuKey = String(prod.sku || "").trim().toUpperCase();
    const nameKey = String(prod.name || "").trim().toLowerCase();
    if (skuKey && !productBySku.has(skuKey)) productBySku.set(skuKey, prod);
    if (nameKey && !productByName.has(nameKey)) productByName.set(nameKey, prod);
  }

  const entries = [];
  let totalBilled = new Prisma.Decimal(0);
  let totalReturned = new Prisma.Decimal(0);
  let confirmedNetSale = new Prisma.Decimal(0);
  let totalReceived = new Prisma.Decimal(0);
  let totalPendingAmount = new Prisma.Decimal(0);
  let confirmedCount = 0;

  for (const [importId, group] of pickGroups.entries()) {
    const imp = findMatchingPickImport(importId, group, importMap, recentImports);
    const parsed = imp?.parsedData && typeof imp.parsedData === "object" ? imp.parsedData : {};
    const fallbackRef = extractPicklistNoFromGroup(group);
    const origSum = group.reduce((acc, inv) => acc.plus(inv.netAmount), new Prisma.Decimal(0));
    const retSum = group.reduce((acc, inv) => acc.plus(inv.returns.filter((r) => r.status === "approved").reduce((s, r) => s.plus(r.totalAmount), new Prisma.Decimal(0))), new Prisma.Decimal(0));
    const finalNet = Prisma.Decimal.max(0, origSum.minus(retSum));
    const recSum = group.reduce((acc, inv) => acc.plus(paidByInvoice.get(inv.id) || 0), new Prisma.Decimal(0));
    const pendingSum = Prisma.Decimal.max(0, finalNet.minus(recSum));
    const allConfirmed = group.length > 0 && group.every((inv) => confirmMap.has(inv.id));
    const latestLog = group.map((inv) => confirmMap.get(inv.id)).filter(Boolean).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || null;
    const firstDsr = group.find((inv) => inv.dsr)?.dsr || (parsed.dsrName ? { id: parsed.dsrId || null, name: parsed.dsrName } : null);
    const pickItems = Array.isArray(parsed.items)
      ? parsed.items.map((it) => {
          const productCode = String(it.productCode || "").trim();
          const productName = String(it.productName || "").trim();
          const matched = productBySku.get(productCode.toUpperCase()) || productByName.get(productName.toLowerCase()) || null;
          const piecesPerCarton = Number(matched?.piecesPerCarton || 1);
          const cartons = Math.max(0, Number(it.cartons || 0));
          const pieces = Math.max(0, Number(it.pieces || 0));
          const totalPieces = cartons * piecesPerCarton + pieces;
          const gross = Number(it.grossAmount || 0);
          const savedNetRate = Number(it.netRate || 0);
          const rateBookNet = Number(matched?.rates?.[0]?.pieceRate || 0);
          const fallbackRate = totalPieces > 0 && gross > 0 ? gross / totalPieces : 0;
          const unitRate = savedNetRate > 0 ? savedNetRate : (rateBookNet > 0 ? rateBookNet : fallbackRate);
          return {
            productId: matched?.id || null,
            productCode,
            productName,
            cartons,
            pieces,
            piecesPerCarton,
            totalPieces,
            unitRate: Number(unitRate.toFixed(4)),
          };
        })
      : [];
    totalBilled = totalBilled.plus(origSum);
    totalReturned = totalReturned.plus(retSum);
    totalReceived = totalReceived.plus(recSum);
    totalPendingAmount = totalPendingAmount.plus(pendingSum);
    if (allConfirmed) {
      confirmedCount += 1;
      confirmedNetSale = confirmedNetSale.plus(finalNet);
    }
    entries.push({
      entryType: "picklist",
      id: importId,
      reference: parsed.picklistNo || imp?.originalName || fallbackRef || "Pick list",
      route: parsed.route || "",
      postedAt: group[0].postedAt,
      dsr: firstDsr,
      shopCount: group.length,
      shops: group.map((inv) => ({ shopId: inv.shop.id, shopName: inv.shop.name, invoiceId: inv.id, invoiceNo: inv.invoiceNo, netAmount: inv.netAmount.toFixed(2) })),
      pickItems,
      originalNet: origSum.toFixed(2),
      returnedAmount: retSum.toFixed(2),
      finalNetAmount: finalNet.toFixed(2),
      receivedAmount: recSum.toFixed(2),
      pendingAmount: pendingSum.toFixed(2),
      confirmed: allConfirmed,
      confirmedAt: latestLog ? latestLog.createdAt : null,
      confirmedBy: latestLog?.actor?.name || null,
    });
  }

  for (const inv of manualInvoices) {
    const retSum = inv.returns.filter((r) => r.status === "approved").reduce((acc, r) => acc.plus(r.totalAmount), new Prisma.Decimal(0));
    const finalNet = Prisma.Decimal.max(0, inv.netAmount.minus(retSum));
    const recSum = paidByInvoice.get(inv.id) || new Prisma.Decimal(0);
    const pendingSum = Prisma.Decimal.max(0, finalNet.minus(recSum));
    const log = confirmMap.get(inv.id) || null;
    const confirmed = Boolean(log);
    totalBilled = totalBilled.plus(inv.netAmount);
    totalReturned = totalReturned.plus(retSum);
    totalReceived = totalReceived.plus(recSum);
    totalPendingAmount = totalPendingAmount.plus(pendingSum);
    if (confirmed) {
      confirmedCount += 1;
      confirmedNetSale = confirmedNetSale.plus(finalNet);
    }
    entries.push({
      entryType: "manual",
      id: inv.id,
      reference: inv.invoiceNo,
      shopName: inv.shop.name,
      postedAt: inv.postedAt,
      dsr: inv.dsr,
      shopCount: 1,
      items: inv.items.map((item) => ({
        productId: item.productId,
        productName: item.product.name,
        brandName: item.product.brand.name,
        quantity: item.quantity,
        unitRate: item.unitRate.toString(),
        grossAmount: item.grossAmount.toFixed(2),
      })),
      originalNet: inv.netAmount.toFixed(2),
      returnedAmount: retSum.toFixed(2),
      finalNetAmount: finalNet.toFixed(2),
      receivedAmount: recSum.toFixed(2),
      pendingAmount: pendingSum.toFixed(2),
      confirmed,
      confirmedAt: log ? log.createdAt : null,
      confirmedBy: log?.actor?.name || null,
    });
  }

  res.json({
    date: pakistanDateString(from),
    entries,
    summary: {
      billCount: entries.length,
      confirmedCount,
      pendingCount: entries.length - confirmedCount,
      totalBilled: totalBilled.toFixed(2),
      totalReturned: totalReturned.toFixed(2),
      confirmedNetSale: confirmedNetSale.toFixed(2),
      totalReceived: totalReceived.toFixed(2),
      totalPendingAmount: totalPendingAmount.toFixed(2),
    },
  });
}));

async function recordReceivedPayment(tx, { targetInvoice, actor, receivedDec, paymentMethod, paymentReference }) {
  const createdPayment = await tx.payment.create({
    data: {
      shopId: targetInvoice.shopId,
      invoiceId: targetInvoice.id,
      createdById: actor.id,
      reviewedById: actor.id,
      idempotencyKey: randomKey(),
      method: paymentMethod,
      amount: receivedDec,
      status: "cleared",
      reference: optionalText(paymentReference, 100) || `Settlement · ${targetInvoice.invoiceNo}`.slice(0, 100),
      paymentDate: targetInvoice.postedAt,
      clearedAt: new Date(),
    },
  });
  await tx.shopLedger.create({
    data: {
      shopId: targetInvoice.shopId,
      referenceType: "payment",
      referenceId: createdPayment.id,
      description: `Received (${paymentMethod.replaceAll("_", " ")}) · ${targetInvoice.invoiceNo}`.slice(0, 200),
      credit: receivedDec,
      occurredAt: targetInvoice.postedAt,
    },
  });
  return createdPayment;
}

app.post("/api/returns/picklist/:importId/confirm-sale", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({
    reason: z.string().trim().max(500).optional(),
    receivedAmount: z.string().optional(),
    paymentMethod: z.enum(["cash", "bank_transfer", "mobile_wallet", "cheque", "other"]).optional().default("cash"),
    paymentReference: z.string().max(100).optional(),
    items: z.array(z.object({
      productId: z.string().min(1),
      shopId: z.string().optional(),
      quantity: z.number().int().positive().max(1_000_000),
      amount: z.string(),
    })).max(100).optional().default([]),
  }).parse(req.body || {});
  const importId = req.params.importId;
  const shopIds = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const invoices = await prisma.invoice.findMany({
    where: { shopId: { in: shopIds }, idempotencyKey: { startsWith: `picklist:${importId}:` } },
    orderBy: { postedAt: "asc" },
  });
  if (!invoices.length) throw httpError(404, "No invoices found for this pick list");
  const actor = req.session.user;
  const result = await prisma.$transaction(async (tx) => {
    const invoiceIds = invoices.map((i) => i.id);
    const totalPickNet = invoices.reduce((acc, i) => acc.plus(i.netAmount), new Prisma.Decimal(0));
    const [existingReturns, existingPaid] = await Promise.all([
      tx.returnRecord.aggregate({ where: { invoiceId: { in: invoiceIds }, status: "approved" }, _sum: { totalAmount: true } }),
      tx.payment.aggregate({ where: { invoiceId: { in: invoiceIds }, status: "cleared" }, _sum: { amount: true } }),
    ]);
    const prevReturned = new Prisma.Decimal(existingReturns._sum.totalAmount || 0);
    const prevPaid = new Prisma.Decimal(existingPaid._sum.amount || 0);
    const existingPickStockCount = await tx.stockMovement.count({
      where: { referenceType: "picklist", referenceId: importId, type: "picklist_out" },
    });
    if (existingPickStockCount === 0) {
      const directImp = await tx.documentImport.findUnique({ where: { id: importId }, select: { id: true, originalName: true, parsedData: true, createdAt: true } });
      const recentImps = directImp ? [] : await tx.documentImport.findMany({ select: { id: true, originalName: true, parsedData: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 50 });
      const matchedImp = directImp || findMatchingPickImport(importId, invoices, null, recentImps);
      const pickRows = Array.isArray(matchedImp?.parsedData?.items) ? matchedImp.parsedData.items : [];
      if (pickRows.length > 0) {
        const allProds = await tx.product.findMany({
          include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } },
          orderBy: [{ active: "desc" }, { name: "asc" }],
        });
        const skuMap = new Map();
        const nameMap = new Map();
        for (const p of allProds) {
          const sk = String(p.sku || "").trim().toUpperCase();
          const nk = String(p.name || "").trim().toLowerCase();
          if (sk && !skuMap.has(sk)) skuMap.set(sk, p);
          if (nk && !nameMap.has(nk)) nameMap.set(nk, p);
        }
        const pickLabel = String(matchedImp?.parsedData?.picklistNo || extractPicklistNoFromGroup(invoices) || importId).trim();
        for (const row of pickRows) {
          const prod = skuMap.get(String(row.productCode || "").trim().toUpperCase()) || nameMap.get(String(row.productName || "").trim().toLowerCase());
          if (!prod) continue;
          const totalOut = Math.max(0, Math.trunc(Number(row.cartons || 0))) * Number(prod.piecesPerCarton || 1) + Math.max(0, Math.trunc(Number(row.pieces || 0)));
          if (totalOut > 0) {
            const unitCost = Number(row.netRate || 0) > 0 ? Number(row.netRate) : Number(prod.rates?.[0]?.pieceRate || 0);
            await recordStockMovement(tx, {
              productId: prod.id,
              type: "picklist_out",
              quantityDelta: -totalOut,
              unitCost,
              referenceType: "picklist",
              referenceId: importId,
              note: `Confirmed pick list ${pickLabel}`,
              createdById: actor.id,
              occurredAt: invoices[0].postedAt,
            });
          }
        }
      }
    }
    let newReturnTotal = new Prisma.Decimal(0);
    if (input.items.length > 0) {
      const byInvoice = new Map();
      for (const item of input.items) {
        const product = await tx.product.findUnique({ where: { id: item.productId }, select: { id: true } });
        if (!product) throw httpError(400, "Selected return product was not found");
        const lineAmount = amount(item.amount, "return item amount");
        if (!lineAmount.greaterThan(0)) throw httpError(400, "Return item amount must be greater than zero");
        const target = (item.shopId && invoices.find((inv) => inv.shopId === item.shopId)) || invoices[0];
        if (!byInvoice.has(target.id)) byInvoice.set(target.id, { invoice: target, items: [], sum: new Prisma.Decimal(0) });
        const bucket = byInvoice.get(target.id);
        bucket.items.push({ productId: product.id, quantity: item.quantity, amount: lineAmount });
        bucket.sum = bucket.sum.plus(lineAmount);
        newReturnTotal = newReturnTotal.plus(lineAmount);
      }
      if (prevReturned.plus(newReturnTotal).greaterThan(totalPickNet)) {
        throw httpError(400, `Return amount exceeds remaining pick list total (Rs ${Prisma.Decimal.max(0, totalPickNet.minus(prevReturned)).toFixed(2)})`);
      }
      for (const { invoice, items, sum } of byInvoice.values()) {
        const createdReturn = await tx.returnRecord.create({
          data: {
            shopId: invoice.shopId,
            invoiceId: invoice.id,
            createdById: actor.id,
            reviewedById: actor.id,
            reviewedAt: new Date(),
            status: "approved",
            reason: input.reason?.trim() || "Pick list return",
            totalAmount: sum,
            items: { create: items },
          },
        });
        await tx.shopLedger.create({
          data: {
            shopId: invoice.shopId,
            referenceType: "return",
            referenceId: createdReturn.id,
            description: `Pick list return · ${invoice.invoiceNo}`.slice(0, 200),
            credit: sum,
            occurredAt: invoice.postedAt,
          },
        });
        for (const rItem of items) {
          const unitCost = rItem.quantity > 0 ? new Prisma.Decimal(rItem.amount).div(rItem.quantity).toDecimalPlaces(4) : new Prisma.Decimal(0);
          await recordStockMovement(tx, {
            productId: rItem.productId,
            type: "return_in",
            quantityDelta: rItem.quantity,
            unitCost,
            referenceType: "return",
            referenceId: createdReturn.id,
            note: `Pick list return · ${invoice.invoiceNo}`,
            createdById: actor.id,
            occurredAt: invoice.postedAt,
          });
        }
      }
    }
    const totalReturned = prevReturned.plus(newReturnTotal);
    const confirmedNetAmount = Prisma.Decimal.max(0, totalPickNet.minus(totalReturned));
    let newPaid = new Prisma.Decimal(0);
    if (input.receivedAmount !== undefined && String(input.receivedAmount).trim() !== "" && Number(input.receivedAmount) > 0) {
      newPaid = amount(input.receivedAmount, "received amount");
      if (prevPaid.plus(newPaid).greaterThan(confirmedNetAmount)) {
        throw httpError(400, `Received amount exceeds remaining balance (Rs ${Prisma.Decimal.max(0, confirmedNetAmount.minus(prevPaid)).toFixed(2)})`);
      }
      await recordReceivedPayment(tx, {
        targetInvoice: invoices[0],
        actor,
        receivedDec: newPaid,
        paymentMethod: input.paymentMethod,
        paymentReference: input.paymentReference,
      });
    }
    const totalReceived = prevPaid.plus(newPaid);
    const pendingAmount = Prisma.Decimal.max(0, confirmedNetAmount.minus(totalReceived));
    for (const inv of invoices) {
      await audit(tx, actor.id, "invoice.confirmed", "invoice", inv.id, { invoiceNo: inv.invoiceNo, picklistImportId: importId });
    }
    await audit(tx, actor.id, "picklist.confirmed", "document_import", importId, {
      invoiceCount: invoices.length,
      originalNet: totalPickNet.toFixed(2),
      returnedAmount: totalReturned.toFixed(2),
      confirmedNetAmount: confirmedNetAmount.toFixed(2),
      receivedAmount: totalReceived.toFixed(2),
      pendingAmount: pendingAmount.toFixed(2),
      ...(newReturnTotal.greaterThan(0) ? { newReturn: newReturnTotal.toFixed(2) } : {}),
      ...(newPaid.greaterThan(0) ? { newPayment: newPaid.toFixed(2) } : {}),
    });
    return {
      importId,
      confirmed: true,
      originalNet: totalPickNet.toFixed(2),
      returnedAmount: totalReturned.toFixed(2),
      confirmedNetAmount: confirmedNetAmount.toFixed(2),
      receivedAmount: totalReceived.toFixed(2),
      pendingAmount: pendingAmount.toFixed(2),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
  res.json(result);
}));

app.post("/api/invoices/:id/confirm-sale", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({
    reason: z.string().trim().max(500).optional(),
    receivedAmount: z.string().optional(),
    paymentMethod: z.enum(["cash", "bank_transfer", "mobile_wallet", "cheque", "other"]).optional().default("cash"),
    paymentReference: z.string().max(100).optional(),
    items: z.array(z.object({
      productId: z.string().min(1),
      quantity: z.number().int().positive().max(1_000_000),
      amount: z.string(),
    })).max(100).optional().default([]),
  }).parse(req.body || {});
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id } });
  if (!invoice || !(await prisma.shop.findFirst({ where: { id: invoice.shopId, ...accessibleShopWhere(req.session.user) } }))) {
    throw httpError(404, "Invoice not found");
  }
  const actor = req.session.user;
  const result = await prisma.$transaction(async (tx) => {
    const [existingReturns, existingPaid] = await Promise.all([
      tx.returnRecord.aggregate({ where: { invoiceId: invoice.id, status: "approved" }, _sum: { totalAmount: true } }),
      tx.payment.aggregate({ where: { invoiceId: invoice.id, status: "cleared" }, _sum: { amount: true } }),
    ]);
    const prevReturned = new Prisma.Decimal(existingReturns._sum.totalAmount || 0);
    const prevPaid = new Prisma.Decimal(existingPaid._sum.amount || 0);
    let newReturnTotal = new Prisma.Decimal(0);
    if (input.items.length > 0) {
      const validated = [];
      for (const item of input.items) {
        const product = await tx.product.findUnique({ where: { id: item.productId }, select: { id: true } });
        if (!product) throw httpError(400, "Selected return product was not found");
        const lineAmount = amount(item.amount, "return item amount");
        if (!lineAmount.greaterThan(0)) throw httpError(400, "Return item amount must be greater than zero");
        newReturnTotal = newReturnTotal.plus(lineAmount);
        validated.push({ productId: product.id, quantity: item.quantity, amount: lineAmount });
      }
      if (prevReturned.plus(newReturnTotal).greaterThan(invoice.netAmount)) {
        throw httpError(400, `Return amount exceeds remaining bill balance (Rs ${Prisma.Decimal.max(0, invoice.netAmount.minus(prevReturned)).toFixed(2)})`);
      }
      const createdReturn = await tx.returnRecord.create({
        data: {
          shopId: invoice.shopId,
          invoiceId: invoice.id,
          createdById: actor.id,
          reviewedById: actor.id,
          reviewedAt: new Date(),
          status: "approved",
          reason: input.reason?.trim() || "Returned goods on bill confirmation",
          totalAmount: newReturnTotal,
          items: { create: validated },
        },
      });
      await tx.shopLedger.create({
        data: {
          shopId: invoice.shopId,
          referenceType: "return",
          referenceId: createdReturn.id,
          description: `Return · ${invoice.invoiceNo}`.slice(0, 200),
          credit: newReturnTotal,
          occurredAt: invoice.postedAt,
        },
      });
      for (const rItem of validated) {
        const unitCost = rItem.quantity > 0 ? new Prisma.Decimal(rItem.amount).div(rItem.quantity).toDecimalPlaces(4) : new Prisma.Decimal(0);
        await recordStockMovement(tx, {
          productId: rItem.productId,
          type: "return_in",
          quantityDelta: rItem.quantity,
          unitCost,
          referenceType: "return",
          referenceId: createdReturn.id,
          note: `Return · ${invoice.invoiceNo}`,
          createdById: actor.id,
          occurredAt: invoice.postedAt,
        });
      }
    }
    const totalReturned = prevReturned.plus(newReturnTotal);
    const confirmedNetAmount = Prisma.Decimal.max(0, invoice.netAmount.minus(totalReturned));
    let newPaid = new Prisma.Decimal(0);
    if (input.receivedAmount !== undefined && String(input.receivedAmount).trim() !== "" && Number(input.receivedAmount) > 0) {
      newPaid = amount(input.receivedAmount, "received amount");
      if (prevPaid.plus(newPaid).greaterThan(confirmedNetAmount)) {
        throw httpError(400, `Received amount exceeds remaining balance (Rs ${Prisma.Decimal.max(0, confirmedNetAmount.minus(prevPaid)).toFixed(2)})`);
      }
      await recordReceivedPayment(tx, {
        targetInvoice: invoice,
        actor,
        receivedDec: newPaid,
        paymentMethod: input.paymentMethod,
        paymentReference: input.paymentReference,
      });
    }
    const totalReceived = prevPaid.plus(newPaid);
    const pendingAmount = Prisma.Decimal.max(0, confirmedNetAmount.minus(totalReceived));
    await audit(tx, actor.id, "invoice.confirmed", "invoice", invoice.id, {
      invoiceNo: invoice.invoiceNo,
      originalNet: invoice.netAmount.toFixed(2),
      returnedAmount: totalReturned.toFixed(2),
      confirmedNetAmount: confirmedNetAmount.toFixed(2),
      receivedAmount: totalReceived.toFixed(2),
      pendingAmount: pendingAmount.toFixed(2),
      ...(newReturnTotal.greaterThan(0) ? { newReturn: newReturnTotal.toFixed(2) } : {}),
      ...(newPaid.greaterThan(0) ? { newPayment: newPaid.toFixed(2) } : {}),
    });
    return {
      invoiceId: invoice.id,
      confirmed: true,
      originalNet: invoice.netAmount.toFixed(2),
      returnedAmount: totalReturned.toFixed(2),
      confirmedNetAmount: confirmedNetAmount.toFixed(2),
      receivedAmount: totalReceived.toFixed(2),
      pendingAmount: pendingAmount.toFixed(2),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  res.json(result);
}));

async function importDsr(actor, id) {
  if (!id) throw httpError(400, "Select a DSR before importing a pick list");
  if (!["owner", "admin", "cashier"].includes(actor.role) && !(actor.role === "dsr" && actor.id === id)) throw httpError(403, "You cannot assign this DSR");
  const dsr = await prisma.user.findFirst({ where: { id, role: "dsr", active: true }, select: { id: true, name: true } });
  if (!dsr) throw httpError(400, "Choose an active DSR");
  return dsr;
}
function canReadImport(actor, item) {
  return ["owner", "admin"].includes(actor.role) || item.createdById === actor.id;
}
function importView(item) {
  const { id, shopId, originalName, mimeType, sizeBytes, extractedText, parsedData, status, createdAt } = item;
  return { id, shopId, originalName, mimeType, sizeBytes, extractedText, parsedData, status, createdAt };
}
async function parseImport(text, actor, dsrId, kind) {
  let parsed = kind === "picklist" ? parsePickListText(text) : parseBillText(text);
  if (parsed.kind === "picklist") {
    const dsr = await importDsr(actor, dsrId);
    parsed = { ...parsed, dsrId: dsr.id, dsrName: dsr.name };
  }
  return parsed;
}
async function existingImport(actor, digest, dsrId) {
  const existing = await prisma.documentImport.findUnique({ where: { sha256: digest } });
  if (!existing) return null;
  if (!canReadImport(actor, existing)) throw httpError(409, "This document has already been imported");
  if (dsrId && existing.parsedData?.dsrId && existing.parsedData.dsrId !== dsrId) throw httpError(409, "This document is already assigned to another DSR. Open the existing import for review.");
  return existing;
}
app.get("/api/import-dsrs", requireAuth, asyncRoute(async (req, res) => {
  const actor = req.session.user;
  const where = { role: "dsr", active: true, ...(["owner", "admin", "cashier"].includes(actor.role) ? {} : { id: actor.role === "dsr" ? actor.id : "__none__" }) };
  const dsrs = await prisma.user.findMany({ where, select: { id: true, name: true, phone: true }, orderBy: { name: "asc" } });
  res.json({ dsrs });
}));
app.post("/api/import-dsrs", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().max(40).optional() }).parse(req.body);
  const dsr = await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findFirst({ where: { role: "dsr", name: { equals: input.name, mode: "insensitive" }, active: true }, select: { id: true, name: true, phone: true } });
    if (existing) return existing;
    // A tracking-only profile has no usable login or real email address.
    const created = await tx.user.create({ data: { name: input.name, phone: optionalText(input.phone, 40), email: "dsr-" + randomKey() + "@scanbill.invalid", passwordHash: await bcrypt.hash(randomKey() + randomKey(), 12), role: "dsr", dsrProfile: { create: {} } }, select: { id: true, name: true, phone: true } });
    await audit(tx, req.session.user.id, "dsr.profile.created", "user", created.id, { trackingOnly: true });
    return created;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  res.status(201).json({ dsr });
}));
app.get("/api/imports", requireAuth, asyncRoute(async (req, res) => {
  const imports = await prisma.documentImport.findMany({ where: { createdById: req.session.user.role === "owner" || req.session.user.role === "admin" ? undefined : req.session.user.id }, select: { id: true, shopId: true, originalName: true, mimeType: true, sizeBytes: true, extractedText: true, parsedData: true, status: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 });
  res.json({ imports });
}));
app.post("/api/imports", requireAuth, upload.single("document"), asyncRoute(async (req, res) => {
  if (!req.file) throw httpError(400, "Choose a PDF, JPG or PNG file");
  let filePath = req.file.path;
  try {
    await validateUploadSignature(req.file, ["application/pdf", "image/jpeg", "image/png"]);
    const digest = await sha256File(filePath);
    const duplicate = await existingImport(req.session.user, digest, req.body.dsrId);
    if (duplicate) {
      await unlink(filePath).catch(() => {}); filePath = null;
      return res.json({ import: importView(duplicate), duplicate: true });
    }
    const extension = req.file.mimetype === "application/pdf" ? ".pdf" : req.file.mimetype === "image/png" ? ".png" : ".jpg";
    const permanentPath = join(uploadDir, `doc-${digest}-${randomKey()}${extension}`);
    await (await import("node:fs/promises")).rename(filePath, permanentPath); filePath = permanentPath;
    const extractedText = await extractText(filePath, req.file.mimetype);
    const parsedData = await parseImport(extractedText, req.session.user, req.body.dsrId, req.body.kind);
    const created = await prisma.documentImport.create({ data: { createdById: req.session.user.id, originalName: basename(req.file.originalname).slice(0, 180), storagePath: filePath, mimeType: req.file.mimetype, sizeBytes: req.file.size, sha256: digest, extractedText, parsedData, status: "review" } });
    filePath = null; // The persisted record now owns the file.
    await audit(prisma, req.session.user.id, "document.imported", "document_import", created.id, { mimeType: created.mimeType, sizeBytes: created.sizeBytes });
    res.status(201).json({ import: importView(created) });
  } catch (error) {
    if (filePath) await unlink(filePath).catch(() => {});
    throw error;
  }
}));
app.post("/api/imports/paste", requireAuth, asyncRoute(async (req, res) => {
  const input = z.object({ text: z.string().trim().min(1).max(100000), shopId: z.string().optional(), dsrId: z.string().optional(), kind: z.enum(["picklist", "bill"]).optional() }).parse(req.body);
  if (input.shopId) await assertShopAccess(req.session.user, input.shopId);
  const digest = (await import("node:crypto")).createHash("sha256").update(input.text).digest("hex");
  const existing = await existingImport(req.session.user, digest, input.dsrId);
  if (existing) return res.json({ import: importView(existing), duplicate: true });
  const parsedData = await parseImport(input.text, req.session.user, input.dsrId, input.kind);
  const filePath = join(uploadDir, `text-${digest}.txt`);
  await writeFile(filePath, input.text, { flag: "wx", mode: 0o600 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
  const created = await prisma.documentImport.create({ data: { shopId: input.shopId, createdById: req.session.user.id, originalName: "pasted-pdf-text.txt", storagePath: filePath, mimeType: "text/plain", sizeBytes: Buffer.byteLength(input.text), sha256: digest, extractedText: input.text, parsedData, status: "review" } });
  await audit(prisma, req.session.user.id, "document.text_imported", "document_import", created.id);
  res.status(201).json({ import: importView(created) });
}));
app.post("/api/imports/:id/reparse", requireAuth, asyncRoute(async (req, res) => {
  const input = z.object({ dsrId: z.string().optional(), kind: z.enum(["picklist", "bill"]).optional(), text: z.string().trim().min(1).max(100000).optional() }).parse(req.body);
  const item = await prisma.documentImport.findUnique({ where: { id: req.params.id } });
  if (!item || !canReadImport(req.session.user, item)) throw httpError(404, "Import not found");
  const parsedData = await parseImport(input.text || item.extractedText, req.session.user, input.dsrId || item.parsedData?.dsrId, input.kind);
  // Preview only; an explicit Save corrections persists the new result.
  res.json({ import: { ...importView(item), extractedText: input.text || item.extractedText, parsedData } });
}));
app.patch("/api/imports/:id", requireAuth, asyncRoute(async (req, res) => {
  const input = z.object({ shopId: z.string().nullable().optional(), extractedText: z.string().max(100000).optional(), parsedData: z.unknown().optional(), status: z.enum(["review", "ready", "used", "finalized", "rejected"]).optional() }).parse(req.body);
  const existing = await prisma.documentImport.findUnique({ where: { id: req.params.id } });
  if (!existing || (existing.createdById !== req.session.user.id && !["owner", "admin"].includes(req.session.user.role))) throw httpError(404, "Import not found");
  if (input.shopId) await assertShopAccess(req.session.user, input.shopId);
  if (input.parsedData?.kind === "picklist") {
    const dsr = await importDsr(req.session.user, input.parsedData.dsrId);
    input.parsedData.dsrId = dsr.id; input.parsedData.dsrName = dsr.name;
    if (!Array.isArray(input.parsedData.items) || !Array.isArray(input.parsedData.invoices) || input.parsedData.items.length > 2000 || input.parsedData.invoices.length > 2000) throw httpError(400, "Invalid pick list rows");
  } else if (existing.parsedData?.kind === "picklist" && input.parsedData !== undefined) throw httpError(400, "A pick list must retain its document type");
  const updated = await prisma.documentImport.update({ where: { id: existing.id }, data: { shopId: input.shopId === undefined ? undefined : input.shopId, extractedText: input.extractedText, parsedData: input.parsedData === undefined ? undefined : input.parsedData, status: input.status } });
  await audit(prisma, req.session.user.id, "document.reviewed", "document_import", updated.id, { status: updated.status });
  res.json({ import: { id: updated.id, shopId: updated.shopId, parsedData: updated.parsedData, status: updated.status } });
}));
function parsePickListDeliveryDate(raw) {
  const text = String(raw || "").trim();
  const dmy = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const parsed = new Date(`${year}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}T12:00:00+05:00`);
    if (Number.isFinite(+parsed)) return parsed;
  }
  const iso = text.match(/^\d{4}-\d{2}-\d{2}$/);
  if (iso) {
    const parsed = new Date(`${text}T12:00:00+05:00`);
    if (Number.isFinite(+parsed)) return parsed;
  }
  return new Date();
}
function inferBrandName(description) {
  const upper = String(description || "").trim().toUpperCase();
  if (upper.startsWith("BB SUPREME")) return "BB Supreme";
  if (upper.startsWith("LIPTON") || upper.startsWith("LYL")) return "Lipton";
  if (upper.startsWith("SUPREME")) return "Supreme";
  const firstWord = String(description || "").trim().split(/\s+/)[0];
  return firstWord && firstWord.length >= 2 ? firstWord.slice(0, 60) : "General";
}
app.post("/api/imports/:id/finalize", requireAuth, requireRole("owner", "admin", "cashier", "dsr"), asyncRoute(async (req, res) => {
  const input = z.object({ parsedData: z.unknown().optional(), extractedText: z.string().max(100000).optional() }).parse(req.body || {});
  const existing = await prisma.documentImport.findUnique({ where: { id: req.params.id } });
  if (!existing || !canReadImport(req.session.user, existing)) throw httpError(404, "Import not found");
  const data = input.parsedData && typeof input.parsedData === "object" ? { ...input.parsedData } : { ...(existing.parsedData || {}) };
  if (data.kind !== "picklist") throw httpError(400, "Only pick list imports can be finalized to a DSR");
  const dsr = await importDsr(req.session.user, data.dsrId);
  data.dsrId = dsr.id;
  data.dsrName = dsr.name;
  const items = Array.isArray(data.items) ? data.items : [];
  const invoices = Array.isArray(data.invoices) ? data.invoices : [];
  if (items.length > 2000 || invoices.length > 2000) throw httpError(400, "Too many rows in pick list");
  const validInvoices = invoices.filter((row) => String(row?.customerName || "").trim() && Number(row?.netAmount || 0) > 0);
  if (!validInvoices.length) throw httpError(400, "Add at least one customer invoice row with a positive amount before finalizing");
  const deliveryDate = parsePickListDeliveryDate(data.deliveryDate);
  const picklistLabel = String(data.picklistNo || existing.originalName || existing.id).trim();
  const result = await prisma.$transaction(async (tx) => {
    let productsCreated = 0;
    let shopsCreated = 0;
    let shopsUpdated = 0;
    let invoicesPosted = 0;
    let invoicesSkipped = 0;
    let totalNet = new Prisma.Decimal(0);
    const seenShopIds = new Set();
    const existingPickStockCount = await tx.stockMovement.count({
      where: { referenceType: "picklist", referenceId: existing.id, type: "picklist_out" },
    });
    for (const item of items) {
      const productName = String(item?.productName || "").trim();
      const productCode = String(item?.productCode || "").trim();
      if (!productName || !productCode) continue;
      let matchedProduct = await tx.product.findUnique({
        where: { sku: productCode },
        include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } },
      });
      if (!matchedProduct) {
        const brandName = inferBrandName(productName);
        const brand = await tx.brand.upsert({ where: { name: brandName }, create: { name: brandName }, update: {} });
        const createdProduct = await tx.product.create({ data: { brandId: brand.id, sku: productCode.slice(0, 60), name: productName.slice(0, 160), unit: "piece", piecesPerCarton: 1 } });
        const qty = Math.max(0, Number(item.pieces || 0)) + Math.max(0, Number(item.cartons || 0));
        const savedNetRate = Number(item.netRate || 0);
        const grossDec = new Prisma.Decimal(Number(item.grossAmount || 0).toFixed(2));
        const pieceRate = savedNetRate > 0
          ? new Prisma.Decimal(savedNetRate.toFixed(4))
          : (qty > 0 && grossDec.greaterThan(0) ? grossDec.div(qty).toDecimalPlaces(4) : new Prisma.Decimal(0));
        await tx.productRate.create({ data: { productId: createdProduct.id, effectiveAt: deliveryDate, cartonRate: new Prisma.Decimal(0), pieceRate } });
        matchedProduct = { ...createdProduct, rates: [{ pieceRate }] };
        productsCreated += 1;
      }
      if (existingPickStockCount === 0 && matchedProduct) {
        const cs = Math.max(0, Math.trunc(Number(item.cartons || 0)));
        const pc = Math.max(0, Math.trunc(Number(item.pieces || 0)));
        const totalOut = cs * Number(matchedProduct.piecesPerCarton || 1) + pc;
        const unitCost = Number(item.netRate || 0) > 0 ? Number(item.netRate) : Number(matchedProduct.rates?.[0]?.pieceRate || 0);
        if (totalOut > 0) {
          await recordStockMovement(tx, {
            productId: matchedProduct.id,
            type: "picklist_out",
            quantityDelta: -totalOut,
            unitCost,
            referenceType: "picklist",
            referenceId: existing.id,
            note: `Pick list ${picklistLabel} · DSR ${dsr.name}`,
            createdById: req.session.user.id,
            occurredAt: deliveryDate,
          });
        }
      }
    }
    for (let idx = 0; idx < validInvoices.length; idx += 1) {
      const row = validInvoices[idx];
      const customerName = String(row.customerName).trim().slice(0, 140);
      const customerCode = String(row.customerCode || "").trim().slice(0, 60);
      const salesRoute = String(row.salesRoute || data.route || "").trim().slice(0, 120) || null;
      const netAmount = new Prisma.Decimal(Number(row.netAmount).toFixed(2));
      let shop = await tx.shop.findFirst({ where: { name: { equals: customerName, mode: "insensitive" } } });
      if (!shop) {
        shop = await tx.shop.create({ data: { name: customerName, territory: salesRoute, address: customerCode ? `Customer Code: ${customerCode}` : null, assignedDsrId: dsr.id } });
        shopsCreated += 1;
        seenShopIds.add(shop.id);
      } else if (!seenShopIds.has(shop.id)) {
        const updates = {};
        if (shop.assignedDsrId !== dsr.id) updates.assignedDsrId = dsr.id;
        if (!shop.territory && salesRoute) updates.territory = salesRoute;
        if (Object.keys(updates).length) {
          shop = await tx.shop.update({ where: { id: shop.id }, data: updates });
          shopsUpdated += 1;
        }
        seenShopIds.add(shop.id);
      }
      const invoiceNo = (String(row.invoiceNo || "").trim() || `PL-${picklistLabel.replace(/[^A-Z0-9-]/gi, "").slice(0, 16)}-${idx + 1}`).slice(0, 60);
      const idempotencyKey = `picklist:${existing.id}:${invoiceNo}`;
      const alreadyPosted = await tx.invoice.findFirst({ where: { OR: [{ invoiceNo }, { idempotencyKey }] }, select: { id: true } });
      if (alreadyPosted) {
        invoicesSkipped += 1;
        continue;
      }
      const invoice = await tx.invoice.create({
        data: {
          invoiceNo,
          idempotencyKey,
          shopId: shop.id,
          dsrId: dsr.id,
          createdById: req.session.user.id,
          grossAmount: netAmount,
          taxPercent: new Prisma.Decimal(0),
          taxAmount: new Prisma.Decimal(0),
          discountAmount: new Prisma.Decimal(0),
          netAmount,
          postedAt: deliveryDate,
          notes: `Pick list ${picklistLabel}${salesRoute ? ` · Route: ${salesRoute}` : ""}${customerCode ? ` · Code: ${customerCode}` : ""}`.slice(0, 500),
        },
      });
      await tx.shopLedger.create({
        data: {
          shopId: shop.id,
          referenceType: "invoice",
          referenceId: invoice.id,
          description: `Pick list ${picklistLabel} · Invoice ${invoiceNo}`.slice(0, 200),
          debit: netAmount,
          occurredAt: deliveryDate,
        },
      });
      invoicesPosted += 1;
      totalNet = totalNet.plus(netAmount);
    }
    const summary = {
      dsrId: dsr.id,
      dsrName: dsr.name,
      picklistNo: data.picklistNo || picklistLabel,
      shopsCreated,
      shopsUpdated,
      productsCreated,
      invoicesPosted,
      invoicesSkipped,
      totalNetAmount: totalNet.toFixed(2),
      finalizedAt: new Date().toISOString(),
      finalizedBy: req.session.user.name,
    };
    data.finalizedSummary = summary;
    data.extractedLineCount = items.length + invoices.length;
    const updated = await tx.documentImport.update({
      where: { id: existing.id },
      data: {
        extractedText: input.extractedText ?? existing.extractedText,
        parsedData: data,
        status: "finalized",
      },
    });
    await audit(tx, req.session.user.id, "picklist.finalized", "document_import", updated.id, summary);
    return { updated, summary };
  }, { timeout: 30_000 });
  res.json({ import: importView(result.updated), summary: result.summary });
}));
app.get("/api/imports/:id/file", requireAuth, asyncRoute(async (req, res) => {
  const item = await prisma.documentImport.findUnique({ where: { id: req.params.id } });
  if (!item || (item.createdById !== req.session.user.id && !["owner", "admin"].includes(req.session.user.role))) throw httpError(404, "Import not found");
  if (!isSafeFilePath(item.storagePath)) throw httpError(500, "Stored file path is invalid");
  res.type(item.mimeType).setHeader("Content-Disposition", `inline; filename="${basename(item.originalName).replaceAll('"', "")}"`).sendFile(item.storagePath);
}));
app.delete("/api/imports/:id", requireAuth, asyncRoute(async (req, res) => {
  const existing = await prisma.documentImport.findUnique({ where: { id: req.params.id } });
  if (!existing || !canReadImport(req.session.user, existing)) throw httpError(404, "Import not found");
  await prisma.$transaction(async (tx) => {
    await tx.documentImport.delete({ where: { id: existing.id } });
    await audit(tx, req.session.user.id, "document.deleted", "document_import", existing.id, { originalName: existing.originalName, status: existing.status });
  });
  if (existing.storagePath && isSafeFilePath(existing.storagePath)) {
    await unlink(existing.storagePath).catch(() => {});
  }
  res.json({ message: `Import "${existing.originalName}" deleted.` });
}));

app.get("/api/imports/:id/pdf", requireAuth, asyncRoute(async (req, res) => {
  const id = req.params.id;
  const shopIds = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const [item, linkedInvoices, rateProducts] = await Promise.all([
    prisma.documentImport.findUnique({ where: { id } }),
    prisma.invoice.findMany({
      where: { shopId: { in: shopIds }, idempotencyKey: { startsWith: `picklist:${id}:` } },
      include: {
        shop: { select: { name: true, territory: true } },
        dsr: { select: { name: true } },
        returns: { where: { status: "approved" }, include: { items: { include: { product: true } } } },
        payments: { where: { status: "cleared" } },
      },
      orderBy: [{ postedAt: "asc" }, { invoiceNo: "asc" }],
    }),
    prisma.product.findMany({
      where: { active: true },
      include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } },
    }),
  ]);
  const productBySku = new Map(rateProducts.map((p) => [String(p.sku || "").trim().toUpperCase(), p]));
  const productByName = new Map(rateProducts.map((p) => [String(p.name || "").trim().toLowerCase(), p]));
  let resolvedItem = item;
  if (!resolvedItem && linkedInvoices.length > 0) {
    const recentImports = await prisma.documentImport.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    resolvedItem = findMatchingPickImport(id, linkedInvoices, null, recentImports);
  }
  const canSeeImport = resolvedItem && canReadImport(req.session.user, resolvedItem);
  if (!canSeeImport && !linkedInvoices.length) throw httpError(404, "Pick list not found");

  const parsed = canSeeImport && resolvedItem.parsedData && typeof resolvedItem.parsedData === "object" ? resolvedItem.parsedData : {};
  const isConfirmed = linkedInvoices.length
    ? (await prisma.auditLog.count({ where: { action: "picklist.confirmed", entityType: "document_import", entityId: id } })) > 0
    : false;
  const picklistNo = String(parsed.picklistNo || (canSeeImport ? resolvedItem.originalName : "") || extractPicklistNoFromGroup(linkedInvoices) || "Pick List").trim();
  const safeFile = picklistNo.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60) || "pick-list";
  const dsrName = parsed.dsrName || linkedInvoices.find((i) => i.dsr)?.dsr?.name || "—";
  const routeName = parsed.route || linkedInvoices.find((i) => i.shop?.territory)?.shop?.territory || "—";
  const deliveryDate = parsed.deliveryDate || (linkedInvoices[0] ? linkedInvoices[0].postedAt.toLocaleDateString("en-PK") : (canSeeImport ? resolvedItem.createdAt.toLocaleDateString("en-PK") : "—"));
  const productRows = Array.isArray(parsed.items) ? parsed.items : [];
  const invoiceRows = linkedInvoices.length
    ? linkedInvoices.map((inv, idx) => ({
        row: idx + 1,
        invoiceNo: inv.invoiceNo,
        customerCode: (inv.notes?.match(/Code:\s*([^\s·]+)/i)?.[1]) || "—",
        customerName: inv.shop.name,
        salesRoute: inv.shop.territory || routeName,
        netAmount: Number(inv.netAmount || 0),
      }))
    : (Array.isArray(parsed.invoices) ? parsed.invoices.map((r, idx) => ({
        row: idx + 1,
        invoiceNo: r.invoiceNo || "—",
        customerCode: r.customerCode || "—",
        customerName: r.customerName || "—",
        salesRoute: r.salesRoute || routeName,
        netAmount: Number(r.netAmount || 0),
      })) : []);

  const totalBilled = invoiceRows.reduce((s, r) => s + Number(r.netAmount || 0), 0);
  const allReturns = linkedInvoices.flatMap((inv) => inv.returns || []);
  const totalReturned = allReturns.reduce((s, r) => s + Number(r.totalAmount || 0), 0);
  const totalReceived = linkedInvoices.reduce((s, inv) => s + (inv.payments || []).reduce((p, pay) => p + Number(pay.amount || 0), 0), 0);
  const finalNet = Math.max(0, totalBilled - totalReturned);
  const pendingBalance = Math.max(0, finalNet - totalReceived);

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=ScanBill-${safeFile}.pdf`);
  const doc = new PDFDocument({ size: "A4", margin: 36 });
  doc.pipe(res);
  const left = 36, width = 523;
  const badge = isConfirmed ? "CONFIRMED PICK LIST" : "ADJUSTED PICK LIST";
  drawScanBillHeader(doc, { badge, subtitle: "Verified & Adjusted Delivery Copy", pageWidth: width });

  // Title + Metadata box
  doc.font("Helvetica-Bold").fontSize(13).fillColor("#0a3330").text(`Pick List: ${picklistNo}`, left, doc.y);
  doc.moveDown(0.35);
  const boxY = doc.y;
  const boxH = 56;
  doc.save().roundedRect(left, boxY, width, boxH, 6).fillAndStroke("#f4faf7", "#cfe3db").restore();
  doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#647874")
    .text("ASSIGNED DSR", left + 12, boxY + 9)
    .text("DELIVERY DATE", left + 155, boxY + 9)
    .text("ROUTE", left + 275, boxY + 9)
    .text("VAN / WAREHOUSE", left + 385, boxY + 9);
  doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#132a27")
    .text(dsrName, left + 12, boxY + 20, { width: 135 })
    .text(String(deliveryDate), left + 155, boxY + 20, { width: 110 })
    .text(String(routeName), left + 275, boxY + 20, { width: 100 })
    .text([parsed.van, parsed.warehouse].filter(Boolean).join(" · ") || "—", left + 385, boxY + 20, { width: 128 });
  doc.font("Helvetica").fontSize(8).fillColor("#4b635e")
    .text(`Company: ${parsed.companyName || "—"}   ·   Delivery Person: ${parsed.deliveryPerson || "—"}   ·   Shops: ${invoiceRows.length}`, left + 12, boxY + 39, { width: width - 24 });
  doc.y = boxY + boxH + 14;

  const ensureSpace = (needed = 28) => {
    if (doc.y + needed > 765) {
      doc.addPage();
      drawScanBillHeader(doc, { badge, subtitle: `${picklistNo} (continued)`, pageWidth: width });
    }
  };

  // Product Summary table
  if (productRows.length > 0) {
    ensureSpace(50);
    doc.font("Helvetica-Bold").fontSize(10.5).fillColor("#0a3330").text("Product Summary", left, doc.y);
    doc.moveDown(0.3);
    const py = doc.y;
    doc.save().rect(left, py, width, 19).fill("#eef6f2").restore();
    doc.font("Helvetica-Bold").fontSize(8).fillColor("#35524c")
      .text("No", left + 6, py + 5.5, { width: 22 })
      .text("Code", left + 30, py + 5.5, { width: 56 })
      .text("Product Description", left + 90, py + 5.5, { width: 168 })
      .text("Qty (CS / PC)", left + 260, py + 5.5, { width: 68, align: "right" })
      .text("Net PC", left + 332, py + 5.5, { width: 58, align: "right" })
      .text("Net Amount", left + 394, py + 5.5, { width: 74, align: "right" })
      .text("Weight", left + 472, py + 5.5, { width: 45, align: "right" });
    doc.y = py + 22;
    let sumCs = 0, sumPc = 0, sumNetAmt = 0, sumWt = 0;
    productRows.forEach((p, idx) => {
      ensureSpace(18);
      const cs = Number(p.cartons || 0), pc = Number(p.pieces || 0), wt = Number(p.weight || 0);
      const matched = productBySku.get(String(p.productCode || "").trim().toUpperCase())
        || productByName.get(String(p.productName || "").trim().toLowerCase());
      const pcsPerCs = Number(matched?.piecesPerCarton || 1);
      const hasSavedRate = p.netRate !== undefined && p.netRate !== null && String(p.netRate).trim() !== "";
      const netRate = hasSavedRate ? Number(p.netRate) : Number(matched?.rates?.[0]?.pieceRate || 0);
      const hasSavedNet = p.netAmount !== undefined && p.netAmount !== null && String(p.netAmount).trim() !== "";
      const netAmt = hasSavedRate && hasSavedNet ? Number(p.netAmount) : ((cs * pcsPerCs) + pc) * netRate;
      sumCs += cs; sumPc += pc; sumNetAmt += netAmt; sumWt += wt;
      const ry = doc.y;
      doc.font("Helvetica").fontSize(8).fillColor("#132a27")
        .text(String(idx + 1), left + 6, ry, { width: 22 })
        .text(String(p.productCode || "—"), left + 30, ry, { width: 56 })
        .text(String(p.productName || "—").slice(0, 38), left + 90, ry, { width: 168 })
        .text(`${cs}CS ${pc}PC`, left + 260, ry, { width: 68, align: "right" })
        .text(netRate.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), left + 332, ry, { width: 58, align: "right" })
        .text(netAmt.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), left + 394, ry, { width: 74, align: "right" })
        .text(wt.toFixed(2), left + 472, ry, { width: 45, align: "right" });
      doc.save().moveTo(left, ry + 13).lineTo(left + width, ry + 13).strokeColor("#e8efec").lineWidth(0.5).stroke().restore();
      doc.y = ry + 16;
    });
    const ty = doc.y;
    doc.save().rect(left, ty, width, 18).fill("#f4faf7").restore();
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#0a3330")
      .text("Total", left + 90, ty + 5, { width: 168 })
      .text(`${sumCs}CS ${sumPc}PC`, left + 260, ty + 5, { width: 68, align: "right" })
      .text("—", left + 332, ty + 5, { width: 58, align: "right" })
      .text(sumNetAmt.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), left + 394, ty + 5, { width: 74, align: "right" })
      .text(sumWt.toFixed(2), left + 472, ty + 5, { width: 45, align: "right" });
    doc.y = ty + 28;
  }

  // Customer Invoices / Shops table
  if (invoiceRows.length > 0) {
    ensureSpace(50);
    doc.font("Helvetica-Bold").fontSize(10.5).fillColor("#0a3330").text("Customer Invoices / Shops", left, doc.y);
    doc.moveDown(0.3);
    const iy = doc.y;
    doc.save().rect(left, iy, width, 19).fill("#eef6f2").restore();
    doc.font("Helvetica-Bold").fontSize(8).fillColor("#35524c")
      .text("No", left + 6, iy + 5.5, { width: 24 })
      .text("Invoice", left + 32, iy + 5.5, { width: 88 })
      .text("Cust. Code", left + 124, iy + 5.5, { width: 74 })
      .text("Customer Name", left + 202, iy + 5.5, { width: 170 })
      .text("Route", left + 376, iy + 5.5, { width: 64 })
      .text("Net Payable", left + 444, iy + 5.5, { width: 73, align: "right" });
    doc.y = iy + 22;
    invoiceRows.forEach((inv, idx) => {
      ensureSpace(18);
      const ry = doc.y;
      doc.font("Helvetica").fontSize(8.2).fillColor("#132a27")
        .text(String(idx + 1), left + 6, ry, { width: 24 })
        .text(String(inv.invoiceNo || "—"), left + 32, ry, { width: 88 })
        .text(String(inv.customerCode || "—"), left + 124, ry, { width: 74 })
        .text(String(inv.customerName || "—").slice(0, 36), left + 202, ry, { width: 170 })
        .text(String(inv.salesRoute || "—").slice(0, 12), left + 376, ry, { width: 64 })
        .text(Number(inv.netAmount || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), left + 444, ry, { width: 73, align: "right" });
      doc.save().moveTo(left, ry + 13).lineTo(left + width, ry + 13).strokeColor("#e8efec").lineWidth(0.5).stroke().restore();
      doc.y = ry + 16;
    });
    const ity = doc.y;
    doc.save().rect(left, ity, width, 18).fill("#f4faf7").restore();
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#0a3330")
      .text(`Total (${invoiceRows.length} shops)`, left + 202, ity + 5, { width: 230 })
      .text(fmtPdfMoney(totalBilled), left + 422, ity + 5, { width: 95, align: "right" });
    doc.y = ity + 28;
  }

  // Returns & Settlement Summary (when finalized invoices exist or returns recorded)
  if (linkedInvoices.length > 0) {
    ensureSpace(110);
    const boxW = 240;
    const sx = left + width - boxW;
    const sy = doc.y;
    const returnedItemsList = allReturns.flatMap((r) => (r.items || []).map((ri) => `${ri.product?.name || "Item"} × ${ri.quantity} (${fmtPdfMoney(ri.amount)})`));
    if (returnedItemsList.length > 0) {
      doc.font("Helvetica-Bold").fontSize(9).fillColor("#0a3330").text("Returned Items", left, sy);
      let ry = sy + 14;
      doc.font("Helvetica").fontSize(8).fillColor("#4b635e");
      for (const line of returnedItemsList.slice(0, 8)) {
        doc.text(`• ${line}`, left, ry, { width: width - boxW - 18 });
        ry += 12;
      }
    }
    doc.save().roundedRect(sx, sy, boxW, 88, 6).fillAndStroke("#f4faf7", "#cfe3db").restore();
    doc.font("Helvetica").fontSize(8.8).fillColor("#4b635e")
      .text("Billed total:", sx + 12, sy + 10).text(fmtPdfMoney(totalBilled), sx + 12, sy + 10, { width: boxW - 24, align: "right" })
      .text("Returned:", sx + 12, sy + 24).fillColor(totalReturned > 0 ? "#b9382e" : "#4b635e").text(totalReturned > 0 ? `- ${fmtPdfMoney(totalReturned)}` : "Rs 0.00", sx + 12, sy + 24, { width: boxW - 24, align: "right" })
      .fillColor("#0a3330").font("Helvetica-Bold").fontSize(9.5)
      .text("Final Net Sale:", sx + 12, sy + 40).text(fmtPdfMoney(finalNet), sx + 12, sy + 40, { width: boxW - 24, align: "right" });
    doc.save().moveTo(sx + 10, sy + 54).lineTo(sx + boxW - 10, sy + 54).strokeColor("#cfe3db").lineWidth(0.75).stroke().restore();
    doc.font("Helvetica").fontSize(8.8).fillColor("#0f6b47")
      .text("Received:", sx + 12, sy + 58).text(fmtPdfMoney(totalReceived), sx + 12, sy + 58, { width: boxW - 24, align: "right" })
      .font("Helvetica-Bold").fillColor(pendingBalance > 0 ? "#9a6510" : "#0f6b47")
      .text("Pending Balance:", sx + 12, sy + 72).text(fmtPdfMoney(pendingBalance), sx + 12, sy + 72, { width: boxW - 24, align: "right" });
    doc.y = Math.max(doc.y, sy + 104);
  }

  // Signature footer
  ensureSpace(64);
  const sigY = Math.max(doc.y + 18, 720);
  doc.save()
    .moveTo(left, sigY).lineTo(left + 160, sigY).strokeColor("#132a27").lineWidth(0.8).stroke()
    .moveTo(left + width - 160, sigY).lineTo(left + width, sigY).stroke()
    .restore();
  doc.font("Helvetica").fontSize(8.2).fillColor("#4b635e")
    .text("Issued by (Stamp & Sign)", left, sigY + 5, { width: 160 })
    .text("Received by (Sign & Date)", left + width - 160, sigY + 5, { width: 160, align: "right" });
  doc.font("Helvetica").fontSize(7.5).fillColor("#849692")
    .text("Generated by ScanBill Studio · Adjusted copy for verification & records", left, sigY + 28, { width, align: "center" });
  doc.end();
}));

async function reportData(req) {
  const { from, to } = await dashboardRange(req);
  const accessible = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const selectedShop = req.query.shopId ? String(req.query.shopId) : null;
  if (selectedShop && !accessible.includes(selectedShop)) throw httpError(404, "Shop not found");
  const where = { shopId: selectedShop ? { in: [selectedShop] } : { in: accessible }, postedAt: { gte: from, lte: to }, ...(req.query.dsrId ? { dsrId: String(req.query.dsrId) } : {}), ...(req.query.orderBookerId ? { orderBookerId: String(req.query.orderBookerId) } : {}) };
  const invoices = await prisma.invoice.findMany({ where, include: { shop: { select: { name: true } }, dsr: { select: { name: true } }, orderBooker: { select: { name: true } }, items: { include: { product: { include: { brand: true } } } } }, orderBy: { postedAt: "desc" } });
  return { from, to, invoices };
}
async function buildReportOverview(req) {
  const fromRaw = req.query.from || req.query.date;
  const toRaw = req.query.to || req.query.date;
  const rangeReq = { query: { ...req.query, ...(fromRaw ? { from: fromRaw } : {}), ...(toRaw ? { to: toRaw } : {}) } };
  const { from, to } = await dashboardRange(rangeReq);
  const accessible = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const selectedShop = req.query.shopId ? String(req.query.shopId) : null;
  if (selectedShop && !accessible.includes(selectedShop)) throw httpError(404, "Shop not found");
  const dsrFilter = req.query.dsrId ? String(req.query.dsrId) : null;
  const brandFilter = req.query.brand ? String(req.query.brand).trim().toLowerCase() : null;
  const where = {
    shopId: selectedShop ? { in: [selectedShop] } : { in: accessible },
    postedAt: { gte: from, lte: to },
    ...(dsrFilter ? { dsrId: dsrFilter } : {}),
    ...(req.query.orderBookerId ? { orderBookerId: String(req.query.orderBookerId) } : {}),
  };
  const invoices = await prisma.invoice.findMany({
    where,
    include: {
      shop: { select: { name: true } },
      dsr: { select: { id: true, name: true } },
      orderBooker: { select: { name: true } },
      items: { include: { product: { include: { brand: true } } } },
      returns: {
        where: { status: "approved" },
        include: { items: { include: { product: { include: { brand: true } } } } },
      },
    },
    orderBy: { postedAt: "desc" },
  });
  const invoiceIds = invoices.map((i) => i.id);
  const clearedPayments = invoiceIds.length
    ? await prisma.payment.groupBy({
        by: ["invoiceId"],
        where: { invoiceId: { in: invoiceIds }, status: "cleared" },
        _sum: { amount: true },
      })
    : [];
  const paidByInvoice = new Map(clearedPayments.map((r) => [r.invoiceId, new Prisma.Decimal(r._sum.amount || 0)]));

  const pickGroups = new Map();
  const manualInvoices = [];
  for (const inv of invoices) {
    const match = String(inv.idempotencyKey || "").match(/^picklist:([^:]+):/);
    if (match) {
      const importId = match[1];
      if (!pickGroups.has(importId)) pickGroups.set(importId, []);
      pickGroups.get(importId).push(inv);
    } else {
      manualInvoices.push(inv);
    }
  }
  const importIds = [...pickGroups.keys()];
  const [directImports, allProducts] = await Promise.all([
    importIds.length
      ? prisma.documentImport.findMany({ where: { id: { in: importIds } }, select: { id: true, originalName: true, parsedData: true, createdAt: true } })
      : Promise.resolve([]),
    prisma.product.findMany({
      include: { brand: true, rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } },
      orderBy: [{ active: "desc" }, { name: "asc" }],
    }),
  ]);
  const importMap = new Map(directImports.map((imp) => [imp.id, imp]));
  const hasMissing = importIds.some((id) => !importMap.has(id));
  const recentImports = hasMissing
    ? await prisma.documentImport.findMany({ select: { id: true, originalName: true, parsedData: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 })
    : [];
  const productBySku = new Map();
  const productByName = new Map();
  for (const prod of allProducts) {
    const skuKey = String(prod.sku || "").trim().toUpperCase();
    const nameKey = String(prod.name || "").trim().toLowerCase();
    if (skuKey && !productBySku.has(skuKey)) productBySku.set(skuKey, prod);
    if (nameKey && !productByName.has(nameKey)) productByName.set(nameKey, prod);
  }

  let totalBilled = new Prisma.Decimal(0);
  let totalReturned = new Prisma.Decimal(0);
  let totalReceived = new Prisma.Decimal(0);
  const dsrMap = new Map();
  const dateMap = new Map();
  const skuMap = new Map();
  const invoiceRows = [];

  const getDsrBucket = (dsr) => {
    const key = dsr?.id || "__unassigned__";
    if (!dsrMap.has(key)) {
      dsrMap.set(key, {
        dsrId: dsr?.id || null,
        dsrName: dsr?.name || "Manual / Unassigned",
        pickSet: new Set(),
        invoiceCount: 0,
        billed: new Prisma.Decimal(0),
        returned: new Prisma.Decimal(0),
        received: new Prisma.Decimal(0),
      });
    }
    return dsrMap.get(key);
  };
  const getDateBucket = (dateKey) => {
    if (!dateMap.has(dateKey)) {
      dateMap.set(dateKey, {
        date: dateKey,
        pickSet: new Set(),
        invoiceCount: 0,
        billed: new Prisma.Decimal(0),
        returned: new Prisma.Decimal(0),
        received: new Prisma.Decimal(0),
      });
    }
    return dateMap.get(dateKey);
  };
  const getSkuBucket = ({ sku, brand, productName, netRate }) => {
    const key = String(sku || productName || "UNKNOWN").trim().toUpperCase();
    if (!skuMap.has(key)) {
      skuMap.set(key, {
        sku: String(sku || "—"),
        brand: String(brand || "—"),
        productName: String(productName || "Unknown"),
        cartons: 0,
        pieces: 0,
        dispatchedQty: 0,
        returnedQty: 0,
        netRate: Number(netRate || 0),
        billedAmount: new Prisma.Decimal(0),
        returnedAmount: new Prisma.Decimal(0),
      });
    }
    const bucket = skuMap.get(key);
    if (!bucket.netRate && Number(netRate || 0) > 0) bucket.netRate = Number(netRate);
    return bucket;
  };

  for (const inv of invoices) {
    const pickMatch = String(inv.idempotencyKey || "").match(/^picklist:([^:]+):/);
    const pickId = pickMatch ? pickMatch[1] : null;
    const invRet = inv.returns.reduce((acc, r) => acc.plus(r.totalAmount), new Prisma.Decimal(0));
    const invRec = paidByInvoice.get(inv.id) || new Prisma.Decimal(0);
    const invNet = Prisma.Decimal.max(0, inv.netAmount.minus(invRet));
    const invPend = Prisma.Decimal.max(0, invNet.minus(invRec));
    const dateKey = pakistanDateString(inv.postedAt);

    totalBilled = totalBilled.plus(inv.netAmount);
    totalReturned = totalReturned.plus(invRet);
    totalReceived = totalReceived.plus(invRec);

    const dsrBucket = getDsrBucket(inv.dsr);
    dsrBucket.invoiceCount += 1;
    if (pickId) dsrBucket.pickSet.add(pickId);
    dsrBucket.billed = dsrBucket.billed.plus(inv.netAmount);
    dsrBucket.returned = dsrBucket.returned.plus(invRet);
    dsrBucket.received = dsrBucket.received.plus(invRec);

    const dateBucket = getDateBucket(dateKey);
    dateBucket.invoiceCount += 1;
    if (pickId) dateBucket.pickSet.add(pickId);
    dateBucket.billed = dateBucket.billed.plus(inv.netAmount);
    dateBucket.returned = dateBucket.returned.plus(invRet);
    dateBucket.received = dateBucket.received.plus(invRec);

    for (const r of inv.returns) {
      for (const ri of r.items) {
        const prod = ri.product;
        const bName = prod?.brand?.name || "—";
        if (brandFilter && bName.toLowerCase() !== brandFilter) continue;
        const rate = Number(prod?.rates?.[0]?.pieceRate || 0);
        const bucket = getSkuBucket({ sku: prod?.sku, brand: bName, productName: prod?.name, netRate: rate });
        bucket.returnedQty += Number(ri.quantity || 0);
        bucket.returnedAmount = bucket.returnedAmount.plus(ri.amount || 0);
      }
    }

    invoiceRows.push({
      invoiceNo: inv.invoiceNo,
      postedAt: inv.postedAt,
      date: dateKey,
      shop: inv.shop.name,
      dsr: inv.dsr?.name || "—",
      source: pickId ? "Pick list" : "Manual",
      billed: inv.netAmount.toFixed(2),
      returned: invRet.toFixed(2),
      netSale: invNet.toFixed(2),
      received: invRec.toFixed(2),
      pending: invPend.toFixed(2),
    });
  }

  for (const inv of manualInvoices) {
    for (const it of inv.items) {
      const prod = it.product;
      const bName = prod?.brand?.name || "—";
      if (brandFilter && bName.toLowerCase() !== brandFilter) continue;
      const bucket = getSkuBucket({ sku: prod?.sku, brand: bName, productName: prod?.name, netRate: Number(it.unitRate || 0) });
      const lineNet = Prisma.Decimal.max(0, new Prisma.Decimal(it.grossAmount).minus(it.discountAmount || 0));
      bucket.cartons += Number(it.cartons || 0);
      bucket.pieces += Number(it.pieces || 0) + Number(it.freePieces || 0);
      bucket.dispatchedQty += Number(it.quantity || 0) + Number(it.freePieces || 0);
      bucket.billedAmount = bucket.billedAmount.plus(lineNet);
    }
  }

  if (!selectedShop) {
    for (const [importId, group] of pickGroups.entries()) {
      const imp = findMatchingPickImport(importId, group, importMap, recentImports);
      const parsed = imp?.parsedData && typeof imp.parsedData === "object" ? imp.parsedData : {};
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      for (const it of items) {
        const productCode = String(it.productCode || "").trim();
        const productName = String(it.productName || "").trim();
        const matched = productBySku.get(productCode.toUpperCase()) || productByName.get(productName.toLowerCase()) || null;
        const bName = matched?.brand?.name || inferBrandName(productName);
        if (brandFilter && bName.toLowerCase() !== brandFilter) continue;
        const pcsPerCs = Number(matched?.piecesPerCarton || 1);
        const cs = Math.max(0, Number(it.cartons || 0));
        const pc = Math.max(0, Number(it.pieces || 0));
        const qty = cs * pcsPerCs + pc;
        const savedRate = Number(it.netRate || 0);
        const rateBookNet = Number(matched?.rates?.[0]?.pieceRate || 0);
        const netRate = savedRate > 0 ? savedRate : rateBookNet;
        const lineAmt = new Prisma.Decimal((qty * netRate).toFixed(2));
        const bucket = getSkuBucket({
          sku: matched?.sku || productCode || "—",
          brand: bName,
          productName: matched?.name || productName,
          netRate,
        });
        bucket.cartons += cs;
        bucket.pieces += pc;
        bucket.dispatchedQty += qty;
        bucket.billedAmount = bucket.billedAmount.plus(lineAmt);
      }
    }
  }

  const finalizeGroup = (g) => {
    const netSale = Prisma.Decimal.max(0, g.billed.minus(g.returned));
    const pending = Prisma.Decimal.max(0, netSale.minus(g.received));
    return {
      pickListCount: g.pickSet.size,
      invoiceCount: g.invoiceCount,
      billed: g.billed.toFixed(2),
      returned: g.returned.toFixed(2),
      netSale: netSale.toFixed(2),
      received: g.received.toFixed(2),
      pending: pending.toFixed(2),
      _netNum: Number(netSale),
    };
  };

  const byDsr = [...dsrMap.values()]
    .map((g) => ({ dsrId: g.dsrId, dsrName: g.dsrName, ...finalizeGroup(g) }))
    .sort((a, b) => b._netNum - a._netNum)
    .map(({ _netNum, ...row }) => row);

  const byDate = [...dateMap.values()]
    .map((g) => ({ date: g.date, ...finalizeGroup(g) }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(({ _netNum, ...row }) => row);

  const bySku = [...skuMap.values()]
    .map((b) => {
      const netQty = Math.max(0, b.dispatchedQty - b.returnedQty);
      const netSale = Prisma.Decimal.max(0, b.billedAmount.minus(b.returnedAmount));
      return {
        sku: b.sku,
        brand: b.brand,
        productName: b.productName,
        cartons: b.cartons,
        pieces: b.pieces,
        dispatchedQty: b.dispatchedQty,
        returnedQty: b.returnedQty,
        netQty,
        netRate: b.netRate.toFixed(2),
        billedAmount: b.billedAmount.toFixed(2),
        returnedAmount: b.returnedAmount.toFixed(2),
        netSale: netSale.toFixed(2),
        _netNum: Number(netSale),
      };
    })
    .sort((a, b) => b._netNum - a._netNum)
    .map(({ _netNum, ...row }) => row);

  const totalNet = Prisma.Decimal.max(0, totalBilled.minus(totalReturned));
  const totalPending = Prisma.Decimal.max(0, totalNet.minus(totalReceived));
  const stockOverview = await buildInventoryOverview({ from, to, brandFilter });

  return {
    from: pakistanDateString(from),
    to: pakistanDateString(to),
    summary: {
      invoiceCount: invoices.length,
      pickListCount: pickGroups.size,
      billed: totalBilled.toFixed(2),
      returned: totalReturned.toFixed(2),
      netSale: totalNet.toFixed(2),
      received: totalReceived.toFixed(2),
      pending: totalPending.toFixed(2),
    },
    byDsr,
    bySku,
    byDate,
    invoices: invoiceRows,
    stockSheet: stockOverview.items,
    stockSummary: stockOverview.summary,
  };
}

function formatReportTable(view, overview) {
  const sumDec = (rows, key) => rows.reduce((t, r) => t.plus(new Prisma.Decimal(r[key] || 0)), new Prisma.Decimal(0)).toFixed(2);
  const sumInt = (rows, key) => rows.reduce((t, r) => t + Number(r[key] || 0), 0);
  if (view === "stock") {
    const s = overview.stockSummary;
    return {
      title: "Stock Sheet Report",
      filename: `scanbill-stock-sheet-${overview.from}-to-${overview.to}`,
      headers: ["SKU", "Description", "Opening PC", "Received Co.", "Transfer Out", "Sale PC", "Closing PC", "Closing CS", "Tons", "Value"],
      rows: (overview.stockSheet || []).map((r) => [r.sku, r.name, r.openingQty, r.receivedCompany, r.transferOut, r.saleQty, r.closingQty, r.closingCartons, r.tons, r.stockValue]),
      totals: ["Total", `${s.skuCount} SKUs`, s.totalOpening, s.totalReceived, s.totalTransfer, s.totalSale, s.totalClosing, s.totalCartons, s.totalTons, s.totalValue],
    };
  }
  if (view === "dsr") {
    return {
      title: "DSR-wise Sales Report",
      filename: `scanbill-dsr-report-${overview.from}-to-${overview.to}`,
      headers: ["DSR", "Pick Lists", "Invoices", "Billed", "Returns", "Net Sale", "Received", "Pending"],
      rows: overview.byDsr.map((r) => [r.dsrName, r.pickListCount, r.invoiceCount, r.billed, r.returned, r.netSale, r.received, r.pending]),
      totals: ["Total", sumInt(overview.byDsr, "pickListCount"), sumInt(overview.byDsr, "invoiceCount"), overview.summary.billed, overview.summary.returned, overview.summary.netSale, overview.summary.received, overview.summary.pending],
    };
  }
  if (view === "sku") {
    return {
      title: "SKU-wise Sales Report",
      filename: `scanbill-sku-report-${overview.from}-to-${overview.to}`,
      headers: ["SKU", "Brand", "Product", "Qty Out", "Returned", "Net Qty", "Net PC", "Billed", "Returns", "Net Sale"],
      rows: overview.bySku.map((r) => [r.sku, r.brand, r.productName, r.dispatchedQty, r.returnedQty, r.netQty, r.netRate, r.billedAmount, r.returnedAmount, r.netSale]),
      totals: ["Total", "", `${overview.bySku.length} SKUs`, sumInt(overview.bySku, "dispatchedQty"), sumInt(overview.bySku, "returnedQty"), sumInt(overview.bySku, "netQty"), "", sumDec(overview.bySku, "billedAmount"), sumDec(overview.bySku, "returnedAmount"), sumDec(overview.bySku, "netSale")],
    };
  }
  if (view === "daily") {
    return {
      title: "Daily Sales Report",
      filename: `scanbill-daily-report-${overview.from}-to-${overview.to}`,
      headers: ["Date", "Pick Lists", "Invoices", "Billed", "Returns", "Net Sale", "Received", "Pending"],
      rows: overview.byDate.map((r) => [r.date, r.pickListCount, r.invoiceCount, r.billed, r.returned, r.netSale, r.received, r.pending]),
      totals: ["Total", sumInt(overview.byDate, "pickListCount"), sumInt(overview.byDate, "invoiceCount"), overview.summary.billed, overview.summary.returned, overview.summary.netSale, overview.summary.received, overview.summary.pending],
    };
  }
  return {
    title: "Invoice Detail Report",
    filename: `scanbill-invoices-report-${overview.from}-to-${overview.to}`,
    headers: ["Invoice", "Date", "Shop", "DSR", "Source", "Billed", "Returns", "Net Sale", "Received", "Pending"],
    rows: overview.invoices.map((r) => [r.invoiceNo, r.date, r.shop, r.dsr, r.source, r.billed, r.returned, r.netSale, r.received, r.pending]),
    totals: ["Total", "", `${overview.invoices.length} invoices`, "", "", overview.summary.billed, overview.summary.returned, overview.summary.netSale, overview.summary.received, overview.summary.pending],
  };
}

app.get("/api/reports/overview", requireAuth, asyncRoute(async (req, res) => {
  res.json(await buildReportOverview(req));
}));

app.get("/api/reports/summary", requireAuth, asyncRoute(async (req, res) => {
  const data = await reportData(req);
  const result = data.invoices.reduce((sum, invoice) => ({ gross: sum.gross.plus(invoice.grossAmount), tax: sum.tax.plus(invoice.taxAmount), discounts: sum.discounts.plus(invoice.discountAmount), net: sum.net.plus(invoice.netAmount) }), { gross: new Prisma.Decimal(0), tax: new Prisma.Decimal(0), discounts: new Prisma.Decimal(0), net: new Prisma.Decimal(0) });
  res.json({ from: data.from.toISOString(), to: data.to.toISOString(), invoiceCount: data.invoices.length, gross: result.gross.toFixed(2), tax: result.tax.toFixed(2), discounts: result.discounts.toFixed(2), net: result.net.toFixed(2), invoices: data.invoices.map((i) => ({ invoiceNo: i.invoiceNo, shop: i.shop.name, dsr: i.dsr?.name, orderBooker: i.orderBooker?.name, postedAt: i.postedAt, gross: i.grossAmount.toFixed(2), tax: i.taxAmount.toFixed(2), discounts: i.discountAmount.toFixed(2), net: i.netAmount.toFixed(2) })) });
}));
app.get("/api/reports/brands/daily", requireAuth, asyncRoute(async (req, res) => {
  const reportDate = req.query.date ? String(req.query.date) : pakistanDateString();
  const from = parseDate(reportDate, "report date");
  const to = parseDate(reportDate, "report date", true);
  const shopIds = (await prisma.shop.findMany({ where: accessibleShopWhere(req.session.user), select: { id: true } })).map((s) => s.id);
  const selectedShop = req.query.shopId ? String(req.query.shopId) : null;
  if (selectedShop && !shopIds.includes(selectedShop)) throw httpError(404, "Shop not found");
  const invoices = await prisma.invoice.findMany({ where: { shopId: selectedShop ? { in: [selectedShop] } : { in: shopIds }, postedAt: { gte: from, lte: to }, ...(req.query.dsrId ? { dsrId: String(req.query.dsrId) } : {}), ...(req.query.orderBookerId ? { orderBookerId: String(req.query.orderBookerId) } : {}) }, include: { items: { include: { product: { include: { brand: true } } } } } });
  const groups = new Map();
  for (const invoice of invoices) for (const item of invoice.items) {
    if (req.query.brand && item.product.brand.name !== req.query.brand) continue;
    const brand = item.product.brand.name;
    const row = groups.get(brand) || { brand, cartons: 0, pieces: 0, quantity: 0, gross: new Prisma.Decimal(0), tax: new Prisma.Decimal(0), discounts: new Prisma.Decimal(0), finalSales: new Prisma.Decimal(0) };
    row.cartons += item.cartons; row.pieces += item.pieces + item.freePieces; row.quantity += item.quantity + item.freePieces;
    row.gross = row.gross.plus(item.grossAmount); row.discounts = row.discounts.plus(item.discountAmount);
    const share = invoice.grossAmount.isZero() ? new Prisma.Decimal(0) : item.grossAmount.div(invoice.grossAmount);
    row.tax = row.tax.plus(invoice.taxAmount.mul(share).toDecimalPlaces(2));
    row.finalSales = row.finalSales.plus(item.grossAmount.minus(item.discountAmount).plus(invoice.taxAmount.mul(share)).toDecimalPlaces(2));
    groups.set(brand, row);
  }
  const pieceSize = Number(req.query.pieceSize || 1);
  if (!Number.isSafeInteger(pieceSize) || pieceSize < 1 || pieceSize > 1_000_000) throw httpError(400, "Piece pack size must be a positive whole number");
  res.json({ date: pakistanDateString(from), pieceSize, rows: [...groups.values()].map((r) => ({ ...r, wholePacks: Math.floor(r.quantity / pieceSize), leftoverPieces: r.quantity % pieceSize, gross: r.gross.toFixed(2), tax: r.tax.toFixed(2), discounts: r.discounts.toFixed(2), finalSales: r.finalSales.toFixed(2) })) });
}));
function csvCell(value) { let safe = String(value ?? "").replaceAll("\r", " ").replaceAll("\n", " "); if (/^[=+@]/.test(safe) || (safe.startsWith("-") && !/^-?\d+(\.\d+)?$/.test(safe))) safe = `'${safe}`; return `"${safe.replaceAll('"', '""')}"`; }
app.get("/api/reports/export.csv", requireAuth, asyncRoute(async (req, res) => {
  const view = ["dsr", "sku", "daily", "invoices", "stock"].includes(String(req.query.view || "")) ? String(req.query.view) : "invoices";
  const overview = await buildReportOverview(req);
  const tableData = formatReportTable(view, overview);
  const lines = [tableData.headers, ...tableData.rows, tableData.totals];
  res.type("text/csv").setHeader("Content-Disposition", `attachment; filename=${tableData.filename}.csv`).send(lines.map((row) => row.map(csvCell).join(",")).join("\r\n"));
}));
app.get("/api/reports/export.pdf", requireAuth, asyncRoute(async (req, res) => {
  const view = ["dsr", "sku", "daily", "invoices", "stock"].includes(String(req.query.view || "")) ? String(req.query.view) : "invoices";
  const overview = await buildReportOverview(req);
  const tableData = formatReportTable(view, overview);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=${tableData.filename}.pdf`);
  const doc = new PDFDocument({ size: "A4", margin: 36, layout: "landscape" });
  doc.pipe(res);
  const left = 36;
  const pageWidth = doc.page.width - 72;
  drawScanBillHeader(doc, { badge: view.toUpperCase() + " REPORT", subtitle: `${tableData.title} · ${overview.from} to ${overview.to}`, pageWidth });
  const cols = tableData.headers.length;
  const colW = pageWidth / cols;
  const drawRow = (cells, y, { header = false, total = false } = {}) => {
    if (header) doc.save().rect(left, y, pageWidth, 20).fill("#eef6f2").restore();
    if (total) doc.save().rect(left, y, pageWidth, 20).fill("#f4faf7").restore();
    doc.font(header || total ? "Helvetica-Bold" : "Helvetica").fontSize(header ? 7.8 : 7.6).fillColor(header ? "#35524c" : "#132a27");
    cells.forEach((cell, i) => {
      const textVal = String(cell ?? "").slice(0, 26);
      const isNum = i >= 2 && /^-?\d+(\.\d+)?$/.test(String(cell ?? ""));
      doc.text(textVal, left + i * colW + 4, y + 6, { width: colW - 8, align: isNum || (header && i >= 3) ? "right" : "left", lineBreak: false });
    });
    if (!header && !total) {
      doc.save().moveTo(left, y + 17).lineTo(left + pageWidth, y + 17).strokeColor("#e8efec").lineWidth(0.5).stroke().restore();
    }
  };
  let y = doc.y;
  drawRow(tableData.headers, y, { header: true });
  y += 22;
  for (const row of tableData.rows) {
    if (y > 535) {
      doc.addPage();
      drawScanBillHeader(doc, { badge: view.toUpperCase() + " REPORT", subtitle: `${tableData.title} (continued)`, pageWidth });
      y = doc.y;
      drawRow(tableData.headers, y, { header: true });
      y += 22;
    }
    drawRow(row, y);
    y += 18;
  }
  if (y > 535) {
    doc.addPage();
    drawScanBillHeader(doc, { badge: view.toUpperCase() + " REPORT", subtitle: `${tableData.title} (totals)`, pageWidth });
    y = doc.y;
  }
  drawRow(tableData.totals, y + 2, { total: true });
  doc.end();
}));

async function buildInventoryOverview({ from = null, to = null, brandFilter = null } = {}) {
  const todayStr = pakistanDateString();
  const rangeFrom = from || parseDate(todayStr, "date");
  const rangeTo = to || parseDate(todayStr, "date", true);
  const [products, rangeMovements, afterMovements, recentMovements] = await Promise.all([
    prisma.product.findMany({
      where: { active: true },
      include: {
        brand: true,
        rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 },
      },
      orderBy: [{ brand: { name: "asc" } }, { name: "asc" }],
    }),
    prisma.stockMovement.findMany({
      where: { occurredAt: { gte: rangeFrom, lte: rangeTo } },
      select: { productId: true, type: true, quantityDelta: true },
    }),
    prisma.stockMovement.groupBy({
      by: ["productId"],
      where: { occurredAt: { gt: rangeTo } },
      _sum: { quantityDelta: true },
    }),
    prisma.stockMovement.findMany({
      include: {
        product: { select: { id: true, sku: true, name: true, brand: { select: { name: true } } } },
        createdBy: { select: { name: true } },
      },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
  ]);
  const afterByProd = new Map(afterMovements.map((r) => [r.productId, Number(r._sum.quantityDelta || 0)]));
  const rangeByProd = new Map();
  for (const m of rangeMovements) {
    if (!rangeByProd.has(m.productId)) {
      rangeByProd.set(m.productId, { receivedCompany: 0, transferOut: 0, grossSale: 0, returnIn: 0, openingInRange: 0, otherAdjust: 0 });
    }
    const b = rangeByProd.get(m.productId);
    const d = Number(m.quantityDelta || 0);
    if (m.type === "stock_in") b.receivedCompany += Math.max(0, d);
    else if (m.type === "transfer_out") b.transferOut += Math.max(0, -d);
    else if (m.type === "sale" || m.type === "picklist_out") b.grossSale += Math.max(0, -d);
    else if (m.type === "return_in") b.returnIn += Math.max(0, d);
    else if (m.type === "opening") b.openingInRange += d;
    else b.otherAdjust += d;
  }

  let totalValue = new Prisma.Decimal(0);
  let totalOpening = 0;
  let totalReceived = 0;
  let totalTransfer = 0;
  let totalSale = 0;
  let totalClosing = 0;
  let totalCartonsExact = 0;
  let totalTonsExact = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let negativeStockCount = 0;

  const filteredProducts = brandFilter
    ? products.filter((p) => p.brand.name.toLowerCase() === brandFilter)
    : products;

  const items = filteredProducts.map((p) => {
    const currentStock = Number(p.stockQty || 0);
    const afterDelta = afterByProd.get(p.id) || 0;
    const closingQty = currentStock - afterDelta;
    const rb = rangeByProd.get(p.id) || { receivedCompany: 0, transferOut: 0, grossSale: 0, returnIn: 0, openingInRange: 0, otherAdjust: 0 };
    const saleQty = Math.max(0, rb.grossSale - rb.returnIn);
    const netInRange = rb.receivedCompany - rb.transferOut - rb.grossSale + rb.returnIn + rb.otherAdjust + rb.openingInRange;
    const preRange = closingQty - netInRange;
    const openingQty = preRange + rb.openingInRange;

    const reorderLevel = Number(p.reorderLevel || 0);
    const pcsPerCs = Math.max(1, Number(p.piecesPerCarton || 1));
    const netWeightKg = Number(p.netWeight || 0);
    const netRate = new Prisma.Decimal(p.rates?.[0]?.pieceRate || 0);
    const stockValue = closingQty > 0 ? netRate.mul(closingQty) : new Prisma.Decimal(0);
    const { cartons, loosePieces } = piecesToCartonsPieces(closingQty, pcsPerCs);
    const closingCartonsNum = closingQty / pcsPerCs;
    const tonsNum = (closingQty * netWeightKg) / 1000;
    const status = stockStatus(closingQty, reorderLevel);

    totalValue = totalValue.plus(stockValue);
    totalOpening += openingQty;
    totalReceived += rb.receivedCompany;
    totalTransfer += rb.transferOut;
    totalSale += saleQty;
    totalClosing += closingQty;
    totalCartonsExact += closingCartonsNum;
    totalTonsExact += tonsNum;
    if (status === "low") lowStockCount += 1;
    if (status === "out") outOfStockCount += 1;
    if (status === "negative") negativeStockCount += 1;

    return {
      id: p.id,
      sku: p.sku,
      brand: p.brand.name,
      name: p.name,
      piecesPerCarton: pcsPerCs,
      netWeight: netWeightKg > 0 ? netWeightKg.toFixed(4) : null,
      stockQty: currentStock,
      openingQty,
      receivedCompany: rb.receivedCompany,
      transferOut: rb.transferOut,
      saleQty,
      returnIn: rb.returnIn,
      closingQty,
      closingCartons: Math.round(closingCartonsNum),
      closingCartonsExact: Number(closingCartonsNum.toFixed(2)),
      tons: tonsNum > 0 ? tonsNum.toFixed(3) : "0.00",
      cartons,
      loosePieces,
      reorderLevel,
      netRate: netRate.toFixed(2),
      stockValue: stockValue.toFixed(2),
      status,
    };
  });

  return {
    date: pakistanDateString(rangeTo),
    from: pakistanDateString(rangeFrom),
    to: pakistanDateString(rangeTo),
    summary: {
      skuCount: items.length,
      totalOpening,
      totalReceived,
      totalTransfer,
      totalSale,
      totalClosing,
      totalPieces: totalClosing,
      totalCartons: Math.round(totalCartonsExact),
      totalTons: totalTonsExact.toFixed(2),
      totalValue: totalValue.toFixed(2),
      lowStockCount,
      outOfStockCount,
      negativeStockCount,
    },
    items,
    movements: recentMovements.map((m) => ({
      id: m.id,
      productId: m.productId,
      sku: m.product.sku,
      brand: m.product.brand.name,
      productName: m.product.name,
      type: m.type,
      quantityDelta: m.quantityDelta,
      balanceAfter: m.balanceAfter,
      unitCost: new Prisma.Decimal(m.unitCost || 0).toFixed(2),
      referenceType: m.referenceType,
      referenceId: m.referenceId,
      note: m.note,
      actor: m.createdBy?.name || "System",
      occurredAt: m.occurredAt,
    })),
  };
}

function parseInventoryRange(req) {
  const dateStr = req.query.date ? String(req.query.date) : null;
  const fromStr = req.query.from ? String(req.query.from) : (dateStr || pakistanDateString());
  const toStr = req.query.to ? String(req.query.to) : (dateStr || pakistanDateString());
  return { from: parseDate(fromStr, "start date"), to: parseDate(toStr, "end date", true) };
}

app.get("/api/inventory", requireAuth, asyncRoute(async (req, res) => {
  res.json(await buildInventoryOverview(parseInventoryRange(req)));
}));

app.post("/api/inventory/sync-excel-stock", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const openAt = new Date(`${EXCEL_STOCK_SHEET_META.date}T08:00:00.000+05:00`);
  const saleAt = new Date(`${EXCEL_STOCK_SHEET_META.date}T18:00:00.000+05:00`);
  const result = await prisma.$transaction(async (tx) => {
    await tx.stockMovement.deleteMany({ where: { referenceType: "excel_seed_20261227" } });
    const brandMap = new Map();
    let createdProducts = 0;
    let updatedProducts = 0;
    for (const row of EXCEL_STOCK_SHEET) {
      if (!brandMap.has(row.brand)) {
        const b = await tx.brand.upsert({ where: { name: row.brand }, create: { name: row.brand }, update: {} });
        brandMap.set(row.brand, b);
      }
      const brand = brandMap.get(row.brand);
      const existing = await tx.product.findUnique({
        where: { sku: row.sku },
        include: { rates: { orderBy: { effectiveAt: "desc" }, take: 1 } },
      });
      let product;
      let unitCost = new Prisma.Decimal(row.fallbackRate || "0");
      if (existing) {
        product = await tx.product.update({
          where: { id: existing.id },
          data: {
            piecesPerCarton: row.piecesPerCarton,
            netWeight: new Prisma.Decimal(row.netWeight),
            stockQty: row.closingQty,
            active: true,
          },
        });
        if (existing.rates?.[0]?.pieceRate) unitCost = new Prisma.Decimal(existing.rates[0].pieceRate);
        updatedProducts += 1;
      } else {
        product = await tx.product.create({
          data: {
            brandId: brand.id,
            sku: row.sku,
            name: row.description,
            unit: "piece",
            piecesPerCarton: row.piecesPerCarton,
            netWeight: new Prisma.Decimal(row.netWeight),
            stockQty: row.closingQty,
            active: true,
          },
        });
        const cartonRate = new Prisma.Decimal(row.fallbackRate || "0").mul(row.piecesPerCarton).toDecimalPlaces(2);
        await tx.productRate.create({
          data: {
            productId: product.id,
            effectiveAt: openAt,
            pieceRate: unitCost,
            cartonRate,
          },
        });
        createdProducts += 1;
      }
      if (row.openingQty > 0) {
        await tx.stockMovement.create({
          data: {
            productId: product.id,
            type: "opening",
            quantityDelta: row.openingQty,
            balanceAfter: row.openingQty,
            unitCost,
            referenceType: "excel_seed_20261227",
            note: `Opening stock (${EXCEL_STOCK_SHEET_META.date} Excel)`,
            createdById: req.session.user.id,
            occurredAt: openAt,
          },
        });
      }
      if (row.saleQty > 0) {
        await tx.stockMovement.create({
          data: {
            productId: product.id,
            type: "sale",
            quantityDelta: -row.saleQty,
            balanceAfter: row.closingQty,
            unitCost,
            referenceType: "excel_seed_20261227",
            note: `Daily sale (${EXCEL_STOCK_SHEET_META.date} Excel)`,
            createdById: req.session.user.id,
            occurredAt: saleAt,
          },
        });
      }
    }
    const summary = {
      date: EXCEL_STOCK_SHEET_META.date,
      syncedCount: EXCEL_STOCK_SHEET.length,
      createdProducts,
      updatedProducts,
      totalOpening: EXCEL_STOCK_SHEET_META.totalOpening,
      totalSale: EXCEL_STOCK_SHEET_META.totalSale,
      totalClosing: EXCEL_STOCK_SHEET_META.totalClosing,
      totalCartons: EXCEL_STOCK_SHEET_META.totalCartons,
      totalTons: EXCEL_STOCK_SHEET_META.totalTons,
    };
    await audit(tx, req.session.user.id, "inventory.excel_synced", "inventory", null, summary);
    return summary;
  }, { timeout: 30_000 });
  res.json(result);
}));

app.post("/api/inventory/transfer-out", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({
    destination: z.string().trim().min(1).max(120).optional().default("Pensara"),
    occurredAt: z.string().optional(),
    note: z.string().trim().max(300).optional(),
    items: z.array(z.object({
      productId: z.string().min(1),
      cartons: z.number().int().min(0).max(100_000).optional().default(0),
      pieces: z.number().int().min(0).max(1_000_000).optional().default(0),
    })).min(1).max(200),
  }).parse(req.body || {});
  const occurredAt = input.occurredAt ? parseDate(input.occurredAt, "transfer date") : new Date();
  const refNote = [`Transfer to ${input.destination}`, input.note || ""].filter(Boolean).join(" · ");
  const result = await prisma.$transaction(async (tx) => {
    let linesRecorded = 0;
    let totalTransferred = 0;
    for (const line of input.items) {
      const product = await tx.product.findUnique({
        where: { id: line.productId },
        include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } },
      });
      if (!product) throw httpError(400, "Selected product was not found");
      const qtyOut = line.cartons * Number(product.piecesPerCarton || 1) + line.pieces;
      if (qtyOut <= 0) continue;
      await recordStockMovement(tx, {
        productId: product.id,
        type: "transfer_out",
        quantityDelta: -qtyOut,
        unitCost: product.rates?.[0]?.pieceRate || 0,
        referenceType: "transfer_out",
        referenceId: input.destination,
        note: refNote,
        createdById: req.session.user.id,
        occurredAt,
      });
      linesRecorded += 1;
      totalTransferred += qtyOut;
    }
    if (!linesRecorded) throw httpError(400, "Enter at least one product with quantity > 0");
    await audit(tx, req.session.user.id, "inventory.transfer_out", "inventory", null, { destination: input.destination, linesRecorded, totalTransferred });
    return { linesRecorded, totalTransferred, destination: input.destination };
  }, { timeout: 30_000 });
  res.status(201).json(result);
}));

app.get("/api/inventory/export.csv", requireAuth, asyncRoute(async (req, res) => {
  const overview = await buildInventoryOverview(parseInventoryRange(req));
  const headers = ["SKU", "Description", "Brand", "Opening In Pieces", "Received Stock Company", "Transfer Out", "Sale In Pieces", "Closing In Pieces", "Closing In Carton", "Tons", "Net PC", "Stock Value"];
  const rows = overview.items.map((r) => [r.sku, r.name, r.brand, r.openingQty, r.receivedCompany, r.transferOut, r.saleQty, r.closingQty, r.closingCartons, r.tons, r.netRate, r.stockValue]);
  const s = overview.summary;
  const totals = ["Total", `${s.skuCount} SKUs`, "", s.totalOpening, s.totalReceived, s.totalTransfer, s.totalSale, s.totalClosing, s.totalCartons, s.totalTons, "", s.totalValue];
  const lines = [headers, ...rows, totals];
  res.type("text/csv").setHeader("Content-Disposition", `attachment; filename=scanbill-stock-sheet-${overview.date}.csv`).send(lines.map((row) => row.map(csvCell).join(",")).join("\r\n"));
}));

app.get("/api/inventory/export.pdf", requireAuth, asyncRoute(async (req, res) => {
  const overview = await buildInventoryOverview(parseInventoryRange(req));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=scanbill-stock-sheet-${overview.date}.pdf`);
  const doc = new PDFDocument({ size: "A4", margin: 36, layout: "landscape" });
  doc.pipe(res);
  const left = 36;
  const pageWidth = doc.page.width - 72;
  const dateLabel = overview.from === overview.to ? overview.date : `${overview.from} to ${overview.to}`;
  drawScanBillHeader(doc, { badge: "STOCK SHEET", subtitle: `Warehouse Stock Report · ${dateLabel}`, pageWidth });
  const headers = ["SKU", "SKU Description", "Opening", "Received", "Transfer", "Sale", "Closing PC", "Closing CS", "Tons", "Value"];
  const colW = [66, 206, 60, 60, 58, 56, 66, 62, 52, 84];
  const drawRow = (cells, y, { header = false, total = false } = {}) => {
    if (header) doc.save().rect(left, y, pageWidth, 20).fill("#eef6f2").restore();
    if (total) doc.save().rect(left, y, pageWidth, 20).fill("#f4faf7").restore();
    doc.font(header || total ? "Helvetica-Bold" : "Helvetica").fontSize(header ? 7.6 : 7.5).fillColor(header ? "#35524c" : "#132a27");
    let x = left;
    cells.forEach((cell, i) => {
      const isRight = i >= 2;
      doc.text(String(cell ?? "").slice(0, i === 1 ? 38 : 16), x + 3, y + 6, { width: colW[i] - 6, align: isRight ? "right" : "left", lineBreak: false });
      x += colW[i];
    });
    if (!header && !total) {
      doc.save().moveTo(left, y + 17).lineTo(left + pageWidth, y + 17).strokeColor("#e8efec").lineWidth(0.5).stroke().restore();
    }
  };
  let y = doc.y;
  drawRow(headers, y, { header: true });
  y += 22;
  for (const r of overview.items) {
    if (y > 535) {
      doc.addPage();
      drawScanBillHeader(doc, { badge: "STOCK SHEET", subtitle: `Warehouse Stock Report · ${dateLabel} (continued)`, pageWidth });
      y = doc.y;
      drawRow(headers, y, { header: true });
      y += 22;
    }
    drawRow([r.sku, r.name, r.openingQty, r.receivedCompany || 0, r.transferOut || 0, r.saleQty || 0, r.closingQty, r.closingCartons, r.tons, r.stockValue], y);
    y += 18;
  }
  if (y > 535) {
    doc.addPage();
    drawScanBillHeader(doc, { badge: "STOCK SHEET", subtitle: `Warehouse Stock Report · ${dateLabel} (totals)`, pageWidth });
    y = doc.y;
  }
  const s = overview.summary;
  drawRow(["Total", `${s.skuCount} SKUs`, s.totalOpening, s.totalReceived, s.totalTransfer, s.totalSale, s.totalClosing, s.totalCartons, s.totalTons, s.totalValue], y + 2, { total: true });
  doc.end();
}));

app.get("/api/inventory/:productId/movements", requireAuth, asyncRoute(async (req, res) => {
  const product = await prisma.product.findUnique({ where: { id: req.params.productId }, include: { brand: true } });
  if (!product) throw httpError(404, "Product not found");
  const movements = await prisma.stockMovement.findMany({
    where: { productId: product.id },
    include: { createdBy: { select: { name: true } } },
    orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  res.json({
    product: { id: product.id, sku: product.sku, brand: product.brand.name, name: product.name, stockQty: product.stockQty, reorderLevel: product.reorderLevel, piecesPerCarton: product.piecesPerCarton },
    movements: movements.map((m) => ({
      id: m.id,
      type: m.type,
      quantityDelta: m.quantityDelta,
      balanceAfter: m.balanceAfter,
      unitCost: new Prisma.Decimal(m.unitCost || 0).toFixed(2),
      referenceType: m.referenceType,
      note: m.note,
      actor: m.createdBy?.name || "System",
      occurredAt: m.occurredAt,
    })),
  });
}));

app.post("/api/inventory/stock-in", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({
    supplierRef: z.string().trim().max(120).optional(),
    occurredAt: z.string().optional(),
    note: z.string().trim().max(300).optional(),
    items: z.array(z.object({
      productId: z.string().min(1),
      cartons: z.number().int().min(0).max(100_000).optional().default(0),
      pieces: z.number().int().min(0).max(1_000_000).optional().default(0),
      unitCost: z.string().optional(),
    })).min(1).max(200),
  }).parse(req.body || {});
  const occurredAt = input.occurredAt ? parseDate(input.occurredAt, "stock-in date") : new Date();
  const refNote = [input.supplierRef ? `Ref: ${input.supplierRef}` : "", input.note || ""].filter(Boolean).join(" · ") || "Stock received";
  const result = await prisma.$transaction(async (tx) => {
    let linesRecorded = 0;
    let totalAdded = 0;
    for (const line of input.items) {
      const product = await tx.product.findUnique({
        where: { id: line.productId },
        include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } },
      });
      if (!product) throw httpError(400, "Selected product was not found");
      const qtyAdded = line.cartons * Number(product.piecesPerCarton || 1) + line.pieces;
      if (qtyAdded <= 0) continue;
      const unitCost = line.unitCost !== undefined && String(line.unitCost).trim() !== ""
        ? amount(line.unitCost, "unit cost")
        : new Prisma.Decimal(product.rates?.[0]?.pieceRate || 0);
      await recordStockMovement(tx, {
        productId: product.id,
        type: "stock_in",
        quantityDelta: qtyAdded,
        unitCost,
        referenceType: "stock_in",
        referenceId: input.supplierRef || null,
        note: refNote,
        createdById: req.session.user.id,
        occurredAt,
      });
      linesRecorded += 1;
      totalAdded += qtyAdded;
    }
    if (!linesRecorded) throw httpError(400, "Enter at least one product with a positive quantity");
    await audit(tx, req.session.user.id, "inventory.stock_in", "inventory", null, { linesRecorded, totalAdded, supplierRef: input.supplierRef || null });
    return { linesRecorded, totalAdded };
  }, { timeout: 30_000 });
  res.status(201).json(result);
}));

app.post("/api/inventory/opening-bulk", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const input = z.object({
    note: z.string().trim().max(300).optional(),
    items: z.array(z.object({
      productId: z.string().min(1),
      targetQty: z.number().int().min(-1_000_000).max(10_000_000).optional(),
      reorderLevel: z.number().int().min(0).max(1_000_000).optional(),
    })).min(1).max(500),
  }).parse(req.body || {});
  const result = await prisma.$transaction(async (tx) => {
    let stockUpdated = 0;
    let reorderUpdated = 0;
    for (const row of input.items) {
      const product = await tx.product.findUnique({
        where: { id: row.productId },
        include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } },
      });
      if (!product) continue;
      if (row.reorderLevel !== undefined && row.reorderLevel !== product.reorderLevel) {
        await tx.product.update({ where: { id: product.id }, data: { reorderLevel: row.reorderLevel } });
        reorderUpdated += 1;
      }
      if (row.targetQty !== undefined && row.targetQty !== product.stockQty) {
        const delta = row.targetQty - product.stockQty;
        await recordStockMovement(tx, {
          productId: product.id,
          type: "opening",
          quantityDelta: delta,
          unitCost: product.rates?.[0]?.pieceRate || 0,
          referenceType: "opening_bulk",
          note: input.note || "Bulk opening stock update",
          createdById: req.session.user.id,
        });
        stockUpdated += 1;
      }
    }
    await audit(tx, req.session.user.id, "inventory.opening_bulk", "inventory", null, { stockUpdated, reorderUpdated });
    return { stockUpdated, reorderUpdated };
  }, { timeout: 30_000 });
  res.json(result);
}));

app.post("/api/inventory/adjust", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({
    productId: z.string().min(1),
    mode: z.enum(["set", "add", "remove", "transfer", "damage"]).default("set"),
    quantity: z.number().int().min(0).max(10_000_000).optional(),
    reorderLevel: z.number().int().min(0).max(1_000_000).optional(),
    occurredAt: z.string().optional(),
    note: z.string().trim().max(300).optional(),
  }).parse(req.body || {});
  const occurredAt = input.occurredAt ? parseDate(input.occurredAt, "adjustment date") : new Date();
  const result = await prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({
      where: { id: input.productId },
      include: { rates: { where: { effectiveAt: { lte: new Date() } }, orderBy: { effectiveAt: "desc" }, take: 1 } },
    });
    if (!product) throw httpError(404, "Product not found");
    if (input.reorderLevel !== undefined && input.reorderLevel !== product.reorderLevel) {
      await tx.product.update({ where: { id: product.id }, data: { reorderLevel: input.reorderLevel } });
    }
    let delta = 0;
    let moveType = "adjustment";
    if (input.quantity !== undefined) {
      if (input.mode === "set") delta = input.quantity - product.stockQty;
      else if (input.mode === "add") { delta = input.quantity; moveType = "stock_in"; }
      else if (input.mode === "remove") delta = -input.quantity;
      else if (input.mode === "transfer") { delta = -input.quantity; moveType = "transfer_out"; }
      else if (input.mode === "damage") { delta = -input.quantity; moveType = "damage"; }
    }
    if (delta !== 0) {
      await recordStockMovement(tx, {
        productId: product.id,
        type: moveType,
        quantityDelta: delta,
        unitCost: product.rates?.[0]?.pieceRate || 0,
        referenceType: moveType === "transfer_out" ? "transfer_out" : "manual_adjust",
        note: input.note || (moveType === "damage" ? "Damaged / expired write-off" : moveType === "transfer_out" ? "Transfer out" : "Manual stock edit"),
        createdById: req.session.user.id,
        occurredAt,
      });
    }
    const updated = await tx.product.findUnique({ where: { id: product.id }, select: { id: true, name: true, sku: true, stockQty: true, reorderLevel: true } });
    await audit(tx, req.session.user.id, "inventory.adjusted", "product", product.id, { mode: input.mode, delta, newStockQty: updated.stockQty, reorderLevel: updated.reorderLevel });
    return { product: updated, delta };
  });
  res.json(result);
}));

app.get("/api/expenses", requireAuth, asyncRoute(async (req, res) => {
  const fromRaw = req.query.from || req.query.date;
  const toRaw = req.query.to || req.query.date;
  const rangeReq = { query: { ...req.query, ...(fromRaw ? { from: fromRaw } : {}), ...(toRaw ? { to: toRaw } : {}) } };
  const { from, to } = await dashboardRange(rangeReq);
  const category = req.query.category ? String(req.query.category) : null;
  const dsrId = req.query.dsrId ? String(req.query.dsrId) : null;
  const expenses = await prisma.expense.findMany({
    where: {
      expenseDate: { gte: from, lte: to },
      ...(category ? { category } : {}),
      ...(dsrId ? { dsrId } : {}),
    },
    include: {
      dsr: { select: { id: true, name: true } },
      createdBy: { select: { name: true } },
    },
    orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
  });
  let totalAmount = new Prisma.Decimal(0);
  const byCategory = new Map();
  for (const exp of expenses) {
    totalAmount = totalAmount.plus(exp.amount);
    const prev = byCategory.get(exp.category) || new Prisma.Decimal(0);
    byCategory.set(exp.category, prev.plus(exp.amount));
  }
  const topCategory = [...byCategory.entries()].sort((a, b) => Number(b[1].minus(a[1])))[0] || null;
  res.json({
    from: pakistanDateString(from),
    to: pakistanDateString(to),
    categories: EXPENSE_CATEGORIES,
    summary: {
      count: expenses.length,
      totalAmount: totalAmount.toFixed(2),
      topCategory: topCategory ? { key: topCategory[0], amount: topCategory[1].toFixed(2) } : null,
      byCategory: [...byCategory.entries()].map(([key, val]) => ({ key, amount: val.toFixed(2) })),
    },
    expenses: expenses.map((e) => ({
      id: e.id,
      expenseDate: pakistanDateString(e.expenseDate),
      category: e.category,
      description: e.description,
      amount: e.amount.toFixed(2),
      paymentMethod: e.paymentMethod,
      dsrId: e.dsrId,
      dsrName: e.dsr?.name || null,
      createdBy: e.createdBy?.name || "—",
      createdAt: e.createdAt,
    })),
  });
}));

app.post("/api/expenses", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({
    expenseDate: z.string().optional(),
    category: z.enum(EXPENSE_CATEGORY_KEYS),
    description: z.string().trim().min(1).max(240),
    amount: z.string(),
    paymentMethod: z.enum(["cash", "bank_transfer", "mobile_wallet", "cheque", "other"]).optional().default("cash"),
    dsrId: z.string().nullable().optional(),
  }).parse(req.body || {});
  const amtDec = amount(input.amount, "expense amount");
  if (!amtDec.greaterThan(0)) throw httpError(400, "Expense amount must be greater than zero");
  const expenseDate = input.expenseDate ? parseDate(input.expenseDate, "expense date") : new Date();
  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.expense.create({
      data: {
        expenseDate,
        category: input.category,
        description: input.description,
        amount: amtDec,
        paymentMethod: input.paymentMethod,
        dsrId: input.dsrId || null,
        createdById: req.session.user.id,
      },
    });
    await audit(tx, req.session.user.id, "expense.created", "expense", row.id, { category: row.category, amount: row.amount.toFixed(2) });
    return row;
  });
  res.status(201).json({ expense: created });
}));

app.patch("/api/expenses/:id", requireAuth, requireRole("owner", "admin", "cashier"), asyncRoute(async (req, res) => {
  const input = z.object({
    expenseDate: z.string().optional(),
    category: z.enum(EXPENSE_CATEGORY_KEYS).optional(),
    description: z.string().trim().min(1).max(240).optional(),
    amount: z.string().optional(),
    paymentMethod: z.enum(["cash", "bank_transfer", "mobile_wallet", "cheque", "other"]).optional(),
    dsrId: z.string().nullable().optional(),
  }).parse(req.body || {});
  const existing = await prisma.expense.findUnique({ where: { id: req.params.id } });
  if (!existing) throw httpError(404, "Expense not found");
  const amtDec = input.amount !== undefined ? amount(input.amount, "expense amount") : undefined;
  if (amtDec && !amtDec.greaterThan(0)) throw httpError(400, "Expense amount must be greater than zero");
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.expense.update({
      where: { id: existing.id },
      data: {
        ...(input.expenseDate ? { expenseDate: parseDate(input.expenseDate, "expense date") } : {}),
        ...(input.category ? { category: input.category } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(amtDec !== undefined ? { amount: amtDec } : {}),
        ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
        ...(input.dsrId !== undefined ? { dsrId: input.dsrId || null } : {}),
      },
    });
    await audit(tx, req.session.user.id, "expense.updated", "expense", row.id, { fields: Object.keys(input) });
    return row;
  });
  res.json({ expense: updated });
}));

app.delete("/api/expenses/:id", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const existing = await prisma.expense.findUnique({ where: { id: req.params.id } });
  if (!existing) throw httpError(404, "Expense not found");
  await prisma.$transaction(async (tx) => {
    await tx.expense.delete({ where: { id: existing.id } });
    await audit(tx, req.session.user.id, "expense.deleted", "expense", existing.id, { category: existing.category, amount: existing.amount.toFixed(2) });
  });
  res.json({ message: "Expense deleted." });
}));

app.get("/api/audit", requireAuth, requireRole("owner", "admin"), asyncRoute(async (req, res) => {
  const logs = await prisma.auditLog.findMany({ include: { actor: { select: { name: true, email: true } } }, orderBy: { createdAt: "desc" }, take: 300 });
  res.json({ logs });
}));

app.use(express.static(join(__dirname, "../public"), { index: "index.html", dotfiles: "deny", maxAge: isProduction ? "1h" : 0 }));
app.use((req, res) => { if (req.path.startsWith("/api/")) return res.status(404).json({ error: "Endpoint not found" }); res.sendFile(join(__dirname, "../public/index.html")); });
app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "File exceeds the upload limit" : "Upload could not be processed" });
  if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; ") });
  if (error.code === "P2002") return res.status(409).json({ error: "A record with this value already exists" });
  if (error.code === "P2025") return res.status(404).json({ error: "Record not found" });
  const status = Number(error.status) || 500;
  if (status >= 500) console.error("Request failed", { name: error.name, code: error.code, path: _req.path });
  res.status(status).json({ error: status >= 500 ? "The request could not be completed" : error.message });
});

const server = app.listen(Number(process.env.PORT || 3000), "0.0.0.0", () => console.log(`ScanBill Studio listening on ${process.env.PORT || 3000}`));
async function shutdown(signal) {
  console.log(`${signal} received; shutting down`);
  server.close(async () => { await prisma.$disconnect(); await pgPool.end(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));


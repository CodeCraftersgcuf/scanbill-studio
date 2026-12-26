import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const run = promisify(execFile);

export async function sha256File(path) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

async function ocrImage(path) {
  const { stdout } = await run("tesseract", [path, "stdout", "-l", "eng", "--psm", "6"], { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
  return stdout.trim();
}

export async function extractText(path, mimeType) {
  if (mimeType === "image/jpeg" || mimeType === "image/png") return ocrImage(path);
  if (mimeType !== "application/pdf") throw new Error("Only PDF, JPG and PNG documents are supported");
  const { stdout } = await run("pdftotext", ["-layout", path, "-"], { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
  if (stdout.trim().length > 24) return stdout.trim();
  const dir = await mkdtemp(join(tmpdir(), "scanbill-ocr-"));
  try {
    const prefix = join(dir, "page");
    await run("pdftoppm", ["-jpeg", "-r", "180", "-f", "1", "-l", "20", path, prefix], { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
    const pages = (await readdir(dir)).filter((name) => name.endsWith(".jpg")).sort();
    const text = [];
    for (const page of pages) text.push(await ocrImage(join(dir, page)));
    return text.join("\n\n").trim();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function parseBillText(text) {
  const raw = String(text ?? "");
  if (/\bpick\s*list\s*no\b|\bproduct\s+summary\b[\s\S]*\bnet\s+payable\s+amount\b/i.test(raw)) {
    return parsePickListText(raw);
  }
  const lines = String(text ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const items = [];
  for (const line of lines) {
    const match = line.match(/^(.{2,80}?)\s+(\d{1,6})\s+(\d{1,8}(?:\.\d{1,4})?)\s+(\d{1,10}(?:\.\d{1,2})?)$/);
    if (match) items.push({ productName: match[1].trim(), quantity: Number(match[2]), rate: match[3], grossAmount: match[4] });
  }
  const totalMatch = String(text ?? "").match(/(?:grand\s*total|net\s*amount|invoice\s*total|total)\s*[:\-]?\s*(?:rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)/i);
  return { items, statedTotal: totalMatch ? totalMatch[1].replaceAll(",", "") : null, extractedLineCount: items.length };
}

// A pick list contains delivery-wide product totals and individual customer
// invoice totals. Never infer per-customer product lines or sale rates.
export function parsePickListText(text) {
  const raw = String(text ?? "");
  const flat = raw.replace(/\s+/g, " ").trim();
  const capture = (pattern) => (flat.match(pattern)?.[1] || "").trim();
  const lineCapture = (pattern) => (raw.match(pattern)?.[1] || "").trim();
  const picklistNo = capture(/\bpick\s*list\s*no\s*:?\s*([A-Z0-9-]+)/i);
  const printedOn = capture(/\bprinted\s+on\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)/i);
  const warehouse = lineCapture(/\bwarehouse\s*:\s*([^\r\n]+?)(?:\s{2,}|$)/i)
    || capture(/\bwarehouse\s*:\s*(.+?)(?=\s+(?:van|delivery|route|status|new\s+sabzi|product\s+summary)\b)/i);
  const van = capture(/\bvan\s*:\s*([A-Z0-9_-]+)/i);
  const deliveryPerson = capture(/\bdelivery\s+person\s*:\s*([A-Z0-9-]+)/i);
  const deliveryDate = capture(/\bdelivery\s+date\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i)
    || capture(/\bdelivery\s+date\b.{0,100}?\s(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i);
  const route = capture(/\broute\s*:\s*(.+?)\s+status\b/i);
  const pickStatus = capture(/\bstatus\s*:\s*([A-Za-z]+)/i);
  const companyMatch = raw.match(/\bpick\s*list\s*no\s*:?\s*[A-Z0-9-]+\s+([^\r\n]+)/i);
  const companyName = companyMatch ? companyMatch[1].replace(/\bpage\s+\d+\s+of\s+\d+\b/i, "").trim() : "";
  const summaryStart = flat.search(/\bproduct\s+summary\b/i);
  const customerStart = flat.search(/\bnet\s+payable\s+amount\b/i);
  const productText = summaryStart >= 0 ? flat.slice(summaryStart, customerStart >= 0 ? customerStart : undefined) : "";
  const customerText = customerStart >= 0 ? flat.slice(customerStart) : flat;
  const items = [];
  const invoices = [];
  const clean = (s) => s.replaceAll(",", "");
  const moneyPattern = "([\\d,]+\\.\\d{2,3})";
  const productPattern = new RegExp("\\b(\\d{1,4})\\s+(\\d{5,12})\\s+(.+?)\\s+(\\d*)\\s*CS\\s*(\\d*)\\s*PC\\s+" + moneyPattern + "\\s+([\\d,]+\\.\\d{1,3})(?=\\s|$)", "gi");
  for (const m of productText.matchAll(productPattern)) {
    items.push({ row: Number(m[1]), productCode: m[2], productName: m[3].trim(), cartons: Number(m[4] || 0), pieces: Number(m[5] || 0), grossAmount: clean(m[6]), weight: clean(m[7]) });
  }
  const invoicePattern = new RegExp("\\b(\\d{1,4})\\s+([A-Z]{1,8}\\d{5,})\\s+([A-Z]{1,8}\\d{5,})\\s+(.+?)\\s+" + moneyPattern + "(?=\\s|$)", "gi");
  for (const m of customerText.matchAll(invoicePattern)) {
    let customerName = m[4].trim(), salesRoute = "";
    if (route && customerName.toLowerCase().endsWith(" " + route.toLowerCase())) {
      customerName = customerName.slice(0, -(route.length + 1)).trim();
      salesRoute = route;
    }
    invoices.push({ row: Number(m[1]), invoiceNo: m[2], customerCode: m[3], customerName, salesRoute, netAmount: clean(m[5]) });
  }
  const totals = productText.match(/\btotal\s+(\d*)\s*CS\s*(\d*)\s*PC\s+([\d,]+\.\d{2,3})\s+([\d,]+\.\d{1,3})/i)
    || productText.match(/(?:^|\s)(\d*)\s*CS\s*(\d*)\s*PC\s+([\d,]+\.\d{2,3})\s+([\d,]+\.\d{1,3})\s+total\b/i);
  const netTotal = customerText.match(/\btotal\s+([\d,]+\.\d{2,3})(?=\s|$)/i);
  const warnings = [];
  if (!items.length) warnings.push("No product rows recognized. Check the source and enter rows manually.");
  if (!invoices.length) warnings.push("No customer invoices recognized. Check the source and enter rows manually.");
  if (items.some((x, i) => x.row !== i + 1)) warnings.push("Product row numbering is incomplete or duplicated.");
  if (invoices.some((x, i) => x.row !== i + 1)) warnings.push("Customer invoice numbering is incomplete or duplicated.");
  return {
    kind: "picklist", picklistNo, printedOn, warehouse, van, deliveryPerson, deliveryDate, route, pickStatus, companyName,
    items, invoices, extractedLineCount: items.length + invoices.length,
    statedCartons: totals ? Number(totals[1] || 0) : null,
    statedPieces: totals ? Number(totals[2] || 0) : null,
    statedGross: totals ? clean(totals[3]) : null,
    statedWeight: totals ? clean(totals[4]) : null,
    statedTotal: netTotal ? clean(netTotal[1]) : null,
    warnings
  };
}


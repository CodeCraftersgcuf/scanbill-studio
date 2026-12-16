import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pdfParse from "pdf-parse/lib/pdf-parse.js";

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
  const pdfBytes = await readFile(path);
  const parsed = await pdfParse(pdfBytes);
  if (parsed.text.trim().length > 24) return parsed.text.trim();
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
  const lines = String(text ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const items = [];
  for (const line of lines) {
    const match = line.match(/^(.{2,80}?)\s+(\d{1,6})\s+(\d{1,8}(?:\.\d{1,4})?)\s+(\d{1,10}(?:\.\d{1,2})?)$/);
    if (match) items.push({ productName: match[1].trim(), quantity: Number(match[2]), rate: match[3], grossAmount: match[4] });
  }
  const totalMatch = String(text ?? "").match(/(?:grand\s*total|net\s*amount|invoice\s*total|total)\s*[:\-]?\s*(?:rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)/i);
  return { items, statedTotal: totalMatch ? totalMatch[1].replaceAll(",", "") : null, extractedLineCount: items.length };
}

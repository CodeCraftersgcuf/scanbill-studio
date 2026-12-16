export function decimalString(value, label = "amount") {
  const text = String(value ?? "").trim();
  if (!/^-?\d{1,12}(?:\.\d{1,4})?$/.test(text)) throw new Error(`Invalid ${label}`);
  return text;
}

export function cents(value) {
  const text = String(value ?? "0");
  const negative = text.startsWith("-");
  const unsigned = negative ? text.slice(1) : text;
  const [whole, fraction = ""] = unsigned.split(".");
  const amount = BigInt(whole || "0") * 100n + BigInt((fraction + "00").slice(0, 2));
  return negative ? -amount : amount;
}

export function formatCents(value) {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function calculateInvoice(lines, taxPercent = "0", discountAmount = "0") {
  if (!Array.isArray(lines) || lines.length === 0) throw new Error("At least one invoice line is required");
  const lineTotals = lines.map((line, index) => {
    const qty = Number(line.quantity);
    if (!Number.isSafeInteger(qty) || qty <= 0 || qty > 1_000_000) throw new Error(`Invalid quantity on line ${index + 1}`);
    const rateText = decimalString(line.unitRate, "rate");
    const [rateWhole, rateFraction = ""] = rateText.split(".");
    const rateTenThousandths = BigInt(rateWhole) * 10000n + BigInt((rateFraction + "0000").slice(0, 4));
    const lineDiscount = cents(decimalString(line.discountAmount ?? "0", "line discount"));
    if (rateTenThousandths < 0n || lineDiscount < 0n) throw new Error("Rates and discounts cannot be negative");
    const gross = (BigInt(qty) * rateTenThousandths + 50n) / 100n;
    if (lineDiscount > gross) throw new Error(`Discount exceeds gross amount on line ${index + 1}`);
    return { gross, discount: lineDiscount };
  });
  const gross = lineTotals.reduce((sum, line) => sum + line.gross, 0n);
  const lineDiscounts = lineTotals.reduce((sum, line) => sum + line.discount, 0n);
  const billDiscount = cents(decimalString(discountAmount, "bill discount"));
  const taxText = decimalString(taxPercent, "tax percentage");
  if (billDiscount < 0n || billDiscount + lineDiscounts > gross) throw new Error("Discounts exceed gross amount");
  const [taxWhole, taxFraction = ""] = taxText.split(".");
  const taxThousandthsOfPercent = BigInt(taxWhole) * 1000n + BigInt((taxFraction + "000").slice(0, 3));
  if (taxThousandthsOfPercent < 0n || taxThousandthsOfPercent > 100000n) throw new Error("Tax percentage must be between 0 and 100");
  const tax = (gross * taxThousandthsOfPercent + 50000n) / 100000n;
  return {
    grossAmount: formatCents(gross),
    taxAmount: formatCents(tax),
    discountAmount: formatCents(lineDiscounts + billDiscount),
    netAmount: formatCents(gross + tax - lineDiscounts - billDiscount),
    lineTotals: lineTotals.map((line) => ({
      grossAmount: formatCents(line.gross),
      discountAmount: formatCents(line.discount),
    })),
  };
}

export const CASH_DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10];

export function calculateCashTotal(denominations) {
  const normalized = CASH_DENOMINATIONS.map((denomination) => {
    const noteCount = Number(denominations?.[denomination] ?? 0);
    if (!Number.isSafeInteger(noteCount) || noteCount < 0 || noteCount > 1_000_000) {
      throw new Error(`Invalid note count for Rs ${denomination}`);
    }
    return { denomination, noteCount };
  });
  const total = normalized.reduce((sum, row) => sum + BigInt(row.denomination) * BigInt(row.noteCount), 0n);
  return { total: formatCents(total * 100n), lines: normalized };
}

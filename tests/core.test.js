import test from "node:test";
import assert from "node:assert/strict";
import { calculateCashTotal, calculateInvoice, decimalString } from "../src/core/money.js";
import { parseBillText } from "../src/core/ocr.js";

test("invoice totals use integer-cent rounding and place tax on gross", () => {
  const result = calculateInvoice([
    { quantity: 3, unitRate: "12.3456", discountAmount: "1.00" },
    { quantity: 2, unitRate: "4.50", discountAmount: "0" },
  ], "17.500", "0.50");
  assert.deepEqual(result, {
    grossAmount: "46.04", taxAmount: "8.06", discountAmount: "1.50", netAmount: "52.60",
    lineTotals: [{ grossAmount: "37.04", discountAmount: "1.00" }, { grossAmount: "9.00", discountAmount: "0.00" }],
  });
});

test("invoice rejects invalid quantities, discounts and tax rates", () => {
  assert.throws(() => calculateInvoice([{ quantity: 0, unitRate: "1", discountAmount: "0" }]));
  assert.throws(() => calculateInvoice([{ quantity: 1, unitRate: "1", discountAmount: "2" }]));
  assert.throws(() => calculateInvoice([{ quantity: 1, unitRate: "1", discountAmount: "0" }], "100.001"));
  assert.throws(() => decimalString("1.00001"));
});

test("cash collection totals only supported denominations", () => {
  assert.equal(calculateCashTotal({ 5000: 1, 500: 2, 50: 1 }).total, "6050.00");
  assert.throws(() => calculateCashTotal({ 10: -1 }));
  assert.equal(calculateCashTotal({ 7: 10 }).total, "0.00");
});

test("OCR parser extracts item lines and stated totals for human review", () => {
  const parsed = parseBillText("Acme Cotton 12 25.50 306.00\nGrand Total: Rs 306.00");
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].productName, "Acme Cotton");
  assert.equal(parsed.items[0].quantity, 12);
  assert.equal(parsed.statedTotal, "306.00");
});

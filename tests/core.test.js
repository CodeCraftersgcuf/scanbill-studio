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

test("pick list separates product summary and multi-page customer invoices", () => {
  const fixture = [
    "Picklist No : PL0000000001",
    "Delivery Date : 26/12/2026",
    "Route : TRAINING",
    "Status : Confirmed",
    "Product Summary No Product Code Product Description Quantity Gross Amount Weight",
    "1 123456 Sample Tea 0CS 4PC 100.00 0.40",
    "2 234567 Sample Drink 1CS 2PC 200.50 1.00",
    "Total 1CS 6PC 300.50 1.40",
    "No Invoice Customer Code Customer Name Sales Route Net Payable Amount",
    "1 INV00000001 C000000001 Sample Shop TRAINING 125.000",
    "Picklist No : PL0000000001 Page 2 of 2",
    "2 INV00000002 C000000002 Sample Shop TRAINING 200.000",
    "Total 325.000"
  ].join("\n");
  for (const input of [fixture,fixture.replaceAll(" ", "\n")]) {
    const result = parseBillText(input);
    assert.equal(result.kind,"picklist");
    assert.equal(result.items.length,2);
    assert.equal(result.invoices.length,2);
    assert.equal(result.items[1].cartons,1);
    assert.equal(result.statedPieces,6);
    assert.equal(result.statedGross,"300.50");
    assert.equal(result.statedTotal,"325.000");
    assert.equal(result.invoices[0].customerName,"Sample Shop");
    assert.notEqual(result.invoices[0].customerCode,result.invoices[1].customerCode);
    assert.deepEqual(result.warnings,[]);
  }
});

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

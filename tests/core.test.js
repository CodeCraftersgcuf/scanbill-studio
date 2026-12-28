import test from "node:test";
import assert from "node:assert/strict";
import { calculateCashTotal, calculateInvoice, decimalString } from "../src/core/money.js";
import { parseBillText } from "../src/core/ocr.js";
import { PDF_CATALOG_META, PDF_MASTER_CATALOG } from "../src/core/pdfCatalog.js";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_KEYS, piecesToCartonsPieces, stockStatus } from "../src/core/inventory.js";
import { EXCEL_STOCK_SHEET, EXCEL_STOCK_SHEET_META } from "../src/core/stockSheet.js";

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

test("pick list extracts warehouse, van, delivery person, status, and Nawab & Sons PDF layout", () => {
  const sample = [
    "Pick List Printed On : 26/12/2026 14:20:32",
    "Page : Page 1 of 2",
    "Picklist No : PL0000002736   Nawab & Sons Traders",
    "Warehouse : M-Main Warehouse   New Sabzi Mandi, Sadhar By Pass Jhang Road, Faisalabad",
    "Van : Van01",
    "Delivery Person : 10004935-SP3-DM1",
    "Delivery Date : 26/12/2026",
    "Route : JAMSHAID",
    "Status : Confirmed",
    "Product Summary",
    "No Product Code Product Description Quantity Gross Amount Weight",
    "1 803059 BB SUPREME RS100 Q2 120X49G 0CS 54PC 4,312.77 2.65",
    "2 802922 Supreme Pouch KWL 60X160G 0CS 45PC 12,557.69 7.20",
    "Total CS 99PC 16,870.46 9.85",
    "No Invoice Customer Code Customer Name Sales Route Net Payable Amount",
    "1 NWB000098753 C0100109039 AB BAKERY JAMSHAID 1,112.000",
    "2 NWB000098755 C0100110211 NEW REHMAN KARYANA STORE JAMSHAID 23,509.000",
    "Total 24,621.000"
  ].join("\n");
  const result = parseBillText(sample);
  assert.equal(result.kind, "picklist");
  assert.equal(result.picklistNo, "PL0000002736");
  assert.equal(result.warehouse, "M-Main Warehouse");
  assert.equal(result.van, "Van01");
  assert.equal(result.deliveryPerson, "10004935-SP3-DM1");
  assert.equal(result.deliveryDate, "26/12/2026");
  assert.equal(result.route, "JAMSHAID");
  assert.equal(result.pickStatus, "Confirmed");
  assert.equal(result.companyName, "Nawab & Sons Traders");
  assert.equal(result.statedPieces, 99);
  assert.equal(result.statedGross, "16870.46");
  assert.equal(result.statedWeight, "9.85");
  assert.equal(result.statedTotal, "24621.000");
  assert.equal(result.invoices.length, 2);
  assert.equal(result.invoices[1].customerName, "NEW REHMAN KARYANA STORE");
  assert.deepEqual(result.warnings, []);
});

test("PDF master catalog contains all 33 SKUs matching invoice NWB000099287 totals", () => {
  const sum = (field) => (PDF_MASTER_CATALOG.reduce((total, row) => total + Math.round(Number(row[field]) * 100), 0) / 100).toFixed(2);
  assert.equal(PDF_MASTER_CATALOG.length, 33);
  assert.equal(new Set(PDF_MASTER_CATALOG.map((row) => row.sku)).size, 33);
  assert.equal(sum("basePiecePrice"), "20567.20");
  assert.equal(sum("discountAmount"), "853.50");
  // Printed PDF footer uses unrounded sub-paisa line values (0.01-0.03 diff vs sum of rounded lines).
  assert.equal(sum("amountForGst"), "21931.34");
  assert.equal(sum("gstAmount"), "3947.66");
  assert.equal(sum("advTaxAmount"), "118.28");
  assert.equal(sum("pieceRate"), "23779.66");
  assert.ok(Math.abs(Number(sum("pieceRate")) - Number(PDF_CATALOG_META.statedNetTotal)) <= 0.02);
  for (const row of PDF_MASTER_CATALOG) {
    assert.equal(row.cartonRate, (Number(row.pieceRate) * row.piecesPerCarton).toFixed(2));
  }
});

test("inventory helpers convert positive, zero, and negative piece counts cleanly", () => {
  assert.deepEqual(piecesToCartonsPieces(0, 12), { cartons: 0, loosePieces: 0 });
  assert.deepEqual(piecesToCartonsPieces(29, 12), { cartons: 2, loosePieces: 5 });
  assert.deepEqual(piecesToCartonsPieces(-29, 12), { cartons: -2, loosePieces: -5 });
  assert.deepEqual(piecesToCartonsPieces(-5, 12), { cartons: 0, loosePieces: -5 });
  assert.equal(stockStatus(-1, 10), "negative");
  assert.equal(stockStatus(0, 10), "out");
  assert.equal(stockStatus(10, 10), "low");
  assert.equal(stockStatus(11, 10), "in_stock");
  assert.equal(stockStatus(5, 0), "in_stock");
  assert.equal(EXPENSE_CATEGORIES.length, EXPENSE_CATEGORY_KEYS.length);
  assert.ok(EXPENSE_CATEGORY_KEYS.includes("fuel"));
});

test("Excel 27-Dec-2026 stock sheet has all 45 SKUs matching exact totals", () => {
  assert.equal(EXCEL_STOCK_SHEET.length, 45);
  assert.equal(new Set(EXCEL_STOCK_SHEET.map((r) => r.sku)).size, 45);
  const opening = EXCEL_STOCK_SHEET.reduce((t, r) => t + r.openingQty, 0);
  const sale = EXCEL_STOCK_SHEET.reduce((t, r) => t + r.saleQty, 0);
  const closing = EXCEL_STOCK_SHEET.reduce((t, r) => t + r.closingQty, 0);
  const cartons = EXCEL_STOCK_SHEET.reduce((t, r) => t + r.closingQty / r.piecesPerCarton, 0);
  const tons = EXCEL_STOCK_SHEET.reduce((t, r) => t + (r.closingQty * Number(r.netWeight)) / 1000, 0);
  assert.equal(opening, EXCEL_STOCK_SHEET_META.totalOpening);
  assert.equal(sale, EXCEL_STOCK_SHEET_META.totalSale);
  assert.equal(closing, EXCEL_STOCK_SHEET_META.totalClosing);
  assert.equal(Math.round(cartons), EXCEL_STOCK_SHEET_META.totalCartons);
  assert.equal(tons.toFixed(2), EXCEL_STOCK_SHEET_META.totalTons);
  for (const r of EXCEL_STOCK_SHEET) {
    assert.equal(r.openingQty + r.receivedQty - r.transferOutQty - r.saleQty, r.closingQty);
  }
});


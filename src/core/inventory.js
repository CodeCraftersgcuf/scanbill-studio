export const EXPENSE_CATEGORIES = [
  ["fuel", "Fuel"],
  ["loading", "Loading / Unloading"],
  ["dsr_allowance", "DSR Allowance"],
  ["vehicle", "Vehicle / Maintenance"],
  ["rent_utilities", "Rent & Utilities"],
  ["salary", "Salary / Wages"],
  ["other", "Other"],
];

export const EXPENSE_CATEGORY_KEYS = EXPENSE_CATEGORIES.map(([key]) => key);

export function piecesToCartonsPieces(totalPieces, piecesPerCarton = 1) {
  const qty = Math.trunc(Number(totalPieces || 0));
  const perCarton = Math.max(1, Math.trunc(Number(piecesPerCarton || 1)));
  if (qty === 0) return { cartons: 0, loosePieces: 0 };
  const sign = qty < 0 ? -1 : 1;
  const absQty = Math.abs(qty);
  const cartons = Math.floor(absQty / perCarton) * sign || 0;
  const loosePieces = (absQty % perCarton) * sign || 0;
  return { cartons, loosePieces };
}

export function stockStatus(stockQty, reorderLevel = 0) {
  const qty = Number(stockQty || 0);
  const reorder = Math.max(0, Number(reorderLevel || 0));
  if (qty < 0) return "negative";
  if (qty === 0) return "out";
  if (reorder > 0 && qty <= reorder) return "low";
  return "in_stock";
}

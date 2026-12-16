# Verification checklist

Run with a new isolated ScanBill deployment and synthetic data only. Never point these checks at an existing Supabase, FieldForce, or other production database.

## Build and schema

- [ ] `npm ci`
- [ ] `npm test`
- [ ] `node --check src/server.js` and `node --check public/app.js`
- [ ] `npx prisma validate`
- [ ] Start the new Compose stack; confirm PostgreSQL becomes healthy and the app migrations complete.
- [ ] Confirm `/api/health` returns `{"status":"ok","database":"connected",...}`.
- [ ] Confirm PostgreSQL and backup service have no published host ports; only app port 3000 is proxied.

## Synthetic workflow acceptance

- [ ] Use the one-time token to create an owner; verify a second setup attempt is rejected.
- [ ] Create admin, order booker, DSR and cashier accounts; verify role restrictions and inactive-account behavior.
- [ ] Assign a shop to a DSR/order booker; verify each sees only assigned shops and their own records.
- [ ] Create a shop with opening balance, verify ledger and outstanding; test credit limit display.
- [ ] Create a brand/product, carton size, and two effective-dated rates; verify older invoice snapshots do not change.
- [ ] Enable one scheme for one shop, disable it for another, and verify scheme benefits/discounts are optional and captured on the invoice.
- [ ] Create/complete a pick list and invoice the matching order; verify duplicate idempotency key does not post a second invoice/ledger debit.
- [ ] Verify invoice gross, tax percentage/amount, discount, net and printable PDF for multiple lines and fractional rates.
- [ ] Submit a cash collection with note denominations; verify it does not change outstanding until cleared.
- [ ] Submit online payment proof; verify invalid signature/duplicate proof is rejected and review is auditable.
- [ ] Clear payment and approve return; verify ledger credits and outstanding totals update once; reject alternatives and confirm balances stay unchanged.
- [ ] Import synthetic JPG, PNG, searchable PDF, scanned PDF and pasted PDF text; verify original preview, OCR edit/save, duplicate rejection and file size/type checks.
- [ ] Verify daily brand report cartons/pieces/gross/tax/discount/net and CSV/PDF exports.
- [ ] Verify staff profile daily/monthly totals, orders, payments, imports, assignments and pending pick lists.
- [ ] Inspect audit history for setup, user/shop/product edits, invoice, payment, return and document actions.
- [ ] Verify anonymous access sees only login/setup status and health; business APIs require authentication.

## Backup and restore

- [ ] Wait for the first encrypted backup; verify checksum with `sha256sum -c`.
- [ ] Decrypt into a temporary file using the separately stored `BACKUP_ENCRYPTION_KEY`; run `pg_restore --list`.
- [ ] Restore into a separate temporary database and verify synthetic invoice/ledger totals.
- [ ] Confirm old backups expire after the configured retention period.

## Deployment isolation

- [ ] Confirm the Coolify project/resource names are new and unique to ScanBill.
- [ ] Confirm only ScanBill resources were created or restarted and no existing project, port, volume, proxy, firewall or database was modified.

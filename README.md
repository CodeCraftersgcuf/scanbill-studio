# ScanBill Studio

An independent, private distributor billing application. It runs on Node.js 22, Express, PostgreSQL 16, Prisma, and a responsive browser UI. OCR is local (Tesseract + Poppler); it requires no paid OCR service.

## Included workflows

- Owner setup, staff accounts and role-based shop access for owners/admins, order bookers, DSRs and cashiers.
- Shops, staff profiles, credit limits, opening balances, shop ledger and outstanding balance calculations.
- Brand/product catalogue, carton configuration, effective-dated rate history, and optional per-shop schemes.
- Invoices with quantities/cartons/pieces, discounts, tax beside gross, immutable rate snapshots, printable bill PDFs and idempotent posting.
- Order booking, pick lists, invoicing of pending/picked orders, pending payment proof review, cash denomination capture, return approval, and append-only audit records.
- Image/PDF/text imports, duplicate detection, local OCR, original-file preview, editable extraction and daily brand reports with CSV/PDF exports.

## Local setup

1. Install Node.js 22+ and Docker Compose.
2. Copy `.env.example` to `.env`; set unique secrets and `APP_ORIGIN=http://localhost:3000` for local development.
3. Run `docker compose up --build`.
4. Open `http://localhost:3000`. Use the one-time `INITIAL_SETUP_TOKEN` to create the owner, then rotate/remove that setup token from the runtime environment.
5. For unit tests: `npm ci && npm test`.

The database is only reachable on the private Compose network. The web app exposes internal port 3000 and does not bind a host port. Coolify should attach its existing proxy to this new app resource; no proxy/firewall changes are part of this repository.

## Coolify deployment

Create a new project named **ScanBill Studio**, Production environment, with a Docker Compose application sourced from this repository. Set the Compose file to `docker-compose.yml`, configure its public HTTPS domain on the app service's internal port 3000, and set the variables listed in `.env.example` in Coolify. Do not publish database or backup ports. The three named volumes are project-specific to this Compose stack. Deploy, then check `/api/health` and complete the acceptance checklist in `VERIFICATION.md` with synthetic records only.

The app container runs `prisma migrate deploy` at startup. PostgreSQL uses a private internal service. The backup sidecar creates encrypted `pg_dump` archives and SHA-256 checksums under its persistent `/backups` volume, retaining 14 days by default. Configure a separate offline copy of the encryption key and periodically perform a restore drill before treating backups as disaster recovery.

## Security and data handling

- Passwords are bcrypt-hashed; sessions are server-side in PostgreSQL and cookies are HttpOnly, SameSite=Lax, and Secure under HTTPS.
- Mutating API routes require a CSRF token and same-origin requests; login is rate-limited.
- The first owner setup is token-gated and closes after that owner exists.
- Payment proofs remain pending until an authorized manager clears them. Only cleared payment and approved returns post ledger credits.
- Uploaded file types are checked by signature, size-limited, stored on the private upload volume and scoped to the uploader/managers.
- OCR results are suggestions that a person must review before use; never treat extracted values as verified financial entries.
- No production or customer records are seeded in this application.

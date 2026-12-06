# Gasomine · Gas Station Management System

A local, persistent station-management application for Morocco. Gasomine has an owner/manager workspace and a touch-friendly employee portal. React connects to a real Express REST API; operations are stored in SQLite, not simulated in the browser. No hosted database, cloud authentication, paid service, or external API is required.

## Quick start

Prerequisites: **Node.js 24 LTS** and npm, with an internet connection for the initial dependency/Prisma engine installation. After installation and initialization, normal operation is offline.

```sh
npm install
```

Copy `server/.env.example` to `server/.env` if it does not exist. On PowerShell:

```powershell
Copy-Item server/.env.example server/.env
```

Initialize the database and start both applications:

```sh
npm run setup
npm run dev
```

Open **http://127.0.0.1:5180**. The API listens at **http://127.0.0.1:3001**. Both bind to loopback by default. Port 5180 is deliberately separate from Vite's usual port to avoid interfering with other local projects.

### Demo sign-in

For a freshly initialized/reset database:

| Role                           | Username      | Temporary password |
| ------------------------------ | ------------- | ------------------ |
| Owner                          | `admin`       | `Admin123!`        |
| Employee 001 · Amine Benali    | `employee001` | `Employee123!`     |
| Employee 002 · Sara El Idrissi | `employee002` | `Employee123!`     |
| Employee 003 · Omar Alaoui     | `employee003` | `Employee123!`     |

**Every temporary account must change its password before accessing business data.** New passwords require at least 10 characters, uppercase/lowercase letters, a number, and a symbol; bcrypt's 72-byte limit is enforced. Create a manager from the owner's Employees page. A manager cannot create privileged accounts, change owner permissions, configure the station, or edit fuel prices.

The development seed creates one station, three attendants, configurable fuel types, six weeks of sales and completed shifts, attendance and breaks, deliveries and measurements, tasks, incidents, expenses, announcements, and a currently active shift. Dates are generated relative to seeding time. The seed is idempotent and refuses to run in production.

**This working copy retains browser-verification activity**, including a completed handover/shift. Its current owner login is `admin / DemoOwner123!`; `employee001` and `employee002` use `DemoEmployee123!`. `employee003 / Employee123!` still requires the first password change. These are local demo credentials, not production credentials. To return to the fresh seed deliberately, stop the API and run `npm run db:reset`; the utility preserves a safety backup.

## Common commands

Run commands from the project root.

| Command                        | Purpose                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `npm run dev`                  | API + frontend with development reload                                          |
| `npm run setup`                | Generate Prisma client, apply migrations, seed empty development DB             |
| `npm run build`                | Type-check and build both applications                                          |
| `npm start`                    | Serve the built client and API from port 3001                                   |
| `npm run typecheck`            | Check server, scripts/tests, and client TypeScript                              |
| `npm test`                     | Run isolated persistent-database business workflow tests                        |
| `npm run test:backup`          | Run an isolated backup/reset/restore safety drill; stop the API first           |
| `npm run db:migrate`           | Apply checked-in Prisma migrations                                              |
| `npm run db:seed`              | Seed only an empty development database                                         |
| `npm run db:reset`             | Stop server first; safety-backup, recreate, migrate, and seed the demo database |
| `npm run db:studio`            | Open the local Prisma database inspector                                        |
| `npm run db:backup`            | Write a consistent SQLite backup under `backups/`                               |
| `npm run db:restore -- <path>` | Restore an offline backup; paths resolve relative to `server/`                  |

To author a migration after changing the schema:

```sh
npm exec -w server -- prisma migrate dev --name describe_your_change
```

Do not use Prisma Studio to edit finalized financial records. Database triggers reject updates/deletion of sales and modification/deletion of audit history. Use the application's audited correction actions.

## Architecture

```text
client/
  src/
    components/       reusable UI, forms, tables, and dialogs
    contexts/         authenticated session and station configuration
    layouts/          responsive role-aware navigation
    pages/            connected operational/management screens
    lib/              same-origin API client, shared types and utilities
server/
  src/
    modules/          modular REST routers and business services
    middleware/       authentication, role checks, request protection, privacy
    utils/            exact precision, validation, audit, CSV, station time
    app.ts            application composition and centralized error handling
    server.ts         local HTTP server and reminder job lifecycle
  prisma/
    schema.prisma     normalized station-scoped relational schema
    migrations/       SQL migrations, invariant indexes, immutable-record triggers
    seed.ts           development-only demo records
    dev.db            local application data and persistent sessions
  scripts/            backup, offline restore/reset, isolated test orchestration
```

Frontend: React, TypeScript, Vite, Tailwind CSS, local shadcn/ui-style source components with Radix primitives, Lucide, Recharts, React Router, React Hook Form, Zod, TanStack Query.

Backend: Node.js, Express, TypeScript, Prisma, SQLite, Zod, bcrypt, express-session with a custom Prisma/SQLite session store. `better-sqlite3` supplies SQLite's consistent backup facility. No in-memory session store is used.

`API.md` describes the REST contract. `PLAN.md` records the delivery approach. One station is configured initially; station foreign keys and station-scoped authorization leave room for future multi-station support without exposing cross-station data.

## Employee workflow

1. Sign in and change the temporary password.
2. Click **Clock in** when arriving. The server records the arrival time automatically; no schedule or shift selection is needed.
3. Record a fuel sale: select fuel, enter liters and payment method, review the server-priced transaction, and confirm it. **Sales do not require a shift or clock-in.** Attendance is time tracking only.
4. Complete assigned task checklists, add notes/evidence, submit operational expenses, report incidents, and read notifications/announcements as needed.
5. Click **Clock out** when leaving. There is no opening/closing cash count, handover, or shift-closing step.
6. The owner can open **Attendance** to see each employee's arrival, departure, duration, and currently clocked-in status, and filter the history by employee/date.

Employees see their own attendance, sales, expenses, assigned tasks/shifts, participant handovers, and reported/assigned incidents. Co-worker operational identity is visible when needed; private contact/profile data is not.

**Historical records are preserved.** Owner/manager archive pages retain earlier shifts and handovers, while normal employee screens use only clock-in/out. Archive records are read-only except that management may retire an obsolete **unconfirmed pending** handover with an audited reason; this does not record employee cash acceptance or change any financial amounts. The legacy shift/break/till APIs remain for compatibility and historical accounting; they are not requirements for new sales or ordinary attendance. New tasks, expenses, and incidents can be recorded without a shift. Unfinished tasks belonging to unavailable historical shifts remain read-only; recreate outstanding work as a new standalone task instead of reopening old records.

## Accounting and inventory rules

- Currency defaults to **MAD**, country to **Morocco**, timezone to **Africa/Casablanca**. Configure station details and operational rules from owner Settings.
- Monetary amounts persist as integer **minor units**: 100 = 1 MAD.
- Fuel quantities persist as integer **milliliters**: 1000 = 1 liter, supporting 3 decimal places.
- Unit prices persist in **ten-thousandths of a major unit per liter**: 10000 = 1 MAD/L, supporting 4 decimal places.
- Decimal form values are strings. The server parses digits and uses `BigInt` intermediate multiplication and half-up rounding to minor units. Browser calculations are previews, never the accounting authority.
- Prisma `Int` records are limited to signed 32-bit values. Oversized individual amounts, quantities, and calculated totals are rejected rather than truncated.
- A sale snapshots its original price and records the authenticated employee, without requiring attendance or a shift. A changed current price never changes historical sales. A stale review price is rejected so the employee can review the new price.
- Finalized sales are never edited/deleted. Owners/managers can reverse standalone sales with a required explanation; reversal, stock restoration, and audit are atomic. A reversal removes revenue from net reports but does not represent a bank/payment transaction. Historical shift-linked sales can only be reversed while their original shift is active; completed cash snapshots remain locked.
- **Legacy shift accounting only:** expected cash = opening cash + gross cash sales − cash refunds − approved cash expenses paid from that till − cash withdrawals. Card/credit/other sales do not belong in physical cash. Pending till expenses block legacy closure/handover. Independent sales appear in sales reports, not the old shift cash ledger; no physical cash balance is invented for them.
- Discrepancy = counted cash − expected cash. A discrepancy and its explanation persist with the closing snapshot. Later investigation notes are audited and do not rewrite the snapshot.
- Theoretical fuel = opening stock + deliveries − sales + reversals + explained adjustments. Manual measurements record both the measured quantity and theoretical quantity at measurement time, preserving the discrepancy.
- Calculated fuel stock is explicitly **estimated/theoretical**, not verified physical inventory. Low-stock warnings use configurable tank thresholds.
- Financial reports distinguish revenue, fuel purchase outlays, and approved operating expenses. **Gross/net profit are unavailable**, not fabricated, when opening-stock valuation, cost allocation, and complete cost data are missing.
- UTC timestamps are stored consistently and displayed in station time. Business-day reports use station-local date boundaries.
- Daily overtime accumulates net work across closed attendance sessions for the station-local **clock-in day**. An overnight session belongs to its clock-in day; later sessions receive the overtime allocation after the configured daily target. Reasoned corrections recompute affected days and audit changed allocations without changing closed cash snapshots. This is an operational policy, not a statutory payroll calculation.
- The simplified attendance screens show **elapsed arrival-to-departure duration**, including any breaks in historical records. Legacy reports retain separate net-work/break/overtime fields; those figures are not the elapsed attendance duration.

## Security and session behavior

- All important inputs, transitions, roles, ownership, and station relationships are checked on the server. UI visibility is not the authorization mechanism.
- Passwords are bcrypt-hashed; hashes never appear in API responses or audit payloads.
- Sessions persist in the SQLite `Session` table. Normal sessions have a 12-hour absolute lifetime; remembered sessions have 30 days. Logout destroys the session. Deactivation, password reset/change, and role changes invalidate previous session versions.
- An incoming employee with an unconfirmed handover cannot be deactivated until they accept or reject it, preventing a frozen till from being stranded. Shift summaries expose the total pending till-expense count but do not disclose coworkers' expense descriptions or receipts to employees.
- API mutation requests require JSON plus `X-GSMS-Request: 1`. Cross-origin writes are rejected; cookies are HTTP-only and same-site strict. Failed sign-in attempts are rate-limited.
- Uploads stay under `server/uploads/`, accept PNG/JPEG/WebP up to 2 MB, validate file signatures, and are served only after permission checks.
- Partial unique indexes enforce one active attendance record per employee and one active break per attendance record. Financial multi-record writes and audit records share database transactions.
- The single local API process serializes business writes. Do not run multiple API writers against one file; this edition targets one local workstation/server.
- Dependency versions are locked. Root overrides update Prisma tooling's transitive `deepmerge-ts` and `effect` dependencies to patched versions; migration, generation, build, and workflow tests verify this combination.

## Environment variables

Place configuration in `server/.env`.

| Variable         | Default / use                                                                |
| ---------------- | ---------------------------------------------------------------------------- |
| `DATABASE_URL`   | `file:./dev.db`; relative file paths resolve under `server/prisma/`          |
| `PORT`           | `3001`                                                                       |
| `HOST`           | `127.0.0.1`; loopback only by default                                        |
| `APP_ORIGIN`     | Optional additional allowed origin; development uses `http://127.0.0.1:5180` |
| `SESSION_SECRET` | Random string, at least 32 characters; mandatory in production               |
| `NODE_ENV`       | `development`, `test`, or `production`                                       |
| `COOKIE_SECURE`  | `true` only when served through local HTTPS; false for default loopback HTTP |

In development, a cryptographically random secret is generated once in `server/.session-secret` if none is configured. Do not share or commit it. Changing it logs users out. Protect database, backups, uploads, environment files, and workstation accounts: local files contain sensitive business data and are not encrypted at rest by this application.

## Local production build

```sh
npm run build
```

Set `NODE_ENV=production` and a strong `SESSION_SECRET` in `server/.env`, then:

```sh
npm start
```

Open **http://127.0.0.1:3001**. Express serves both the built frontend and API, so Vite is not required at runtime. Initialize/migrate the database before switching to production; seeding/resetting demo data is intentionally disabled in production. For a real station, start with clean operational records rather than treating seeded demo history as accounting data.

## Backup and restore

From owner Settings, download a database backup, or run:

```sh
npm run db:backup
```

Backups use SQLite's online backup API rather than copying an actively written database. Files are stored in `backups/`, together with a `.manifest.json` and a companion `<backup.db>.uploads/` directory containing local receipt/evidence files when present. **Keep these together.** A browser download contains only the `.db` file; preserve the companion uploads directory from `backups/` separately when moving to another computer. Keep backups private.

To restore:

1. Stop the frontend/API processes (`Ctrl+C` in the terminal running `npm run dev`/`npm start`).
2. Choose a compatible GSMS `.db` backup with its companion uploads. Restore stages migrations, integrity/foreign-key/immutable-guard checks, and session invalidation before replacing any live files. It automatically backs up the current database first.
3. Run, for example (the path is relative to `server/`):

```sh
npm run db:restore -- ../backups/gsms-YOUR-TIMESTAMP.db
npm run db:migrate
```

4. Restore replaces the database and active uploads together; it does not merge old private images into restored accounts. Every referenced image must exist in `<backup.db>.uploads/`. A database-only backup can reuse local images only when the complete referenced set already exists; otherwise restore refuses before changing live files.
5. Restart. All previous sessions are invalidated. Restored account credentials are those from the backup.

The API, restore, and reset share an exclusive per-database operation lock. They refuse concurrent operation, unreadable locks, and uncertain process status. Reset archives old evidence before installing a newly seeded database with empty active uploads. Previous database/uploads paths are retained as an additional recovery copy.

If maintenance is interrupted, a `<database>.maintenance.json` marker blocks startup. Inspect the recovery paths recorded in it and recover the matching database/uploads pair before removing the marker; do not blindly delete locks or recovery files. Do not manually delete a live SQLite file or its journal/WAL files.

## Testing and verification

`npm test` creates an isolated temporary SQLite database, applies the actual migrations, seeds it, and tests the REST/business workflows. It does not reset `dev.db`. Covered scenarios include sign-in/invalid credentials/forced password change/session expiration, roles and privacy, standalone sales without shifts or attendance, simple arrival/departure history, shift-independent clock-out, price/stock/report/export correctness, and historical shift/break/cash workflows. A separate migration regression proves historical rows, reversal links, immutable guards, and financial snapshots survive the nullable-sale migration. Build/type checks are separate from runtime verification.

With the API stopped, `npm run test:backup` separately exercises staged restore/reset, all four attachment kinds, restored-session invalidation, missing evidence, failed installation rollback, crash markers, and process-lock safety. It uses a disposable data tree and checks that the real development database and uploads remain unchanged.

Browser verification results and any remaining limitations are recorded in `VERIFICATION.md` after integration.

## Deliberate limits and operating notes

- This is a **single-station local edition**, not a hosted multi-tenant service. There are no pump/tank hardware integrations, automatic bank reconciliation, online payment collection, WhatsApp, email, or SMS services.
- There is no legal tax/payroll engine or automatic employee performance score.
- Closed-shift financial corrections are not implemented: a manager cannot reverse sales or approve till-paid expenses after closure. Investigate before closing; post-close discrepancy explanations remain available and audited. A future accounting-period adjustment ledger is needed for post-close financial restatements.
- Restore is an offline CLI operation, deliberately not a live browser action. Database downloads and attachment companion directories are separate files, not a single portable archive.
- Upcoming-shift/task reminders are processed locally while the API is running; this is not an emergency-alert or always-on background service.
- Recurring daily/weekly task templates generate when an assigned shift opens, at most once per station-local recurrence period. Templates can also be assigned explicitly. Managers can transfer or cancel unfinished historical shift tasks; completion evidence and closing cash snapshots remain intact.
- Reports expose CSV, not PDF generation. Inventory reports explicitly show the **current** tank snapshot, not a reconstructed historical physical stock level.
- Operational tables paginate complete station-scoped result sets in the browser, rather than silently dropping records after an arbitrary history limit. Large deployments would need server-side pagination and archival planning; this edition targets a small local station.
- Approved absence requests may require the manager to remove/reassign conflicting scheduled shifts first; approval must not silently corrupt an existing roster.
- The initial inventory's purchase valuation is not supplied. Fuel purchase outlays must not be substituted for cost of goods sold to invent profit.

## Troubleshooting

- **Cannot sign in after first use:** temporary passwords stop working after a password change. An owner can reset employee passwords. For a fresh demo, stop the server and run `npm run db:reset`; a safety backup is retained.
- **Prisma client not initialized:** run `npm run db:generate -w server`, then `npm run db:migrate`.
- **Empty station or missing tables:** run `npm run setup` with the intended `DATABASE_URL`.
- **Port in use:** do not terminate unrelated applications. Set another API `PORT` and update `client/vite.config.ts`'s proxy; for a different web port also update `APP_ORIGIN` and Vite's port.
- **Database locked:** stop duplicate API/Studio writers and retry. Keep the live SQLite database out of concurrent cloud-sync activity; this repository is currently under OneDrive, so pausing sync or moving the working copy outside a synced directory is recommended for real operation.
- **Native dependency install fails:** use the documented Node LTS version and reinstall dependencies. Some platforms require native build tools if no prebuilt binary is available.
- **Request verification failed:** use the application at its documented origin, reload it, and check `APP_ORIGIN` if the port/hostname was changed.
- **Sale rejected after review:** a manager may have changed the current fuel price or the shift may have closed. Refresh the form and review again; the server never silently reprices an already reviewed transaction.
- **Shift cannot close:** resolve pending till expenses and pending handover confirmations, then recount cash and provide an explanation for any discrepancy.

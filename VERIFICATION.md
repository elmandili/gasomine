# Verification record

Verified locally on Windows with Node.js 24 on **2026-12-06**. No cloud service or production database was used.

## Automated checks

| Command                        | Actual result                                                                                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                     | Passed: 43 Vitest application/migration tests and 45 business-rule subtests. Node reports 47 entries because it also counts the two enclosing suites. |
| `npm run test:backup`          | Passed: 13 isolated backup/lifecycle checks; real development database, sidecars, and uploads remained byte-for-byte unchanged.                       |
| `npm run typecheck`            | Passed for both workspaces, including server scripts and tests.                                                                                       |
| `npm run build`                | Passed for server and client.                                                                                                                         |
| `npm run format:check`         | Passed: all project files match the configured formatting rules.                                                                                      |
| `npm audit --audit-level=high` | Passed: zero vulnerabilities reported.                                                                                                                |

The tests apply all four real migrations to a disposable database and seed it. They cover authentication/session invalidation, forced password changes, roles and nested privacy, attendance and break races, cumulative daily overtime and corrections, shifts, exact sales and reversals, cash underflow, inventory history, expense approval, tasks and evidence, handovers, reports, CSV safety, audit trails, and complete operational histories exceeding 500 records. Added coverage verifies standalone sales without attendance/shift assignment, shiftless report/search/export inclusion and cross-station privacy, independent clock-out even for completed/cancelled legacy shifts, and authorized retirement of obsolete pending handovers without forging cash confirmations or changing closed snapshots.

The separate maintenance drill exercises the actual reset/restore utilities, all four attachment kinds, session invalidation before installation, missing evidence, broken foreign keys, missing immutable guards, failed attachment copying, database/uploads rollback, concurrent processes, uncertain process status, malformed locks, and interrupted-maintenance markers. An initial concurrent drill was correctly refused by the exclusive lease; the subsequent isolated run passed.

## Attendance-only follow-up

- Simplified the normal employee workflow to automatic **Clock in / Clock out**, with no scheduled shift, opening/closing cash, break controls, or handover step. Owner attendance history includes employee/date/status filters and full arrival/departure dates. Duration is elapsed attendance, not legacy net work time.
- In a fresh, unmocked browser context, signed in as employee001 while clocked out and saved **1.234 L × 12.49 MAD/L = MAD 15.41**. The real API returned HTTP 201 with `shiftId: null` and `shift: null`; the request contained no shift or attendance fields.
- Clocked in with `{}` (HTTP 201), reloaded to verify persistence, then clocked out with `{}` (HTTP 200). The retained record arrived at **09:45:54 UTC** and departed at **09:46:25 UTC** on 2026-12-06, without any cash/handover step. A separate owner context filtered the history to Amine Benali on that date and confirmed the saved arrival/departure.
- Submitted a real employee expense after removing shift fields: HTTP 201, `paidFromTill: false`, `shiftId: null`. This caught and fixed a required-boolean form regression during independent review.
- Inspected the live employee layout at **390 × 844** and owner attendance at **1440 × 900**, with no document-level horizontal overflow. Screenshots inspected: `.playwright-mcp/gasomine-simple-clock-mobile.png` and `.playwright-mcp/gasomine-attendance-owner-history.png`.
- Authenticated live pages had no console errors. Affected business requests returned HTTP 200/201. Initial unauthenticated `/auth/me` HTTP 401 and development navigation/query-cancellation `ERR_ABORTED` entries were expected; replacement data requests succeeded. The in-app click tool returned a tooling error, so interactions were verified with the available Playwright browser; the in-app owner page was also inspected.
- An isolated frontend-browser pass additionally checked overnight duration, station-local date filtering, archive access, and `{}` clock payloads. Independent backend/frontend reviews drove fixes for ordinary expenses, archived task actions, saved cash snapshots, and pending-handover retirement; the final transition review found no blocking issue.
- Before applying the nullable-sale migration to the development database, created `backups/gsms-2026-12-06T09-34-59-507Z-c18c450c-b091-4212-90f5-0c7a6c322e75.db` with companion evidence/manifest. After migration, compared every column of **1,686 sales, 91 shifts, 85 attendance records, 62 audit records**, and the empty reversal table against the backup: all unchanged; foreign-key checks passed. A separate populated-migration regression verifies reversal links and immutable guards as well.

The demo retains the added browser sale, clocking record, and pending MAD 1 expense as verification activity. No destructive reset was performed.

## Earlier full-workflow browser verification

- Opened every owner workspace route and inspected the rendered interface, alignment, charts, and tables.
- Changed temporary passwords, signed out, and changed accounts without needing a reload.
- Approved a MAD 185 till expense and confirmed the persisted employee notification and approval state.
- Started/ended an employee break and verified finalized attendance after shift closure.
- Recorded **10.125 L × 12.49 MAD/L = MAD 126.46** through entry, server review, confirmation, and persisted sale details. The sales list preserves all three volume decimals.
- Saved one checklist item, reopened the progress form to confirm persistence, then completed all six items and verified completion notes/status.
- Submitted an employee expense and incident and confirmed their saved records.
- Submitted a handover as employee 001, independently accepted it as employee 002 on a mobile viewport, then closed the outgoing shift.
- Confirmed reconciliation: **MAD 1,000 opening + MAD 10,641.45 cash sales − MAD 185 approved till expenses = MAD 11,456.45 counted cash**, with zero discrepancy. Card and other payments were excluded.
- Marked notifications read, exercised global search, downloaded/read a six-row daily CSV matching the displayed report, and downloaded a genuine SQLite backup (1,024,000 bytes).
- Inspected employee layouts and scrollable handover/confirmation dialogs at **390 × 844**; inspected the owner dashboard at **1440 × 900**. No document-level horizontal overflow was found; wide tables scroll inside their containers. Mobile navigation opens, navigates, and closes correctly.
- Verified four-decimal fuel-price display (`12.4915 MAD/L`) using an **isolated production-mode database copy**, without changing the working demo's fuel price.

Screenshots inspected: `.playwright-mcp/gasomine-employee-mobile.png`, `.playwright-mcp/gasomine-mobile-handover.png`, and `.playwright-mcp/gasomine-owner-production.png`.

Final development restart check: reopened `http://127.0.0.1:5180/`, confirmed the persisted owner session and overview data, and inspected the rendered screenshot with no console errors. The final in-app network inspector returned a tooling JSON error, so request statuses were not rechecked during that last pass; earlier workflow and production request checks are recorded above and below.

## Production/offline smoke check

Ran `npm start` against a disposable copy of the downloaded database and served the compiled frontend/API directly from port 3001, without Vite. Browser routing blocked non-loopback requests. Sign-in, dashboard, reports, sales, inventory, mobile navigation, and a fuel-price update worked. Inspected production page requests were local and returned HTTP 200; the affected authenticated pages had no console errors. Initial unauthenticated `/auth/me` HTTP 401 is expected.

Independent read-only reviews drove fixes for backup downloads, pending-handover deactivation, coworker expense privacy, cash guards, historical task handling, checklist persistence, and attachment safety. The final history-completeness and price-formatting changes received a further read-only review with no blocking findings.

## Warnings and limits

- Build succeeds with an approximately 1.15 MB minified JavaScript chunk warning and upstream Zod comment-annotation warnings. Route-level code splitting is a future performance improvement.
- The pinned Prisma 6 tooling emits a deprecation warning for its package-level seed configuration; migrations and tests pass with the pinned version.
- No post-close financial restatement ledger, statutory payroll/tax calculation, PDF reports, hardware/payment integration, or fabricated profit. Inventory remains explicitly theoretical/current rather than certified historical physical stock.
- Local files/backups are not encrypted at rest. This is a small-station edition with client-side table pagination, not a load-tested multi-server deployment. Browser coverage is not an exhaustive accessibility or penetration audit.
- The working demo retains verification records and the closed handover/shift; it was not destructively reset. **Current credentials and deliberate fresh-reset instructions are in `README.md`.**

# GSMS implementation plan

## Architecture and invariants

- npm workspaces: `client` (React/TypeScript/Vite) and `server` (Express/TypeScript/Prisma).
- A local SQLite database at `server/prisma/dev.db`; sessions persisted in the same database.
- Station-scoped records and server-enforced OWNER / MANAGER / EMPLOYEE authorization.
- Money stored in integer minor units (100 = 1 MAD), fuel quantity in milliliters (1000 = 1 L), and unit prices in ten-thousandths of a major currency unit (10000 = 1 MAD/L). BigInt intermediate arithmetic with half-up rounding; persisted results remain safe integers.
- UTC timestamps, configured station timezone for display and business-day reports.
- Immutable finalized sales and closed shifts; reasoned reversals and audit records instead of deletion.
- Cash reconciliation excludes card/credit/other payments and includes only approved expenses paid from the shift till.
- Employees submit their own expenses; they cannot approve them. This resolves the contradictory wording in business rule 2 in favor of the explicitly described expense workflow.

## Delivery order

1. Foundation: workspaces, database schema and migrations, common validation/security, SQLite session store, authentication.
2. Operational backend: employees, attendance, requests, shifts, tasks/checklists, handovers.
3. Fuel backend: types/prices, sales/reversals, tanks, deliveries, measurements, adjustments.
4. Management backend: expenses, incidents, announcements/notifications, dashboard, reports, audit, settings.
5. Connected interfaces: owner/manager workspace and employee portal; working forms/actions, search, filters, exports.
6. Verification: migrations + realistic seed, workflow integration tests, type checks/build, browser interactions and responsive inspection, independent security/business-rule review.
7. Documentation and local backup/restore utilities. Explicitly record any scope limitations.

## Verification log

Updated during implementation. No check is considered passed until executed.

- Applied three migrations and generated Prisma 6.19.3 client; seeded local development database.
- Passed 37 REST/application tests and 43 business-rule subtests (45 Node entries including two enclosing suites) against isolated databases.
- Passed root TypeScript checks and production builds for both workspaces.
- Independent review identified and drove fixes for cash underflow, nested employee privacy, station-local filters, historical task handling, partial checklist persistence, attachment existence, currency changes, and backup/lifecycle safety.
- Passed 13 isolated backup/reset/restore/lifecycle checks with real development files unchanged, plus a zero-vulnerability dependency audit.
- Verified desktop/mobile workflows, downloads, and the compiled app with external network requests blocked. See `VERIFICATION.md` for actual results, build warnings, and deliberate limits.

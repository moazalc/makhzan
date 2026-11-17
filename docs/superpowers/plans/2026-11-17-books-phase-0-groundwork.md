# Books Phase 0: Groundwork Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the later phases safe to build: a local staging copy of production, a reconciliation harness that says whether the ledgers agree, the invoices service split by flow with no behaviour change, and docs that match the code.

**Architecture:** Staging is a Postgres 17 container (production's version) on `127.0.0.1:5433`, restored from a `deploy/backup.sh` dump by a guarded script. The harness is a small library of named SQL checks (`lib/reconcile/`) with a CLI that runs against whatever `DATABASE_URL` points at. The service split turns `modules/invoices/service.ts` into a `modules/invoices/service/` folder whose `index.ts` re-exports exactly today's public surface, so none of the 131 importers change.

**Tech Stack:** Next.js 16, Prisma 7 (`@prisma/adapter-pg`), PostgreSQL 17 (Docker), Vitest (integration tests on `makhzan_test`), tsx scripts, Git Bash.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md` (Phase 0 section).

## Global Constraints

- Add, never overwrite: no migration, no schema change, no write to any existing row in Phase 0.
- Production data never enters the repo: `*.dump` is git-ignored; nothing from the dump is copied into fixtures or tests.
- The staging database name must contain `staging`; scripts refuse any other target.
- Staging never sends mail: the staging run sets no `SMTP_*` variables (`lib/mail/index.ts` falls back to the log driver).
- `pnpm test` and `pnpm exec tsc --noEmit` are green at the end of every task.
- After code changes, run `graphify update .` (CLAUDE.md).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Restore pointed at the wrong database** (dev `makhzan` on 5432, or a name without `staging`): the script must refuse before touching anything. Pinned in Task 1, Step 2.
2. **Re-running the restore over an existing staging DB**: must give the same result as a fresh restore, not a merge of old and new rows. Pinned in Task 1, Step 4.
3. **Decimal comparison in checks**: balances must be compared as SQL `numeric`, never JS floats, so `0.1 + 0.2` style drift can't produce a false pass or fail. Pinned in Task 2's test `bank balance off by one cent fails`.
4. **Empty or brand-new records** (an account with no transactions and opening 0, a product never stocked): checks must pass, not error. Pinned in Task 2's test `empty database passes every check`.
5. **Module init order after the split**: a constant (`ZERO`, `orderInclude`) read at the top level of one new file before another has initialised gives `undefined` at runtime even though `tsc` passes. Pinned in Task 3 by the surface test plus the full suite.

---

### Task 1: Staging restore

**Files:**
- Create: `deploy/staging-restore.sh`
- Modify: `.gitignore` (add `*.dump`)
- Modify: `docs/runbook.md` (new §2.3 "Staging copy for development")

**Interfaces:**
- Produces: a running container `makhzan-staging-db` (image `postgres:17-alpine`, volume `makhzan-staging-pgdata`, port `127.0.0.1:5433`) holding database `makhzan_staging`, user `makhzan`, password `staging`. URL printed at the end: `postgresql://makhzan:staging@127.0.0.1:5433/makhzan_staging`. Tasks 2 and 3 use this URL.

- [ ] **Step 1: Add `*.dump` to `.gitignore`** under the env-files block, with a one-line comment that backups contain production data.

- [ ] **Step 2: Write `deploy/staging-restore.sh`**

Usage: `deploy/staging-restore.sh --file <dump> [--database makhzan_staging] --confirm`. Same style as `deploy/restore.sh` (`set -Eeuo pipefail`, `log`/`fail`, ERR trap). Behaviour, in order:
1. Refuse without `--confirm`; refuse when `--file` is missing or unreadable; refuse when the database name does not contain `staging`.
2. Check the file header is `PGDMP` (custom format); refuse otherwise.
3. Start the container if it isn't running (`docker run -d --name makhzan-staging-db -e POSTGRES_USER=makhzan -e POSTGRES_PASSWORD=staging -e POSTGRES_DB=postgres -p 127.0.0.1:5433:5432 -v makhzan-staging-pgdata:/var/lib/postgresql/data postgres:17-alpine`), then wait on `pg_isready`.
4. `DROP DATABASE IF EXISTS <db> WITH (FORCE)` then `CREATE DATABASE <db>`. Dropping, rather than `pg_restore --clean`, is what makes a re-run identical to a fresh restore.
5. `docker cp` the dump into the container and run `pg_restore --no-owner --no-acl --exit-on-error -d <db>` inside it (the container's pg_restore is v17 and reads the dump; the host's v16 cannot: "unsupported version (1.16)").
6. Run `pnpm exec prisma migrate deploy` with `DATABASE_URL` set to the staging URL, bringing it to this branch's migrations.
7. Print row counts for `Invoice`, `AccountTransaction`, `CreditEntry`, `StockMovement`, `Product`, and the staging URL.

- [ ] **Step 3: Verify the guards**

Run: `bash deploy/staging-restore.sh --file /c/Users/Moaz/Downloads/makhzan-20261117-020001.dump --database makhzan --confirm`
Expected: exits non-zero with a message naming the `staging` rule; `docker ps` shows nothing was started if it wasn't running.

- [ ] **Step 4: Restore the real dump, twice**

Start Docker Desktop first. Run the script with `--confirm` and the dump path, note the row counts, run it again.
Expected: both runs succeed, `migrate deploy` reports either "No pending migrations" or applies only migrations newer than production, and the two runs print identical counts.

- [ ] **Step 5: Smoke the app on staging**

Run (Git Bash): `DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5433/makhzan_staging pnpm dev`, sign in with a production account, open an invoice and a bank account.
Expected: pages render with production data. No `SMTP_*` set, so mail goes to the log.

- [ ] **Step 6: Document it** in `docs/runbook.md` §2.3: what it is for, the command, the URL, how to run the app against it, the no-SMTP rule, and how to remove it (`docker rm -f makhzan-staging-db && docker volume rm makhzan-staging-pgdata`).

- [ ] **Step 7: Commit**

```bash
git add .gitignore deploy/staging-restore.sh docs/runbook.md
git commit -m "chore(deploy): staging restore from a production dump"
```

---

### Task 2: Reconciliation harness

**Files:**
- Create: `lib/reconcile/types.ts`, `lib/reconcile/checks.ts`, `lib/reconcile/run.ts`
- Create: `prisma/reconcile.ts` (CLI, pattern of `prisma/backfill-dupe-keys.ts`)
- Modify: `package.json` (script `"db:reconcile": "tsx prisma/reconcile.ts"`)
- Test: `tests/reconcile/checks.test.ts`

**Interfaces:**
- Produces (Phases 1 and 2 add checks to `CHECKS`):

```ts
// lib/reconcile/types.ts
export type CheckFailure = Record<string, string>;
export type CheckResult = { key: string; title: string; ok: boolean; failures: CheckFailure[] };
export type Check = {
  key: string;
  title: string;
  run(db: PrismaClient): Promise<CheckFailure[]>; // empty = pass
};

// lib/reconcile/checks.ts
export const CHECKS: Check[];

// lib/reconcile/run.ts
export async function runChecks(db: PrismaClient, checks?: Check[]): Promise<CheckResult[]>;
```

Checks take a `PrismaClient` argument (not the `@/lib/prisma` singleton) so the CLI can pass a client built from any URL, and no file in `lib/reconcile/` imports `server-only`.

The three checks (each one SQL query comparing as `numeric`, returning one row per mismatch with ids, refs and both figures as strings):

| key | Passes when |
|---|---|
| `bank-balance` | for every `BankAccount`: `balance = Σ AccountTransaction.amountDelta` and equals the `balanceAfter` of its latest row (by `createdAt`, then `id`), or 0 with no rows |
| `credit-balance` | for every `CreditBalance`: `balance = Σ CreditEntry.amountDelta` over the same `(counterpartyId, currency, direction)` |
| `stock-level` | for every `StockLevel`: `quantity = Σ StockMovement.qtyDelta` over the same `(productId, warehouseId)`; and no `(product, warehouse)` has movements but no `StockLevel` row |

- [ ] **Step 1: Write the failing tests** in `tests/reconcile/checks.test.ts`, using `resetDb` and the fixtures in `tests/helpers/fixtures.ts` / `tests/helpers/invoice-flow.ts` to create real data through the services:
  - `empty database passes every check`: `runChecks(prisma)` → every `ok === true`.
  - `a full sale and purchase flow passes`: run one purchase (order → vendor invoice → receive → pay) and one sale (order → invoice → deliver → pay) with the helpers, then every `ok === true`.
  - `bank balance off by one cent fails`: after the flow, `UPDATE "BankAccount" SET balance = balance + 0.01` on one account → `bank-balance` fails with exactly one failure whose `accountId` is that account; the other two checks pass.
  - `credit balance drift fails`: same pattern on one `CreditBalance` row → only `credit-balance` fails.
  - `stock level drift fails`: same on one `StockLevel` → only `stock-level` fails.
  - `movements without a stock level fail`: delete one `StockLevel` row that has movements → `stock-level` fails naming that product and warehouse.

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm test tests/reconcile/checks.test.ts`
Expected: FAIL, cannot resolve `@/lib/reconcile/run`.

- [ ] **Step 3: Implement** `types.ts`, the three checks in `checks.ts` (`db.$queryRaw`, casting figures to `text` in SQL), and `runChecks` (runs each check, catches nothing: a check that throws is a bug, not a failure).

- [ ] **Step 4: Run the tests**

Run: `pnpm test tests/reconcile/checks.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Implement the CLI `prisma/reconcile.ts`**

Builds its own `PrismaClient` from `process.env.DATABASE_URL` (as `prisma/backfill-dupe-keys.ts` does), prints the database name, then one line per check (`PASS bank-balance` / `FAIL bank-balance (3)`) followed by up to 20 failure rows each as a table; exits 1 when any check fails, 0 otherwise.

- [ ] **Step 6: Run it against staging and record the result**

Run: `DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5433/makhzan_staging pnpm db:reconcile`
Expected: it runs to the end. Production may genuinely fail a check: that is a finding, not a harness bug. Paste the summary lines (no customer data) into the commit message body, and if anything fails, list it for the user before Phase 1 begins.

- [ ] **Step 7: Commit**

```bash
git add lib/reconcile prisma/reconcile.ts package.json tests/reconcile
git commit -m "feat(reconcile): ledger reconciliation harness and CLI"
```

---

### Task 3: Split the invoices service by flow

**Files:**
- Delete: `modules/invoices/service.ts`
- Create: `modules/invoices/service/` with `index.ts`, `internal.ts`, `shared.ts`, `options.ts`, `orders.ts`, `invoice-reads.ts`, `sales.ts`, `purchases.ts`, `landed-costs.ts`, `returns.ts`, `stock-docs.ts`, `summaries.ts`
- Test: `tests/invoices/service-surface.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `@/modules/invoices/service` and `./service` / `../service` resolve to `service/index.ts` and export exactly the same runtime names and types as today. Later phases add posting calls inside `sales.ts`, `purchases.ts`, `landed-costs.ts` and `returns.ts`.

Where each part of today's file goes (line numbers are today's `service.ts`):

| New file | Today's lines | Contents |
|---|---|---|
| `shared.ts` | 1–361 | `InvoiceError`, sortable constants, `grossBeforeDocDiscount`, `docDiscountAmountOf` (public) |
| `internal.ts` | 136–330 and any helper another new file calls | `ZERO`, `ONE`, `HUNDRED`, `dec`, `money`, `documentRates`, `paymentRates`, `paymentFx`, `baseTotals`, `soleLineByProduct`, `lineAmounts`, `orderInclude`, `invoiceInclude`, `lockInvoice`, `refreshSettledStatus`, `validateInvoiceTx`, `deliverInvoiceTx`, `registerPaymentTx`, `giveDiscountTx`, `landedRateOf`, … (whatever `tsc` shows is shared) |
| `options.ts` | 362–847 | availability, form options and searches, price history, open invoices |
| `orders.ts` | 848–1122, 1719–1853 | order lists, views, `getOrder`, create/update/confirm/cancel |
| `invoice-reads.ts` | 1123–1718 | invoice lists, views, details, product lines, `landedRatesFor`, invoice print |
| `sales.ts` | 1854–2846 | invoice from order, validation, delivery, counter sale and refund, payment, late discounts |
| `purchases.ts` | 2847–3182, 3921–4242 | vendor options, purchase orders, invoice from PO, receivables, receiving, vendor validation, `payVendor` |
| `landed-costs.ts` | 3183–3920 | landed costs, their payments, lists and details |
| `returns.ts` | 4243–5290 | credit notes, returns, refunds |
| `stock-docs.ts` | 5291–5656 | receipts, deliveries, stock document print |
| `summaries.ts` | 5657–end | refs, open-invoice and order summaries, aging, overdue, party documents, order print |

Rules: `index.ts` is `export * from` every file except `internal.ts`. A function that is private today stays out of the public surface: if two new files need it, it goes in `internal.ts`, never in a public file. Each new file starts with `import "server-only";`. Code moves verbatim; only imports change. No file imports `./index`.

- [ ] **Step 1: Write the surface test against today's file**

`tests/invoices/service-surface.test.ts`: `import * as svc from "@/modules/invoices/service"`, then `expect(Object.keys(svc).sort()).toEqual([...])` with the literal sorted list of today's runtime exports, and `expect(typeof svc.validateInvoice).toBe("function")` for each function name in the list (loop). Generate the list once by running the import in the test runner and pasting the output in as a literal.

- [ ] **Step 2: Run it to verify it passes on today's file**

Run: `pnpm test tests/invoices/service-surface.test.ts`
Expected: PASS. (This test guards the refactor, so it must pass before and after.)

- [ ] **Step 3: Move the code** into the folder per the table and rules above, delete `service.ts`.

- [ ] **Step 4: Type-check**

Run: `pnpm exec tsc --noEmit`
Expected: no errors, with no edits outside `modules/invoices/service/` (if an importer needs changing, the surface changed: fix the barrel instead).

- [ ] **Step 5: Run the whole suite**

Run: `pnpm test`
Expected: same pass count as before the move, surface test included.

- [ ] **Step 6: Run the app on staging and exercise each flow once**: create and validate a sale invoice, register a payment, open a purchase order, open a landed cost, open a return. Expected: no runtime error (this is what catches init-order `undefined`s the tests miss).

- [ ] **Step 7: Lint, update graph, commit**

Run: `pnpm lint` (expected: no new warnings), then `graphify update .`

```bash
git add -A modules/invoices tests/invoices/service-surface.test.ts graphify-out
git commit -m "refactor(invoices): split the service by flow, same public surface"
```

---

### Task 4: Docs match the code

**Files:**
- Modify: `docs/architecture.md` (opening status line; §15 purchase flow)
- Modify: `docs/how-it-works/README.md` (note that the books chapters arrive with Phases 1–4)

- [ ] **Step 1: Fix the status line**: replace "Status: **draft / pre-implementation.** … before feature code is written." with a line saying the document records the implemented architecture and the decisions behind it, kept current as decisions change.

- [ ] **Step 2: Fix §15**: the purchase flow line becomes `Purchase Order → Vendor Invoice → (Landed costs) → Goods Receipt → Payment`, with one sentence: receiving needs a validated vendor invoice (`RECEIPT_NEEDS_INVOICE`) so landed costs can be entered before the goods are costed. Add a pointer to the books spec as the plan for double entry.

- [ ] **Step 3: Check nothing else in §13–§20 contradicts the code on the points this phase touched** (service file paths now under `modules/invoices/service/`); fix any paths found.

- [ ] **Step 4: Commit**

```bash
git add docs/architecture.md docs/how-it-works/README.md
git commit -m "docs: architecture matches the code (status, purchase flow, service paths)"
```

---

## Done when

- Staging restores from the production dump, reproducibly, and the app runs on it.
- `pnpm db:reconcile` runs against staging and its result has been reported to the user.
- `modules/invoices/service/` has replaced the 6,051-line file, with the suite, `tsc` and lint green and the public surface unchanged.
- Architecture docs match the code.

# Books Phase 2d: Shadow posting, history replay and the nightly check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every business action posts its journal entry in shadow, history is replayed through the same rules, and a nightly check proves the journal agrees with bank balances, party balances and stock.

**Architecture:** One function, `postSource(tx, sourceType, sourceId)`, loads a source's stored rows into its rule's facts, runs the rule and posts the entry with `postRule`. Services call it at the end of their own transaction, inside a savepoint (`lib/ledger/shadow.ts`), so a failure rolls back only the journal write and leaves a `JournalFailure` row. The replay walks every past source in time order and calls the same function; the nightly check reads the journal back and compares it with the ledgers the app already keeps.

**Tech Stack:** TypeScript, `Prisma.Decimal`, Prisma 7, PostgreSQL 17, Vitest against `makhzan_test`, `tsx --conditions=react-server` for scripts.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`, "Phase 2: The journal": **Shadow mode**, **History replay**, **Nightly check**. Built on 2c (`docs/superpowers/plans/2026-12-05-books-phase-2c-money-rules.md`, branch `feat/books-phase-2c-money-rules`) and 2b (`docs/superpowers/plans/2026-12-02-books-phase-2b-posting-rules.md`). Their Decisions tables give each rule's `sourceType`/`sourceId` and entry date; the loaders here read exactly those.

## Decisions

Items marked *(user)* were answered by the user on 2026-12-05. Everything else is a ruling made in this plan, open to change at review.

1. ***(user)* Old rows with no dollar value are filled in, not skipped.** The loaders fill them while building facts; no stored column is written, so no report changes.
   - **Stock with no USD cost** (imported opening stock, stock corrections from before 2b, manual stock-ins with no typed cost): valued at the product's USD average cost at that moment. In the replay that is the Phase 1b replay's running average at the movement (`avgUsdBefore`, Task 4); live it is `Product.costPriceUsd`. These are the figures the later sales of that stock were costed at, so the `stock` account nets to the right value per product. Still no figure: `MISSING_COST`.
   - **Rows from before the first USD rate was entered** (non-USD rows whose `usdRate` is null): measured at the **first USD cash rate ever entered** (earliest `effectiveFrom`, not corrected). USD figures are recomputed from the row's `*Base` columns as `lib/measure.ts` does (`toUsd`).
   - **An expense payment with no `settledAmount`** (1a could not read it back): `|amountDelta|`, since an expense is always paid from an account in its own currency.
   - Every fill is reported: live as a line in the post's result (ignored), in the replay as a table of filled rows by kind.
2. ***(user)* An admin badge on the dashboard now.** Users with `settings:manage` see "Books check: passed" or "Books check: N problems", N = failing rows in the last nightly run plus unresolved `JournalFailure` rows. Nobody else sees anything. No email.
3. **Journal mode: OFF, SHADOW, LIVE; default OFF.** `AppSettings.journalMode`. OFF posts nothing, so merging and deploying 2d change nothing until the replay has passed on staging and someone switches it to SHADOW. SHADOW: savepoint, failures recorded, the action commits. LIVE (Phase 4): no savepoint, a failure aborts the action. A closed-period refusal aborts in every mode (`JournalError` `PERIOD_CLOSED` or a Postgres error whose message contains `JOURNAL_PERIOD_CLOSED`). No screen sets the mode in 2d; the runbook gives the SQL.
4. **One backbone.** `postSource` is the only way a source gets posted, live or in the replay. Loaders read rows only, never journal balances. "Before" figures (`settledBefore`, `repaidBefore`, `refundedBefore`, `paidBefore`) count the source's siblings with `(createdAt, id)` below the current row's. `transitLeftUsd` is computed from rows (Decision 9). Replay order therefore cannot change a figure.
5. **Failures.** New table `JournalFailure` (`sourceType`, `sourceId`, `action` POST | REVERSE | REPOST, `code`, `message`, `createdAt`, `resolvedAt`, `resolvedById` = the entry that later posted). A later successful post or reverse of the same source resolves every open failure for it. Phase 3's month close reads "unresolved".
6. **Rows worth nothing are skipped, not failed.** A rule entry with no lines (zero gross payslip, a sub-cent row) posts nothing and records nothing.
7. **Sub-cent shares keep their line.** In `lib/ledger/rules/lines.ts`, `debit`/`credit` given `usd` that rounds to 0.00 with a non-zero held `amount` emit the line at 0.01 USD, and the rule that built it adds the opposite cent to `rounding`. Implemented once: a helper `keepCents(lines)` at the end of each rule that emits a single balancing `rounding` line for the cents it added. This closes the gaps "landed-cost slice rounds to 0.00", "tiny refund instalment" and "party share under half a cent". USD-only residues with nothing held (the "cent in receivables" gap) are left to Phase 3's revaluation; the check compares held amounts, so they do not fail it.
8. **Undo and edit paths** (2c Decision 10, 2b Decisions 10 and 3):
   | Action | Journal |
   |---|---|
   | `undoDiscount` | `unpostSource("INVOICE_DISCOUNT", id)`: `reverseJournal` on the active entry, dated the undo |
   | `updateLandedCost` | `repostSource("LANDED_COST", id)`: reverse, then `postSource` |
   | `deleteLandedCost` | `unpostSource` before the row is deleted |
   | `updateExpense` (unpaid only) | `repostSource("EXPENSE", id)`, the reversal dated the old expense date |
   | `deleteExpense` | `unpostSource("EXPENSE", id)`, dated the old expense date, before delete |
   | `reverseTransfer` | `unpostSource("BANK_TRANSFER", originalId)`, dated the reversal's `valueDate`; the reversal transfer itself posts nothing |
   | `reverseLoan` | `unpostSource("LOAN", loanId)`, dated the reversal credit entry's `valueDate` |
   | `reverseManualTransaction` | `postSource("MANUAL_CASH", reversalTxnId)`: the rule runs on the reversal's own rows with the original row's rates |
   | `reverseCreditEntry` (no cash) | `postSource("PARTY_ENTRY", reversalEntryId)` with both crossed rows (Decision 10) |
   | `discardCreditNote`, draft edits | nothing (drafts never post) |
9. **Goods in transit at the last receipt.** `transitLeftUsd` = the vendor invoice's goods share (`splitPurchaseSubtotal`) + Σ the order's invoice's landed-cost lines' `amountUsd` − Σ `round(qty × unitCostUsd, 2)` over the order's other validated receipts with `(receivedAt, createdAt, id)` before this one. It is set only when this receipt brings every order line to fully received.
10. **The two rows of an undone party balance.** New nullable column `CreditEntry.pairedWithId` (unique, self-relation). `reverseCreditEntry` sets it on the second row it writes when an undo crosses sides. The `PARTY_ENTRY` loader for the row carrying `reversalOfId` includes its paired row; a paired row without `reversalOfId` is never a source of its own. **Old rows** (no column value): the loader looks for the MANUAL, cash-less row on the other side with the same party, currency, type and `valueDate`, created in the same second, whose amount is the original's amount less the linked row's. No match: `INVALID_FACTS` "unpaired crossed reversal", which the replay lists.
11. **Rate corrections repost.** `correctExchangeRate` collects the invoices, discounts and payment cash rows whose stored USD figures it changed and, for each, `repostSource` (`INVOICE` or `CREDIT_NOTE`, `INVOICE_DISCOUNT`, `PAYMENT` by `cashTxnId`, one entry per cash row). The reversal and the new entry keep the original's date while its month is open; Phase 3 decides closed months.
12. **Opening rows are booked one by one.** *Changes the spec*, which says one OPENING entry against opening balances. The 2b/2c rules already book each `OPENING` cash row (`MANUAL_CASH`), each `OPENING` credit entry (`PARTY_ENTRY`) and each `INITIAL` movement (`STOCK_MOVEMENT`) on its own, against `openingBalances`, so they can be undone one by one. The `openingBalances` account carries the same total either way.
13. **Imported opening stock is a source.** `lib/import/commit.ts` writes `INITIAL` movements with no `sourceType`; the `STOCK_MOVEMENT` loader accepts `sourceType` null or `MANUAL`. The import switches `createMany` to `createManyAndReturn({ select: { id: true } })` and posts each movement.
14. **Old salary cash rows and old expense-on-credit rows.** `SALARY` cash rows with no `SalaryPayment` behind them: new source `OLD_SALARY_CASH` (AccountTransaction.id), Dr `salaries` / Cr cash at the row's USD. `ACCRUED` credit rows with `sourceType` `EXPENSE`: new source `OLD_EXPENSE_CREDIT` (CreditEntry.id), Dr the expense's category (`Expense.categoryId` via `sourceId`, else `debtAdjustments`) / Cr the party line. Both exist only for the replay; the dry run prints their counts. If the counts are zero on the production copy they cost nothing.
15. **The nightly check** (`lib/reconcile/journal.ts`, added to `db:reconcile` as `JOURNAL_CHECKS`):
    - `journal-cash`: each cash account's Σ held amount (debit +, credit −) = `BankAccount.balance`.
    - `journal-parties`: per party and currency, RECEIVABLE group (`receivables` + `loansGiven`) Σ held = `CreditBalance` RECEIVABLE; PAYABLE group (`payables` + `customerCredit` + `loansTaken`) = PAYABLE (2c Decision 9). Lines in another currency than the party balance's never mix: grouped by `currency`.
    - `journal-stock`: per product, `stock` Σ USD = Σ over its movements of the value the rule booked (`round(|qty| × unitCostUsd, 2)` signed, using the same fill as the loader), not quantity × average.
    - `journal-transit`: per vendor invoice, goods share + landed costs − received = what the receipts left; in total, `goodsInTransit` USD = Σ over validated vendor invoices not yet fully received of that figure.
    - `journal-to-pay`: `expensesToPay` per currency = Σ(`amount − paidAmount`) of expenses; `salariesToPay` per employee and currency = Σ(`grossSalary − paidAmount − advanceDeducted`); `salaryAdvances` per employee = advances outstanding; `landedCostsToPay` per currency = Σ(line `amount − paidAmount`). All by held amount.
    - `journal-coverage`: every source the replay would post (the source list of Task 7) has an active entry or an unresolved `JournalFailure`. A missing post must not look like a balance difference.
    - Tolerance: none. Held amounts are exact by Decision 7.
16. **Scheduling and the badge.** `pnpm db:reconcile --journal --record` runs only the journal checks and writes a `JournalCheckRun` row (`ranAt`, `ok`, `failureCount`, `summary` JSON of per-check counts). The host cron runs it at 03:00 Africa/Tripoli, after the 02:00 backup (runbook §1.4 gets the line). It is skipped while `journalMode` is OFF (it records nothing). The badge reads the newest run.
17. **The replay** (`lib/ledger/replay.ts`, `prisma/replay-journal.ts`, `pnpm db:replay:journal`):
    - Dry run by default: one transaction (timeout 30 min), every source posted, the journal checks run on the uncommitted result, everything rolled back. `--apply` commits only if every journal check passes.
    - Runs with journal mode forced to SHADOW semantics inside its transaction (failures recorded, not thrown) regardless of the stored mode, and never changes the stored mode.
    - Rerunnable: a source with an active entry is skipped; a source with an unresolved failure is retried.
    - Order: by entry date, then the source's `createdAt`, then source kind order (the tables in 2b/2c), then id.
    - Prints: per source kind, posted / skipped (already posted) / worth nothing / failed by code; the filled rows (Decision 1); counts of `OLD_SALARY_CASH`, `OLD_EXPENSE_CREDIT`, unpaired crossed reversals, landed-cost slices that needed a kept cent; the journal check results.
    - Scripts run as `tsx --conditions=react-server` (verified 2026-12-05: `lib/ledger/post` imports `server-only` through `getSettings` and `nextRef`, and loads under that condition).

**Sources** (what `postSource` accepts, with each loader's file):

| sourceType | sourceId | Loader file | Rule |
|---|---|---|---|
| `INVOICE` | Invoice.id (SALE or PURCHASE, not a credit note) | `load/selling.ts`, `load/buying.ts` | `issueSaleInvoice` / `validateVendorInvoice` |
| `DELIVERY` | Delivery.id | `load/selling.ts` | `deliverSale` |
| `PAYMENT` | AccountTransaction.id | `load/selling.ts` | `invoicePayment` |
| `INVOICE_DISCOUNT` | InvoiceDiscount.id | `load/selling.ts` | `giveDiscount` |
| `CREDIT_NOTE` | Invoice.id (the note) | `load/selling.ts` | `creditNote` |
| `CREDIT_NOTE_REFUND` | AccountTransaction.id | `load/selling.ts` | `creditNoteRefund` |
| `RECEIPT` | Receipt.id | `load/buying.ts` | `receiveGoods` |
| `LANDED_COST` | LandedCost.id | `load/buying.ts` | `enterLandedCost` |
| `LANDED_COST_PAYMENT` | LandedCostPayment.id | `load/buying.ts` | `landedCostPayment` |
| `STOCK_MOVEMENT` | StockMovement.id (MANUAL or null source) | `load/buying.ts` | `manualStockMovement` |
| `EXPENSE`, `EXPENSE_PAYMENT`, `PAYSLIP`, `SALARY_PAYMENT`, `SALARY_ADVANCE`, `ADVANCE_REPAYMENT`, `LOAN`, `LOAN_REPAYMENT`, `BANK_TRANSFER`, `MANUAL_CASH`, `PARTY_ENTRY`, `PARTY_SETTLEMENT` | as in 2c's table | `load/money.ts` | 2c rules |
| `OLD_SALARY_CASH`, `OLD_EXPENSE_CREDIT` | Decision 14 | `load/money.ts` | `oldSalaryCash`, `oldExpenseCredit` (new, `rules/old.ts`) |

## Global Constraints

- Money is `Prisma.Decimal` end to end. No `Number()` on an amount. Round with `cents`.
- Rules stay pure. Loaders take a `LedgerDb`-shaped client (`Prisma.TransactionClient`) and import nothing that pulls in `enforce`, the session or React.
- No visible change except the admin badge. Journal mode defaults to OFF.
- Never run migrations, seeds or psql against the database in `.env` (a production copy). Migration SQL is hand-written; `pnpm test` applies it to `makhzan_test`. Run `npx prisma generate` after schema changes.
- Run the suite as `TZ=UTC pnpm test`. TDD: see each new test fail first. `pnpm tsc --noEmit` and `pnpm lint` (0 errors) before the final commit.
- Tests that need posting set `journalMode` to SHADOW in their setup; the rest of the suite runs with OFF and must not change.
- After code changes run `graphify update .`. Never commit `graphify-out`. Push, merge and deploy nothing.

## Review Focus

1. **A rule that throws inside a business action.** The sale must commit and a `JournalFailure` must exist. (Task 1, "a failing post leaves the action committed and a failure row".)
2. **A trigger-level refusal** (unbalanced lines reaching Postgres) must not poison the transaction. (Task 1, "a database refusal rolls back to the savepoint".)
3. **A closed month** must abort the action in SHADOW. (Task 1, "a closed period aborts the action".)
4. **Replay equals live.** A scenario posted live and the same rows replayed into an empty journal give the same lines. (Task 7, "replay reproduces live posting".)
5. **A counter sale paid by transfer, then fully refunded,** end to end through the services: the check passes and `bankRateDifference` nets to zero. (Task 5, "a counter sale and its refund post and reconcile".)

---

### Task 1: Journal mode, failures, savepoint and `postSource`

**Files:**
- Create: `prisma/migrations/20261206100000_journal_shadow/migration.sql`
- Modify: `prisma/schema/settings.prisma` (`JournalMode` enum, `AppSettings.journalMode`), `prisma/schema/ledger.prisma` (`JournalFailure`, `JournalCheckRun`), `prisma/schema/banking.prisma` (`CreditEntry.pairedWithId`)
- Create: `lib/ledger/source.ts`, `lib/ledger/shadow.ts`, `lib/ledger/load/index.ts`
- Test: `tests/ledger/shadow.test.ts`

**Interfaces:**
- Produces, in `source.ts`:
  ```ts
  export type SourceType = JournalSource | "PAYSLIP" | "EXPENSE" | "DELIVERY" | "RECEIPT" | "LANDED_COST" | "STOCK_MOVEMENT" | "OLD_SALARY_CASH" | "OLD_EXPENSE_CREDIT";
  export type Fill = { kind: string; id: string; what: string };
  export type Loaded = { entry: RuleEntry; fills: Fill[] };
  export type Loader = (tx: Prisma.TransactionClient, id: string, ctx: LoadCtx) => Promise<Loaded>;
  export type LoadCtx = { firstUsdRate: () => Promise<Prisma.Decimal | null>; avgUsdBefore?: (movementId: string) => Prisma.Decimal | null | undefined };
  ```
- Produces, in `shadow.ts`:
  ```ts
  export type PostOpts = { createdById?: string | null; force?: "SHADOW" };
  export async function postSource(tx, sourceType: SourceType, sourceId: string, opts?: PostOpts): Promise<{ status: "OFF" | "POSTED" | "EMPTY" | "FAILED"; entryId?: string; fills?: Fill[] }>;
  export async function unpostSource(tx, sourceType: SourceType, sourceId: string, args: { date: Date; reason: string } & PostOpts): Promise<...same>;
  export async function repostSource(tx, sourceType, sourceId, args: { date: Date; reason: string } & PostOpts): Promise<...same>;
  export function isPeriodClosed(e: unknown): boolean;
  ```
  `LOADERS: Record<SourceType, Loader>` in `load/index.ts` (filled by Tasks 3–4; Task 1 registers a stub map so tests can inject a loader through `__setLoaderForTest`).

- [ ] **Step 1: Write the failing tests** in `tests/ledger/shadow.test.ts` (each sets `journalMode` and uses a test loader):
  - `"OFF posts nothing"`: status `OFF`, no entry, no failure.
  - `"a successful post writes the entry and resolves old failures"`: one open failure for the source beforehand; after, an entry with the source exists and the failure has `resolvedAt` and `resolvedById`.
  - `"a failing post leaves the action committed and a failure row"`: inside `prisma.$transaction`, create an expense category, then `postSource` with a loader that throws `RuleError("MISSING_USD")`; after commit the category exists and one `JournalFailure` has code `MISSING_USD`, action `POST`.
  - `"a database refusal rolls back to the savepoint"`: loader returns lines whose posting hits the period-mismatch trigger (insert via a loader that calls `tx.$executeRawUnsafe` with a bad statement); a write after `postSource` in the same transaction still succeeds and commits.
  - `"a closed period aborts the action"`: close the entry's period in `AccountingPeriod`; the transaction rejects with `PERIOD_CLOSED` and the category is not there.
  - `"an entry with no lines is skipped"`: status `EMPTY`, no failure.
  - `"unpost reverses the active entry; repost reverses then posts"`.
- [ ] **Step 2:** `pnpm vitest run tests/ledger/shadow.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Migration.** Enum `JournalMode` (OFF, SHADOW, LIVE); `AppSettings.journalMode JournalMode NOT NULL DEFAULT 'OFF'`; `JournalFailure` (indexes on `(sourceType, sourceId)` and `resolvedAt`); `JournalCheckRun`; `CreditEntry.pairedWithId TEXT UNIQUE REFERENCES "CreditEntry"(id) ON DELETE SET NULL`. Match the schema, `npx prisma generate`.
- [ ] **Step 4: Implement.** Mode read with `tx.appSettings.findFirst({ select: { journalMode: true } })`. SHADOW: `SAVEPOINT journal_post`; load, rule, `postRule`; `RELEASE`. On error: if `isPeriodClosed`, rethrow; else `ROLLBACK TO SAVEPOINT journal_post`, `RELEASE`, write the failure (code = `RuleError`/`JournalError`/`LedgerError` code, else `ERROR`; message cut to 500 chars), return `FAILED`. LIVE: no savepoint, errors propagate. A thrown error before the savepoint opens cannot happen: open it first.
- [ ] **Step 5:** run the file, then `TZ=UTC pnpm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(ledger): journal mode, failures and shadow postSource`.

---

### Task 2: Kept cents and the old-row rules

**Files:**
- Modify: `lib/ledger/rules/lines.ts` (`keepCents`), every rule file's return (wrap `lines` in `keepCents`)
- Create: `lib/ledger/rules/old.ts`
- Test: `tests/ledger/rules/lines.test.ts`, `tests/ledger/rules/old.test.ts`, and one case each in `returns.test.ts`, `purchases.test.ts`, `cash.test.ts`

**Interfaces:**
- `keepCents(lines: RuleLine[]): RuleLine[]`: any line with `usd` 0.00 and `amount > 0` becomes 0.01; one `rounding` line (USD, held as USD) balances the cents added. `debit`/`credit` stop dropping a line whose `usd` rounds to zero when its held amount is non-zero (they return it with `usd` 0 for `keepCents` to raise). Lines with both zero still vanish.
- `oldSalaryCash(f: { cashTxnId; date; bankAccountId; currency; amountDelta; exchangeRate; usdRate; amountDeltaUsd }): RuleEntry` (sourceType `OLD_SALARY_CASH`).
- `oldExpenseCredit(f: { creditEntryId; date; categoryId: string | null; move: PartyMove; currency; exchangeRate; usdRate }): RuleEntry` (sourceType `OLD_EXPENSE_CREDIT`).

- [ ] **Step 1: Failing tests:** `"a held amount never loses its line"` (a 0.03 LYD refund instalment at 7 gives a `customerCredit` line of 0.01 and a `rounding` line); the 2c gap case (500 LYD receipt against a 0.02 LYD debt keeps a `receivables` line holding 0.02); a landed-cost slice whose share rounds to 0.00; `oldSalaryCash` books Dr `salaries` / Cr cash; `oldExpenseCredit` with and without a category. Every existing rule test must still pass unchanged.
- [ ] **Step 2–4:** run (FAIL), implement, run `TZ=UTC pnpm test` (PASS).
- [ ] **Step 5: Commit** `feat(ledger): keep a cent for every held amount; old salary and expense rules`.

---

### Task 3: Loaders for money rows

**Files:**
- Create: `lib/ledger/load/money.ts`, `lib/ledger/load/fill.ts`
- Modify: `lib/ledger/load/index.ts`
- Test: `tests/ledger/load/money.test.ts`

**Interfaces:**
- `fill.ts`: `firstUsdRate(tx): Promise<Prisma.Decimal | null>`; `measured(row: { currency; exchangeRate; usdRate; base: Decimal; usd: Decimal | null }, ctx, fills, kind, id): { usdRate: Decimal | null; usd: Decimal | null }` returns the stored pair, or for a non-USD row with null `usdRate` the first rate and `toUsd(base, rate)`, recording a `Fill`.
- One loader per 2c source plus the two old sources, registered in `LOADERS`. Each loader reads exactly the columns the facts' JSDoc names. Notes:
  - `PARTY_ENTRY`: the row and, per Decision 10, its paired row; rates from the `reversalOf` row when `reversalOfId` is set.
  - `MANUAL_CASH`: on a reversal (`reversalOfId`), rates from the reversed row; `credits` = credit entries with this `cashTxnId`.
  - `PAYMENT`-like ordering for `settledBefore`, `repaidBefore`: siblings with `(createdAt, id)` below.
  - `PAYSLIP`: `createdPeriod = periodOf(createdAt, timezone)` with the timezone read from `AppSettings` through `tx`.

- [ ] **Step 1: Failing tests,** one per source, each building rows with the services or direct `prisma` writes, then `LOADERS[x](prisma, id, ctx)` and asserting the facts reach the rule (check `sourceType`, `sourceId`, date and the key USD lines), plus: `"a row from before the first rate is measured at the first rate and reported"`; `"an expense payment with no settledAmount settles its cash amount"`; `"an old crossed reversal is paired by matching"`; `"an unmatched crossed reversal is INVALID_FACTS"`; `"a reversal of a manual cash row uses the original's rates"`.
- [ ] **Step 2–4:** run (FAIL), implement, run file then `TZ=UTC pnpm test` (PASS).
- [ ] **Step 5: Commit** `feat(ledger): fact loaders for money, salary, loan, transfer and party rows`.

---

### Task 4: Loaders for selling, buying and stock

**Files:**
- Create: `lib/ledger/load/selling.ts`, `lib/ledger/load/buying.ts`
- Modify: `lib/ledger/load/index.ts`, `lib/cost-usd.ts` (`avgUsdBefore`)
- Test: `tests/ledger/load/selling.test.ts`, `tests/ledger/load/buying.test.ts`

**Interfaces:**
- `lib/cost-usd.ts`: `avgUsdBefore(events: CostEvent[]): Map<string /* movementId */, D | null>`: the running average just before each movement event, from the same sort as `replayCostUsd`.
- Loaders per the Sources table. Notes:
  - `INVOICE` dispatches on `direction`; a credit note id is `INVALID_FACTS` there (it is `CREDIT_NOTE`).
  - `PAYMENT`: all allocations of the cash row; `CREDIT_NOTE_REFUND`: the note found through the cash row's `sourceId`; `refundedBefore` from earlier refund cash rows of the note.
  - `CREDIT_NOTE`: `stockLines` from its return movements (`sourceType` `CREDIT_NOTE`, `sourceId` the note).
  - `RECEIPT`: `transitLeftUsd` per Decision 9.
  - `LANDED_COST_PAYMENT`: `bookedUsd = landedShareUsd(...)` with `paidBefore` from earlier payments of the same line; `paidFrom` from `cashTxnId` or `creditEntryId`.
  - `STOCK_MOVEMENT`: sourceType `MANUAL` or null; null `unitCostUsd` filled from `ctx.avgUsdBefore` when given, else `Product.costPriceUsd` (Decision 1).
  - Filled USD for rows before the first rate, as in Task 3.

- [ ] **Step 1: Failing tests,** one per source through the real services (sale → issue, deliver, pay, discount, credit note, refund; purchase → validate, receive twice where the second completes the order, landed cost, landed cost payment by cash and by vendor; manual stock-in, adjustment, import-style INITIAL with no source and no cost). Plus `"the last receipt carries what is left in transit"`, `"a cost-less imported movement takes the product cost and is reported"`, `"avgUsdBefore matches the average the sale was costed at"`.
- [ ] **Step 2–4:** run (FAIL), implement, run file then `TZ=UTC pnpm test` (PASS).
- [ ] **Step 5: Commit** `feat(ledger): fact loaders for sales, purchases and stock`.

---

### Task 5: Live posting in the invoice and warehouse services

**Files:**
- Modify: `modules/invoices/service/sales.ts` (`validateInvoice`, `deliverInvoice`, `sellAtCounter`, `registerPayment`, `giveDiscount`, `undoDiscount`), `purchases.ts` (`receivePurchaseOrder`, `validateVendorInvoice`, `payVendor`), `returns.ts` (`validateCreditNote`/its core, `createReturn`, `refundCreditNote`, `refundAtCounter` via its callees), `landed-costs.ts` (`createLandedCost`, `updateLandedCost`, `deleteLandedCost`, `payLandedCost`), `modules/warehouses/service.ts` (`receiveStock`, `adjustStock`), `lib/import/commit.ts` (Decision 13)
- Test: `tests/ledger/live/invoices.test.ts`, `tests/ledger/live/warehouses.test.ts`

Each call goes at the end of the existing transaction, after the business rows exist, passing the acting user as `createdById`. A shared core called by several entry points (e.g. the counter sale) posts once per source.

- [ ] **Step 1: Failing tests** with `journalMode` SHADOW: each action leaves exactly one active entry for its source and no failure; `"a counter sale and its refund post and reconcile"` (the journal checks from Task 8 are not there yet: assert `bankRateDifference` nets to zero and receivables/customer credit to zero); `"undoing a discount reverses its entry"`; `"editing a landed cost reposts it"`; `"deleting a landed cost reverses it"`; `"an import posts each opening movement"`; with mode OFF, `"nothing posts"`.
- [ ] **Step 2–4:** run (FAIL), implement, `TZ=UTC pnpm test` (PASS; the existing suite is unchanged since mode is OFF).
- [ ] **Step 5: Commit** `feat(books): post sales, purchases and stock in shadow`.

---

### Task 6: Live posting in banking and money, undo paths, rate corrections

**Files:**
- Modify: `modules/banking/service.ts` (expenses create/update/delete/pay, payslip, salary, advances, loans create/repay/reverse, transfers create/reverse), `modules/banking/manual.ts` (all five posting functions; `reverseCreditEntry` sets `pairedWithId`), `modules/banking/settlements.ts` (`createPartySettlement`), `modules/money/service.ts` (`correctExchangeRate`, Decision 11)
- Test: `tests/ledger/live/banking.test.ts`, `tests/ledger/live/rate-correction.test.ts`

- [ ] **Step 1: Failing tests** (SHADOW): one active entry per action; each row of Decision 8's table does what it says; `"a crossed undo of a party balance is one entry that cancels in USD"` (the 2c Review Focus 5 case through the services: nothing left in `openingBalances`); `"a cash-rate correction reposts the invoice, its discount and its payment"` (old entries reversed, new ones match the corrected figures).
- [ ] **Step 2–4:** run (FAIL), implement, `TZ=UTC pnpm test` (PASS).
- [ ] **Step 5: Commit** `feat(books): post money, salary, loan and party actions in shadow; undo paths and rate corrections`.

---

### Task 7: History replay

**Files:**
- Create: `lib/ledger/replay.ts`, `prisma/replay-journal.ts`
- Modify: `package.json` (`"db:replay:journal": "tsx --conditions=react-server prisma/replay-journal.ts"`)
- Test: `tests/ledger/replay.test.ts`

**Interfaces:**
- `listSources(tx): Promise<{ sourceType: SourceType; sourceId: string; date: Date; createdAt: Date }[]>`: every postable source per the Sources table, excluding drafts, reversal transfers, paired rows, and sources whose rows say "undone" (handled by `unpostSource` after the original is posted: a `REVERSED` loan, a reversed transfer, a cancelled discount). Undos are listed as their own steps (`{ undo: true, date }`) after their original.
- `replayJournal(prisma, { apply: boolean }): Promise<ReplayReport>` per Decision 17.

- [ ] **Step 1: Failing tests:** `"replay reproduces live posting"` (run a scenario with SHADOW on, snapshot the journal lines (account key, side, usd, amount, currency, tags) per source, purge the journal in the test's purge mode, replay, compare); `"replay skips posted sources and retries failures"`; `"a dry run leaves the journal empty"`; `"undone things replay as a post and a reversal"`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS). Then run the script against `makhzan_test` with `DATABASE_URL` from `.env.test` to see it start and print the report.
- [ ] **Step 5: Commit** `feat(ledger): history replay`.

---

### Task 8: Nightly check and admin badge

**Files:**
- Create: `lib/reconcile/journal.ts`, `modules/dashboard` widget file for the badge (follow the existing permission-gated widget pattern on the landing page)
- Modify: `lib/reconcile/checks.ts` (export `JOURNAL_CHECKS`, not in `CHECKS`), `prisma/reconcile.ts` (`--journal`, `--record`), the dashboard page, `messages` for the badge text (Arabic and English)
- Test: `tests/reconcile/journal.test.ts`, a badge render test if the dashboard has render tests

- [ ] **Step 1: Failing tests:** after a full SHADOW scenario every journal check passes; each check fails on a planted difference (a cash row written without posting, a credit entry without posting, a stock movement without posting, a failure row counts as covered); `"record writes a JournalCheckRun"`; the badge shows only for `settings:manage`.
- [ ] **Step 2–4:** run (FAIL), implement, `TZ=UTC pnpm test` (PASS).
- [ ] **Step 5: Commit** `feat(books): nightly journal check and admin badge`.

---

### Task 9: Docs and the release steps

**Files:**
- Modify: `docs/how-it-works/books.md` (shadow mode, failures, the badge, in the chapter's plain language), `docs/runbook.md` (§3.1 2d release: migrate, replay dry run, apply, set SHADOW by SQL, cron line; rollback = set OFF), `docs/gaps.md` (close the 2b/2c entries 2d settles; open entries for anything left), `docs/superpowers/handoff-2026-11-28-books.md` (2d built)

- [ ] **Step 1:** write the docs.
- [ ] **Step 2: Verify:** `TZ=UTC pnpm test`, `pnpm tsc --noEmit`, `pnpm lint`, `graphify update .`.
- [ ] **Step 3: Commit** `docs(books): 2d shadow posting, replay and nightly check`.

## Release notes (for the user, not the executor)

- One migration, `20261206100000_journal_shadow`. Journal mode starts OFF: deploying changes nothing.
- Order on staging, then production (after Phase 1 is back): backup, migrate, `pnpm db:replay:journal` (dry run), read the report, `--apply`, `pnpm db:reconcile --journal`, then `UPDATE "AppSettings" SET "journalMode" = 'SHADOW'`, then add the cron line.
- Rollback: set the mode back to OFF. The journal rows stay; they change no figure the business sees.

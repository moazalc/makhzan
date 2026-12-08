# Books Phase 3a: Reading the books Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People with the new `books:read` permission can read the journal: a list of entries, each entry's lines linked to its document, a ledger per account with a running balance, and a trial balance by month that prints and exports.

**Architecture:** Read-only server pages under a new **Books** module (`/books`). One query module, `modules/books/queries.ts`, reads `JournalEntry`/`JournalLine`/`LedgerAccount` directly: Prisma for lists and detail, raw SQL with window functions for running balances and the trial balance. The pages reuse the page template layer, `DataTable` (with URL filters), `StaticTable`, the print sheet (`PrintRoute` + `DocumentSheet`) and the export registry. There is no migration and no change to posting.

**Tech Stack:** Next.js App Router (server components), Prisma 7, PostgreSQL 17, `Prisma.Decimal`, Vitest against `makhzan_test`.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`, "Phase 3: Running the books": the **Journal screen** and **Trial balance** bullets. Built on Phase 2 (merged to master on 2026-12-07; 2d plan `docs/superpowers/plans/2026-12-05-books-phase-2d-shadow-replay.md`).

## Phase 3 split

*(user, 2026-12-07)* Phase 3 is split into four sub-phases, done in this order. Only 3a is planned here.

| Sub-phase | Ships | Database change |
|---|---|---|
| **3a: Reading the books** (this plan) | Journal list and entry, chart of accounts and per-account ledger, trial balance (print and export), `books:read` | None |
| 3b: Manual entries and owner money | Manual entries (`journal:manual`), approval above `manualEntryApprovalLimit` by another user (`journal:approve`), reject, Reverse; control accounts refused; owner capital and drawings as two new bank transaction types with their rule (2c Decision 12) | Yes |
| 3c: Month close and revaluation | `books:close`, checklist, lock, reopen with a reason; month-end revaluation reversed on the 1st; closed-month rules for rate corrections, undos and late discounts | Yes |
| 3d: Late landed costs | Remove `landedCostsLocked`; split a late cost between in transit, on hand and sold | Maybe |

**Carried forward for 3b to 3d.** These were found while planning 3a. They are not 3a's to solve, but no 3a design may block them:

- **3b, pending entries need a number.** `JournalEntry.number` is unique and required. Moving PENDING_APPROVAL to POSTED is an UPDATE: the balance trigger fires on UPDATE, and so does the period trigger, so a pending entry whose month has since closed can never be approved.
- **3b, REJECTED is not immutable.** The immutability trigger guards POSTED only (2a gap "Journal: known loose ends"). Decide whether REJECTED is final, and if it is, extend the trigger. The PENDING_APPROVAL → POSTED and REJECTED paths are untested.
- **3b, owner capital and drawings.** The new `AccountTxnType` values need a rule, a loader, a `CASH_SOURCES` entry (`lib/ledger/rules/coverage.ts` fails the build until one exists), a replay `listSources` entry, and a sweep of every switch and label over the enum (reports, exports, vouchers, i18n). No visible number may move.
- **3c, revaluation changes only USD.** `postJournal` refuses `amount <= 0`, and `journal-cash` sums held amounts. A revaluation line needs a deliberate answer, for example allowing held 0 for kind REVALUATION.
- **3c, revaluation scope.** Every non-USD held balance on a monetary account: cash, the party groups, `salaryAdvances` (gap "Phase 3's revaluation must include salary advances") and the to-pay accounts. Include groups whose held amount is 0 but whose USD is not: that is the "cent in receivables" residue the gaps doc leaves to revaluation.
- **3c, closed-month dates.** `repostIfPosted` and the undo paths (`deleteExpense`, `reverseLoan`, `updateExpense` and others) date reversals in the original month. Once that month is closed, the action aborts. One rule is needed: a reversal whose natural date falls in a closed month posts in the first open period, as the spec already says for late discounts ("Changes to earlier decisions").
- **3c, close order and mode.** Close months in order and reopen only the latest closed one, so that a rerun revaluation's reversal never lands in a closed month. Refuse close while the journal mode is OFF: nothing posts then and the nightly check is skipped. The checklist should also require that no PENDING_APPROVAL entry is left in the month.
- **3c, who reopens.** The spec says "an admin". Decide whether that means super admin or a new permission key.
- **3d, late landed costs** touch the 1b cost replay, `costPriceUsd`, `journal-stock` and `journal-transit`. They also remove a lock users can see.

## Decisions

Items marked *(user)* were answered by the user on 2026-12-07. Everything else is a ruling made in this plan, open to change at review.

1. ***(user)* New permission `books:read`** ("View the journal, account ledgers and trial balance"). It gates every page in this plan, the print page, and the three exports (each export also requires `data:export`, as every export does). The Administrator role gets it when `prisma/seed-rbac.ts` is re-run at release. Super admins bypass the check.
2. ***(user)* The trial balance is picked by whole months**, `from` and `to` as `YYYY-MM`, both inclusive. It filters on `JournalEntry.period`, never on dates. *Ruling:* the default is the first month of the current fiscal year (`AppSettings.fiscalYearStartMonth`, default 1 = January) to the current month, in the business timezone.
3. **Only POSTED entries count**, everywhere in 3a: lists, balances, the trial balance. A REVERSAL entry is a posted entry like any other, so it shows and counts. PENDING_APPROVAL and REJECTED (3b) show nowhere yet.
4. **A Books module in the nav**, `id: "books"`, Arabic "الدفاتر", English "Books", placed after Invoices and before Reports, `permission: "books:read"`, icon `BookOpen`. Pages: Journal `/books/journal`, Accounts `/books/accounts`, Trial balance `/books/trial-balance`. `/books` redirects to `/books/journal`.
5. **Balances show as an amount with a side.** A balance is debit − credit in USD. It shows as its absolute value followed by "مدين" / "Dr" when positive and "دائن" / "Cr" when negative; zero shows as `0.00` with no side. A held balance is Σ (debit line: +amount, credit line: −amount) in the line currency, and shows the same way. Trial-balance columns are split into debit and credit instead. One helper, `sideOf(d: Decimal): "DR" | "CR" | null`, in `modules/books/format.ts`.
6. **Journal list** (`/books/journal`): a `DataTable` of entries, default sort `date desc` and then `number desc`; sortable by `date` and `number`. Columns: number, date, kind, document (label plus link, Decision 9), reason, total USD (Σ `debitUsd`). Filters (`modules/books/filters.ts`): `date` (date-range, through `dateBounds` like every other list), `kind` (multi-select over `JournalKind`), `source` (multi-select over the source types present, Decision 9's table), `account` (select over accounts that have lines), `party` (select over third parties that appear on journal lines). Search uses `lib/search.ts` over `number`, `reason` and `sourceType`. Each row opens its entry.
7. **Entry page** (`/books/journal/[id]`): `PageHeader` with the number as title and the kind as badge. A `DetailGrid` shows the date, period, status, kind, document link, reason, created by, approved by, and links to the entry it reverses and the entry that reversed it. A `StaticTable` lists the lines in `id` order, with a totals row: account (code and name), debit USD, credit USD, held amount with currency, rate, then the tags (party, product, warehouse, bank account, employee), each linking to its own page. A missing id is `notFound()`.
8. **Accounts page** (`/books/accounts`): one `StaticTable` of every `LedgerAccount` that has at least one posted line, ordered by `code`, grouped by type (ASSET, LIABILITY, EQUITY, INCOME, EXPENSE). Columns: code, name, a control mark, currency, balance USD with side, and held balance with side (cash accounts only, where `LedgerAccount.currency` is set). Each row opens its ledger. Nothing posted at all: an empty state.
9. **Document links.** One resolver, `resolveEntrySources(rows)`, batched one query per source type, as `resolveMovementSources` does for stock movements. The resolved `{ label, href }` rides on each row (the export calls `load` per chunk, see the memory note on product detail tabs). An unknown or deleted source gives `{ label: sourceType, href: null }`, never an error. Targets:

   | sourceType (id) | Link |
   |---|---|
   | `INVOICE`, `CREDIT_NOTE` (Invoice.id) | SALE `/invoices/{id}`, PURCHASE `/invoices/purchases/{id}` |
   | `INVOICE_DISCOUNT` (InvoiceDiscount.id) | its invoice, as above |
   | `DELIVERY` (Delivery.id) | its invoice, as above |
   | `PAYMENT`, `CREDIT_NOTE_REFUND`, `MANUAL_CASH`, `OLD_SALARY_CASH`, `EXPENSE_PAYMENT` cash row (AccountTransaction.id) | `/banking/{accountId}`, labelled with the voucher number |
   | `RECEIPT` (Receipt.id) | `/invoices/purchases/receipts/{id}` |
   | `LANDED_COST` (LandedCost.id) | `/invoices/purchases/landed-costs/{id}` |
   | `LANDED_COST_PAYMENT` (LandedCostPayment.id) | its landed cost, as above |
   | `STOCK_MOVEMENT` (StockMovement.id) | `/products/{productId}?tab=movements` |
   | `EXPENSE` (Expense.id) | `/banking/expenses/{id}` |
   | `PAYSLIP` (Payslip.id), `SALARY_PAYMENT` (SalaryPayment.id) | `/banking/payslips/{payslipId}` |
   | `SALARY_ADVANCE`, `ADVANCE_REPAYMENT` | `/banking/employees/{employeeId}` |
   | `LOAN` (Loan.id), `LOAN_REPAYMENT` (CreditEntry.id) | `/banking/loans/{loanId}` |
   | `BANK_TRANSFER` (AccountTransfer.id) | `/banking/transfers/{id}` |
   | `PARTY_ENTRY`, `OLD_EXPENSE_CREDIT` (CreditEntry.id) | `/third-parties/{counterpartyId}` |
   | `PARTY_SETTLEMENT` (PartySettlement.id) | `/banking/settlements/{id}` |
   | none (manual entries in 3b) | no link |

   `EXPENSE_PAYMENT` is keyed by the AccountTransaction id (2c table), so it links to the bank account. The executor confirms each id column against the 2b/2c Decisions tables and the loaders in `lib/ledger/load/`; where a loader says otherwise, the loader wins.
10. **Account ledger** (`/books/accounts/[id]`): the account's posted lines, ordered by `(e.date, e.createdAt, e.number, l.id)` ascending, between `from` and `to` months (Decision 2's picker and default). The page starts with an **opening balance row**: every matching line with `period < from`. Each line shows date, entry number (link), document (Decision 9), party, held amount with currency, debit USD, credit USD, and the running USD balance with side. When the account has `currency` set, or a currency filter is applied, a running held balance in that currency is shown too. Filters: `party` and `currency`, both select. The running balance runs over exactly the filtered set (account, party, currency). It never runs over a searched subset, so the page has no search (the reason is in `modules/banking/running-balance.ts`). Paging uses `DataTable` page and pageSize; the running figure comes from one window query over the filtered set, as `runningBalances` does. The order is fixed, with no sort control. A missing account is `notFound()`.
11. **Trial balance** (`/books/trial-balance`). One row per account with any posted line up to `to`, plus Decision 12's line. Columns: code, name, opening Dr/Cr (`period < from`), movement Dr and movement Cr (`from ≤ period ≤ to`, gross sums of `debitUsd` and `creditUsd`), and closing Dr/Cr. For cash accounts, a closing held balance in the account's own currency is added. A totals row follows. Opening, movement and closing debit totals must equal their credit totals; if any pair differs, an `ErrorBanner` names it (impossible while the triggers hold, so it is a tripwire, not a feature). Each row links to `/books/accounts/{id}?from=&to=`. A `from` after `to` swaps them; a malformed month falls back to the default.
12. **Year end: a computed "Prior years' result" line.** There are no closing entries (spec). The year is the fiscal year (`fiscalYearStartMonth`; `fiscalYear` in `modules/settings/service.ts` already computes it), so with the default setting it is the calendar year. For INCOME and EXPENSE accounts, the opening counts only periods from the start of the fiscal year containing `from`. Everything earlier on those accounts is summed into one computed row, "نتائج السنوات السابقة" / "Prior years' result", shown under EQUITY with an opening balance only (credit side when profitable). It has no ledger link. A range that crosses a year end is allowed; its movement simply includes both years. Opening totals balance by construction.
13. **Print and export.** Trial balance print: `/(print)/books/trial-balance/print?from=&to=`, built like `app/(print)/reports/before-after/print/page.tsx` (`PrintRoute type="report"`, `DocumentSheet flow`, `DocumentHeader` with subtitle `"{from} – {to} · generated at"`). Exports through `lib/export/registry.ts`: `books-journal` (the journal list's own filters and query), `books-ledger` (`requireParam(raw, "accountId")` plus from/to/party/currency), `books-trial-balance` (from/to, every row plus the prior-years line). The endpoint calls `load` once per 1,000-row chunk, passing `params.page`/`pageSize` (`lib/export/types.ts`). So `books-ledger` puts the opening row only in the chunk where `params.page === 1`, and its running balance carries across chunks, because `getLedger` computes it over the whole filtered set before paging. `books-trial-balance` returns every row when `params.page === 1` and none for a later page; a trial balance has far fewer than 1,000 rows. Money exports as numbers with a currency column, per the export layer's rules.
14. **Journal mode note.** When `AppSettings.journalMode` is OFF, every Books page shows one info banner: "The journal is off: nothing is being posted yet." The banner is a component, `components/books/journal-mode-note.tsx`; `getSettings()` does not expose the mode, so it reads `prisma.appSettings.findUnique({ where: { id: "app" }, select: { journalMode: true } })`, as `modeOf` in `lib/ledger/shadow.ts` does.
15. **Month inputs.** No month filter type exists in `FilterDef`. A small client component, `components/books/month-range.tsx`, renders two `<input type="month">` controls and writes `?from=&to=` to the URL with `useTableUrl` (resetting the page to 1). The ledger and the trial balance share it. Parsing lives in one server-safe function, `parseMonthRange(raw, now, timezone)`, in `modules/books/period.ts`.
16. **One shared SQL fragment.** `HELD` moves from `lib/reconcile/journal.ts` to a new `lib/ledger/sql.ts` (`export const HELD_SQL`), and both the check and the books queries import it. The check's behaviour does not change.

## Global Constraints

- Read-only: no migration, no write to any table, no change under `lib/ledger/rules`, `lib/ledger/load` or `lib/ledger/shadow.ts`, and no change to an existing page except the nav registry.
- Money is `Prisma.Decimal` end to end; raw SQL `numeric` comes back as a string and is wrapped in `new Prisma.Decimal(...)`. No `Number()` on an amount.
- Arabic is the primary language; every label goes in both `lib/i18n/dictionaries/ar.ts` and `en.ts` under a new `books` block.
- Pages follow the page template layer (`Page`, `PageHeader`, `DetailGrid`, `StaticTable`, `DataTable`, `ErrorBanner`). No hand-rolled headings or tables.
- Never run migrations, seeds or psql against the database in `.env` (a production copy). `pnpm test` migrates `makhzan_test`.
- Run the suite as `TZ=UTC pnpm test`. TDD: see each new test fail first. `pnpm tsc --noEmit` and `pnpm lint` (0 errors) before the final commit. `pnpm build` must pass.
- Test data for journal rows is written with `postJournal`/`reverseJournal` inside `prisma.$transaction`, as `tests/ledger/post.test.ts` does. Journal mode stays OFF in these tests.
- After code changes run `graphify update .`. Never commit `graphify-out`. Push, merge and deploy nothing.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **An entry dated late on the last day of a month in Tripoli** (UTC+2): it belongs to the next month, and the trial balance must put it there, because it filters on `period`, never on `date`. (Task 3, "the trial balance follows period, not the UTC date".)
2. **A reversed entry and its reversal** both appear in the journal and the ledger, and net to zero in the trial balance's movement. (Task 3, "a reversal nets out but both entries show".)
3. **The ledger's second page** starts its running balance where page one ended, not at zero, including the opening row. (Task 2, "page two continues the running balance".)
4. **An income account with last year's lines** opens at zero at the fiscal year start, while the prior-years line carries the result and the opening totals still balance. (Task 3, "income opens at zero in a new year and the prior-years line balances".)
5. **A source row deleted after posting** (a landed cost deleted after its entry was reversed) still renders the entry, with a plain label and no link. (Task 1, "a deleted source gives a label without a link".)

---

### Task 1: Permission, nav, entry queries and source links

**Files:**
- Modify: `lib/rbac/permissions.ts` (`"books:read"`), `lib/navigation.ts` (register `booksNav` after `invoicesNav`), `lib/i18n/dictionaries/ar.ts`, `en.ts` (`books` block), `lib/reconcile/journal.ts` (import `HELD_SQL`)
- Create: `lib/ledger/sql.ts`, `modules/books/nav.ts`, `modules/books/queries.ts`, `modules/books/sources.ts`, `modules/books/format.ts`, `components/books/journal-mode-note.tsx`, `app/(app)/books/page.tsx` (redirect)
- Test: `tests/books/queries.test.ts`, `tests/books/sources.test.ts`

**Interfaces:**
- Produces, in `modules/books/sources.ts`:
  ```ts
  export type SourceLink = { label: string; href: string | null };
  export async function resolveEntrySources<T extends { sourceType: string | null; sourceId: string | null }>(rows: T[]): Promise<(T & { source: SourceLink | null })[]>;
  ```
- Produces, in `modules/books/queries.ts`:
  ```ts
  export const ENTRY_SORTABLE: readonly ["date", "number"];
  export type EntryListParams = ListParams & { dateFrom?: Date; dateTo?: Date; kinds?: JournalKind[]; sources?: string[]; accountId?: string; partyId?: string };
  export type EntryRow = { id: string; number: string; date: Date; period: string; kind: JournalKind; sourceType: string | null; sourceId: string | null; reason: string | null; totalUsd: Prisma.Decimal; source: SourceLink | null };
  export async function listEntries(p: EntryListParams): Promise<{ rows: EntryRow[]; total: number }>;
  export async function getEntry(id: string): Promise<EntryDetail | null>; // entry + lines (with account code/name and tag names) + reverses/reversedBy {id, number} + createdBy/approvedBy names + source
  export async function journalFacets(): Promise<{ accounts: { id: string; code: string; name: string; nameEn: string | null }[]; parties: { id: string; name: string }[]; sources: string[] }>;
  ```
  `ListParams` is what `parseListParams` returns. Every query filters `status: "POSTED"`.
- Produces, in `modules/books/format.ts`: `sideOf(d: Prisma.Decimal): "DR" | "CR" | null`.
- Produces, in `lib/ledger/sql.ts`: `export const HELD_SQL: string` (same text as today's `HELD`).

- [ ] **Step 1: Write the failing tests.**
  `tests/books/queries.test.ts` (`beforeEach(resetDb)`, entries made with `postJournal`):
  - `"lists only posted entries, newest first"`: three entries on different dates; one PENDING_APPROVAL row inserted directly with `prisma.journalEntry.create`. `rows.map(r => r.number)` is the three posted numbers, latest date first; `total` is 3.
  - `"filters by account, party, kind and source"`: entries A (stock/payables, party P, sourceType `RECEIPT`) and B (cash/sales, kind MANUAL). `accountId: stock` → [A]; `partyId: P` → [A]; `kinds: ["MANUAL"]` → [B]; `sources: ["RECEIPT"]` → [A].
  - `"total is the sum of debits"`: a three-line entry with debits 10.00 and 5.50 → `totalUsd` equals `"15.5"`.
  - `"getEntry returns lines, tags and the reversal link"`: post X, then `reverseJournal(X)` → `getEntry(X).reversedBy.number` is the reversal's number, `getEntry(rev).reverses.id === X`, and lines carry account code and party name.
  - `"getEntry of an unknown id is null"`.
  `tests/books/sources.test.ts`:
  - `"links a sale invoice and a purchase invoice"`: a SALE invoice id → `/invoices/{id}`; a PURCHASE one → `/invoices/purchases/{id}` (fixtures from `tests/helpers/fixtures`).
  - `"links a cash row to its bank account with the voucher number"`.
  - `"a deleted source gives a label without a link"`: sourceType `LANDED_COST` with a missing id → `{ label: "LANDED_COST", href: null }`.
  - `"no source gives null"`.
  - `"resolves a mixed page"`: 5 rows over `RECEIPT` and `BANK_TRANSFER` come back in input order, each with its own link.
- [ ] **Step 2:** `pnpm vitest run tests/books`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** the files above. `booksNav` follows `ModuleNav` (Decision 4) with pages Journal, Accounts and Trial balance, each `permission: "books:read"`. Move `HELD` to `HELD_SQL`. `JournalModeNote` renders nothing unless the mode is OFF (Decision 14).
- [ ] **Step 4:** `pnpm vitest run tests/books tests/reconcile`, then `TZ=UTC pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(books): books:read, nav, journal queries and source links`.

---

### Task 2: Account ledger and running balances

**Files:**
- Create: `modules/books/period.ts`, `modules/books/ledger.ts`
- Test: `tests/books/period.test.ts`, `tests/books/ledger.test.ts`

**Interfaces:**
- Produces, in `period.ts`:
  ```ts
  export type MonthRange = { from: string; to: string }; // "YYYY-MM", from <= to
  export function parseMonthRange(raw: Record<string, string | string[] | undefined>, now: Date, timezone: string, fiscalYearStartMonth: number): MonthRange;
  export function fiscalYearStart(month: string, fiscalYearStartMonth: number): string; // "YYYY-MM" opening the fiscal year that contains `month`
  ```
- Produces, in `ledger.ts`:
  ```ts
  export type AccountSummary = { id: string; code: string; name: string; nameEn: string | null; type: LedgerAccountType; isControl: boolean; currency: Currency | null; balanceUsd: Prisma.Decimal; held: Prisma.Decimal | null };
  export async function listAccountBalances(): Promise<AccountSummary[]>; // accounts with ≥1 posted line, by code
  export type LedgerFilter = { accountId: string; range: MonthRange; partyId?: string; currency?: Currency };
  export type LedgerLine = { lineId: string; entryId: string; number: string; date: Date; source: SourceLink | null; partyName: string | null; amount: Prisma.Decimal; currency: Currency; debitUsd: Prisma.Decimal; creditUsd: Prisma.Decimal; runningUsd: Prisma.Decimal; runningHeld: Prisma.Decimal | null };
  export async function getLedger(f: LedgerFilter, page: { page: number; pageSize: number }): Promise<{ account: AccountSummary; openingUsd: Prisma.Decimal; openingHeld: Prisma.Decimal | null; rows: LedgerLine[]; total: number } | null>;
  ```
  `runningHeld` is set when the account has `currency` or `f.currency` is given (Decision 10); otherwise null. Running figures include the opening.

- [ ] **Step 1: Write the failing tests.**
  `period.test.ts`: `"defaults to the fiscal year start..this month in the business timezone"` (now `2026-03-31T23:30:00Z`, tz `Africa/Tripoli`, start month 1 → `{ from: "2026-01", to: "2026-04" }`; start month 7 → `{ from: "2025-07", to: "2026-04" }`); `"fiscalYearStart"` (`("2026-03", 7)` → `"2025-07"`, `("2026-08", 7)` → `"2026-07"`); `"swaps a reversed range"`; `"a malformed month falls back to the default"` (`from=2026-13`).
  `ledger.test.ts` (entries with `postJournal`):
  - `"opening sums everything before from"`: lines in 2026-01 and 2026-02; range 2026-02..2026-02 → `openingUsd` equals the January net, and rows hold only February lines.
  - `"page two continues the running balance"`: 25 single-line movements on cash; `pageSize 10`, page 2's first `runningUsd` equals page 1's last plus that line's net.
  - `"a cash account runs in its own currency too"`: an LYD bank account's cash account with two lines → `runningHeld` is 700 then 400 for +700/−300 LYD.
  - `"party and currency filters run over the filtered set"`: receivables lines for P1 and P2 → filtered to P1, the last `runningUsd` equals P1's net only.
  - `"listAccountBalances skips accounts with no lines and gives cash held balances"`.
  - `"an unknown account is null"`.
- [ ] **Step 2:** `pnpm vitest run tests/books/period.test.ts tests/books/ledger.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The window query mirrors `modules/banking/running-balance.ts`: `SUM(debitUsd − creditUsd) OVER (ORDER BY e.date, e."createdAt", e.number, l.id ROWS UNBOUNDED PRECEDING)` over the filtered lines in range, plus the opening, then `OFFSET/LIMIT` for the page. Held uses `HELD_SQL`. `status = 'POSTED'` in every query. Sources go through `resolveEntrySources`.
- [ ] **Step 4:** run the two files, then `TZ=UTC pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(books): account balances and ledger with running balances`.

---

### Task 3: Trial balance

**Files:**
- Create: `modules/books/trial-balance.ts`
- Test: `tests/books/trial-balance.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type TbRow = { accountId: string | null /* null = prior years' line */; code: string; name: string; nameEn: string | null; type: LedgerAccountType; openingUsd: Prisma.Decimal; debitUsd: Prisma.Decimal; creditUsd: Prisma.Decimal; closingUsd: Prisma.Decimal; closingHeld: Prisma.Decimal | null; currency: Currency | null };
  type D = Prisma.Decimal;
  export type TbTotals = { openingDr: D; openingCr: D; debit: D; credit: D; closingDr: D; closingCr: D };
  export async function getTrialBalance(range: MonthRange): Promise<{ range: MonthRange; rows: TbRow[]; totals: TbTotals; balanced: { opening: boolean; movement: boolean; closing: boolean } }>;
  ```
  Signed balances are debit − credit; the page and export split them with `sideOf`. The prior-years row has `code: ""`, `type: "EQUITY"`, and is placed after the last EQUITY account.

- [ ] **Step 1: Write the failing tests.**
  - `"opening, movement and closing per account"`: Jan 100 Dr cash / Cr sales; Feb 40 Dr cogs / Cr stock. Range 2026-02..2026-02 → cash opening 100, movement 0, closing 100; stock movement credit 40, closing −40; totals balanced on all three.
  - `"the trial balance follows period, not the UTC date"`: an entry dated `2026-01-31T23:00:00Z` (Tripoli: 1 February) is in the 2026-02 movement, not 2026-01's.
  - `"a reversal nets out but both entries show"`: post and reverse in February → the account's movement debit and credit are both 10, closing 0.
  - `"income opens at zero in a new year and the prior-years line balances"`: 2025-11 sale of 50 (Dr cash, Cr sales); range 2026-01..2026-01 → the sales row's opening is 0, the prior-years row's opening is −50 (credit), cash's opening is 50 (debit), and `balanced.opening` is true. With `fiscalYearStartMonth` 7 and range 2026-01..2026-01, the same sale is inside the fiscal year: the sales row opens at −50 and there is no prior-years amount.
  - `"accounts with no lines up to to are left out"`; `"a cash account carries its closing held balance"`.
- [ ] **Step 2:** `pnpm vitest run tests/books/trial-balance.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with one grouped SQL query over posted lines with `period <= to`, using `CASE` on `period < from`, on `period < fiscalYearStart(from)` for INCOME/EXPENSE, and on the range. Totals use Decimal sums in TypeScript.
- [ ] **Step 4:** run the file, then `TZ=UTC pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(books): trial balance with the prior years' result`.

---

### Task 4: Pages, print and exports

**Files:**
- Create: `app/(app)/books/journal/page.tsx`, `app/(app)/books/journal/[id]/page.tsx`, `app/(app)/books/accounts/page.tsx`, `app/(app)/books/accounts/[id]/page.tsx`, `app/(app)/books/trial-balance/page.tsx`, `app/(print)/books/trial-balance/print/page.tsx`, `modules/books/filters.ts`, `modules/books/entry-columns.tsx`, `modules/books/ledger-columns.tsx`, `modules/books/trial-balance-columns.tsx`, `components/books/month-range.tsx`, `components/books/trial-balance-view.tsx` (shared by screen and print)
- Modify: `lib/export/registry.ts` (`books-journal`, `books-ledger`, `books-trial-balance`), the `books` dictionary blocks
- Test: `tests/books/export.test.ts`, plus a case in `tests/export/registry.test.ts` if it enumerates resources

**Interfaces:**
- Consumes: `listEntries`, `getEntry`, `journalFacets` (Task 1); `listAccountBalances`, `getLedger`, `parseMonthRange` (Task 2); `getTrialBalance` (Task 3); `sideOf`, `JournalModeNote`.
- Produces: `bookFilters(facets): FilterDef[]` and `ledgerFilters(facets): FilterDef[]` in `filters.ts`; the three registry keys above.

- [ ] **Step 1: Write the failing tests** in `tests/books/export.test.ts`, calling the registry's `load` as `tests/export/registry.test.ts` does:
  - `"books-journal exports the filtered list"`: with `kind=MANUAL` only the manual entry comes back.
  - `"books-ledger needs an accountId"`: a missing one throws `ExportInputError`.
  - `"books-ledger starts with the opening row"`.
  - `"books-ledger chunks keep one opening row and a continuous balance"`: 25 lines; `load` with `pageSize 10`, pages 1 to 3 → exactly one opening row in all three results together, and page 2's first running balance equals page 1's last plus that line's net.
  - `"books-trial-balance returns nothing after the first chunk"`.
  - `"books-trial-balance exports every row plus the prior-years line"`.
  - `"every books export requires books:read"`: each entry's `permission` is `"books:read"`.
- [ ] **Step 2:** `pnpm vitest run tests/books/export.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the pages per Decisions 6 to 15. Each page calls `guardPage("books:read")`, renders `JournalModeNote` under the header, and uses the template primitives. The journal list passes `getRowHref={(r) => `/books/journal/${r.id}`}` and `export={{ resource: "books-journal" }}`. The ledger passes `export={{ resource: "books-ledger", params: { accountId, from, to } }}` and renders the opening row above the table. The trial balance has Print (`/books/trial-balance/print?from=&to=`) and Export actions. Columns carry `exportValue`/`exportFormat`.
- [ ] **Step 4:** `TZ=UTC pnpm test`, `pnpm tsc --noEmit`, `pnpm lint`, `pnpm build`. Expected: all pass.
- [ ] **Step 5: Check over real HTTP** (memory note "Verify without a dev server"). Point the server at `makhzan_test` (the `DATABASE_URL` from `.env.test`), never at `.env`. Write a throwaway script in the scratchpad that uses the test fixtures to create a super admin and a user with a role that lacks `books:read`, and posts a few entries with `postJournal`. Then run `node .next/standalone/server.js` in the background and sign in through the Better Auth email endpoint (`/api/auth/sign-in/email`), keeping the cookie. As the super admin, GET `/books/journal`, one entry, `/books/accounts`, one ledger, `/books/trial-balance` and its print page: each returns 200 and contains its Arabic title. As the other user, GET `/books/journal`: 403. Stop the server. If signing in cannot be scripted, say so in the report and rely on build plus tests.
- [ ] **Step 6: Commit** `feat(books): journal, ledger and trial balance pages with print and export`.

---

### Task 5: Docs

**Files:**
- Modify: `docs/how-it-works/books.md` (a "Reading the books" section in its plain language: the three pages, how balances read, the prior-years line, only posted entries count), `docs/runbook.md` (a §3.4 "Releasing books 3a": deploy, re-run `prisma/seed-rbac.ts` so the Administrator role gets `books:read`; no migration; rollback = redeploy the previous image), `docs/gaps.md` (an entry for anything left, including: the journal list's date filter uses `dateBounds` (server-local midnight, like every other list), so an entry made between 00:00 and 02:00 Tripoli can fall outside a filtered day, while the trial balance and ledger use `period`), `docs/superpowers/handoff-2026-11-28-books.md` (3a built; the Phase 3 split; next is 3b)

- [ ] **Step 1:** write the docs.
- [ ] **Step 2: Verify:** `TZ=UTC pnpm test`, `pnpm tsc --noEmit`, `pnpm lint`, then `graphify update .`.
- [ ] **Step 3: Commit** `docs(books): 3a reading the books`.

## Release notes (for the user, not the executor)

- No migration. Deploying changes no existing screen; the Books section appears only for users with `books:read`.
- After deploy, re-run the permission seed (`prisma/seed-rbac.ts`) so the Administrator role holds `books:read`. Grant it to any other role by hand in Settings → Roles.
- With journal mode OFF (production today), the pages are empty and say so. They become useful on a copy where the replay has run and the mode is SHADOW.

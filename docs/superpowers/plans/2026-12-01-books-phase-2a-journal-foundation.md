# Books Phase 2a: The journal's foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The database can hold a double-entry journal that cannot be unbalanced, edited, deleted or back-dated into a closed month. A seeded chart of accounts exists, and one function, `postJournal`, writes balanced entries. Nothing calls it yet.

**Architecture:** There are three new tables (`LedgerAccount`, `JournalEntry`, `JournalLine`) plus `AccountingPeriod`, so that the closed-period rule has something to read. Postgres triggers enforce the three rules from the spec, and the app checks the same rules first so a user sees a clean error. The chart of accounts is a code catalog (`lib/ledger/chart.ts`), mirrored into the table on first use, in the same way `lib/sequences.ts` creates its counters. Cash and expense accounts are created when their bank account or expense category is created. If one is missing, it is created on first lookup, so production needs no backfill. 2a only adds tables, so production sees no change.

**Tech Stack:** Prisma 7 (multi-file schema in `prisma/schema/`), PostgreSQL 17 (triggers in hand-written migration SQL), Vitest against `makhzan_test` (serial, `resetDb` between tests).

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`, "Phase 2: The journal", the **Tables**, **Database-enforced rules** and `lib/ledger/post.ts` parts. The posting rules (2b, 2c), shadow mode, `JournalFailure`, history replay and the nightly check (2d) are **not** in this plan.

## Decisions

These are rulings in this plan. Each can be changed at review.

1. **The account table is `LedgerAccount`.** `Account` is already Better Auth's table (`prisma/schema/auth.prisma:72`).
2. **`AccountingPeriod` ships now, with no screen.** The spec's rule 3 ("no posted entry is dated in a closed period") needs a table to read. Phase 3 adds closing and reopening. Columns: `period` (id, `"YYYY-MM"`), `closedAt`, `closedById`.
3. **Account codes.** Fixed accounts get the codes in the table in Task 2. A cash account gets the next free code in 1101–1199, and an expense category account gets the next free code in 6101–6999. A code never changes once given, even if the bank account's ref changes. When a range is full, `LEDGER_CODE_RANGE_FULL` is thrown.
4. **`systemKey`** is unique and always set. Fixed accounts use their catalog key (`receivables`). Generated accounts use `cash:<bankAccountId>` and `expense:<expenseCategoryId>`. There is no foreign key to the bank account or the category, so a ledger account (and its history) outlives anything deleted.
5. **`LedgerAccount.currency`** is set only on cash accounts (the bank account's currency). All other accounts hold USD only. The 2d nightly check compares cash accounts in their own currency.
6. **Names follow renames.** Renaming a bank account or an expense category renames its ledger account in the same transaction. Account rows are not posted data and stay editable.
7. **Period** = the entry date's calendar month in `AppSettings.timezone` (`businessIsoDay(date, tz).slice(0, 7)`). The trigger recomputes it from the same setting and refuses a mismatch, so a wrong `period` cannot slip an entry past a closed month.
8. **Rounding.** `postJournal` rounds each debit and credit to cents (`toDecimalPlaces(2)`, half up, as `money()` does). A line that rounds to 0.00 on both sides is dropped. If the rounded entry is off by no more than 0.005 × the number of input lines, the gap goes to the `rounding` account as one extra line (currency USD, rate 1). A larger gap is `UNBALANCED` and nothing is written.
9. **Lines are one-sided and non-negative.** Each line has exactly one of `debitUsd` and `creditUsd` above zero. A negative amount, or both sides set, is `INVALID_LINE`. Choosing the side is the rule function's job (2b).
10. **Journal numbers** come from a new sequence, `journal-entry`: prefix `JE`, padding 6, format `{PREFIX}-{YYYY}-{SEQ}`, reset `YEARLY` (`JE-2026-000123`). The year is the year the entry was posted, which is how every other series works; the entry date is a separate column.
11. **Adding lines to an existing posted entry** is prevented by the database, via `JournalEntry.lineCount`. `postJournal` writes the entry with `lineCount` = its number of lines in one nested create, and the deferred balance trigger requires that a POSTED entry has at least two lines, debits = credits, and exactly `lineCount` actual lines. A line appended later makes the count differ, so the trigger refuses it at commit (or at the `SET CONSTRAINTS ... IMMEDIATE` inside `postJournal`). This is savepoint-safe, which matters for shadow mode (2d). The alternative of telling "same transaction" from "later transaction" with `xmin` was rejected because it breaks under savepoints.
12. **Test reset bypass.** The delete-refusal triggers skip their check when the transaction-local setting `makhzan.ledger_purge` is `'on'`. Only `tests/helpers/db.ts` sets it, with `SET LOCAL` inside an explicit `BEGIN … COMMIT`, so it can never stay set on a pooled connection. Updates are refused even with the setting on.
13. **Foreign keys on journal rows are `Restrict`**, including `createdById` and `approvedById` to `User`. `SetNull` would be an update to a posted row, which trigger 2 refuses.
14. **`reversesId` is unique**: an entry can be reversed once.

## Global Constraints

- Every journal amount is USD in `Decimal(16,2)`. Original amounts are `Decimal(16,2)`. Rates are `Decimal(18,6)`, the same as `ExchangeRate.rateToBase`.
- Money is `Prisma.Decimal` end to end. No `Number()` on an amount.
- Arabic is the primary name (`name`); English is `nameEn`, matching the other tables.
- The triggers raise these exact messages, which tests and later phases match on: `JOURNAL_UNBALANCED`, `JOURNAL_IMMUTABLE`, `JOURNAL_PERIOD_CLOSED`, `JOURNAL_PERIOD_MISMATCH`.
- `JournalError` codes: `EMPTY_ENTRY`, `INVALID_LINE`, `UNBALANCED`, `PERIOD_CLOSED`.
- No service calls `postJournal` in this plan. No screen, no setting, no visible change.
- TDD: see each test fail first. Single file: `pnpm vitest run <file>`. Run the full `pnpm test` before each commit. `pnpm tsc --noEmit` and `pnpm lint` must be clean before the final commit.
- After code changes, run `graphify update .`.
- The executor pushes, merges and deploys nothing.

## Review Focus

1. **Resetting the test database once journal rows exist.** `resetDb` must still empty every table, and the purge setting must not leak into the next test. (Task 1 test "resetDb empties posted journal rows and does not leave the purge on".)
2. **A bank account that existed before 2a** (every production account). Its first lookup creates its cash account, with the right currency and the next code. (Task 2 test "a bank account with no ledger account gets one on first lookup".)
3. **An entry dated just before midnight UTC on the last day of a month.** In Tripoli (UTC+2) it already belongs to the next month. (Task 3 test "period follows the business timezone".)
4. **Rounding at the cent.** Two 1.005 debits against a 2.01 credit produce a 0.01 rounding line and post. A 1.00 gap is refused with nothing written and no journal number used up. (Task 3 tests "a cent of rounding goes to the rounding account" and "a real imbalance writes nothing".)
5. **Posting into a closed month.** The app refuses it with `JournalError("PERIOD_CLOSED")` before the trigger would. A raw insert that skips the app is refused by the trigger. (Task 3 test "a closed month is refused by the app"; Task 1 test "the trigger refuses a posted entry in a closed period".)

---

### Task 1: Journal tables and the database rules

**Files:**
- Create: `prisma/schema/ledger.prisma`
- Create: `prisma/migrations/20261202100000_journal/migration.sql` (generated, then the trigger SQL appended)
- Modify: `prisma/schema/auth.prisma` (`User` back-relations), `prisma/schema/third-parties.prisma`, `products.prisma`, `warehouses.prisma`, `banking.prisma` (back-relations for the line tags)
- Modify: `tests/helpers/db.ts` (`resetDb` purge, Decision 12)
- Test: `tests/ledger/triggers.test.ts`

**Interfaces:**
- Produces, as Prisma models:
  - `LedgerAccount { id, code @unique, name, nameEn?, type LedgerAccountType, systemKey @unique, isControl Boolean @default(false), currency Currency?, createdAt, updatedAt, lines JournalLine[] }`
  - `JournalEntry { id, number @unique, date DateTime, period String, sourceType String?, sourceId String?, kind JournalKind, status JournalStatus @default(POSTED), reason String?, reversesId String? @unique, createdById String?, approvedById String?, createdAt, lines JournalLine[] }`, with indexes `@@index([sourceType, sourceId])`, `@@index([date])` and `@@index([period])`
  - `JournalLine { id, entryId, accountId, debitUsd Decimal(16,2) @default(0), creditUsd Decimal(16,2) @default(0), amount Decimal(16,2), currency Currency, rate Decimal(18,6), counterpartyId?, productId?, warehouseId?, bankAccountId? }`, with `@@index([accountId])` and `@@index([entryId])`
  - `AccountingPeriod { period String @id, closedAt DateTime?, closedById String?, createdAt, updatedAt }`
  - enums: `LedgerAccountType { ASSET LIABILITY EQUITY INCOME EXPENSE }`, `JournalKind { AUTO MANUAL REVERSAL REVALUATION OPENING }`, `JournalStatus { POSTED PENDING_APPROVAL REJECTED }`
  - Every relation is `onDelete: Restrict` (Decision 13). `reversesId` is a self-relation.

- [ ] **Step 1: Write the failing tests** in `tests/ledger/triggers.test.ts`.

  `beforeEach(resetDb)`. A local helper `rawEntry(status, period, date, lines)` inserts with `prisma.journalEntry.create` and nested `lines.create`, bypassing `postJournal` (which does not exist yet). Two `LedgerAccount` rows, A and B, are made directly.
  - "a balanced posted entry commits": a 10.00 debit to A and a 10.00 credit to B. The row exists afterwards.
  - "an unbalanced posted entry is refused at commit": a 10.00 debit and a 9.00 credit, inside `prisma.$transaction`. It rejects with a message containing `JOURNAL_UNBALANCED`, and `journalEntry.count()` is 0.
  - "a posted entry with one line is refused": rejects with `JOURNAL_UNBALANCED`.
  - "a posted entry cannot be updated": `journalEntry.update({ reason: "x" })` rejects with `JOURNAL_IMMUTABLE`.
  - "a posted line cannot be updated or deleted": both reject with `JOURNAL_IMMUTABLE`.
  - "a posted entry cannot be deleted": rejects with `JOURNAL_IMMUTABLE`.
  - "a pending entry can be edited": a `PENDING_APPROVAL` entry's `reason` updates.
  - "a line with both sides set is refused": rejects. A CHECK constraint name appears in the error.
  - "a negative line is refused": `debitUsd: "-1"` rejects.
  - "the trigger refuses a posted entry in a closed period": create `AccountingPeriod { period: "2026-10", closedAt: now }`, then a balanced raw entry dated `2026-10-15T10:00:00Z` with period `"2026-10"`. It rejects with `JOURNAL_PERIOD_CLOSED`.
  - "an open period row does not block": the same case with `closedAt: null` commits.
  - "a period that does not match the date is refused": date `2026-10-31T23:30:00Z` with period `"2026-10"`. Tripoli puts that on 2026-11-01, so it rejects with `JOURNAL_PERIOD_MISMATCH`.
  - "resetDb empties posted journal rows and does not leave the purge on": post a balanced entry, call `resetDb()`, and expect `journalEntry.count()` to be 0. Then post again and `journalEntry.delete` it. That still rejects with `JOURNAL_IMMUTABLE`.

- [ ] **Step 2: Run the tests and confirm they fail**

  Run: `pnpm vitest run tests/ledger/triggers.test.ts`
  Expected: FAIL. `prisma.journalEntry` is undefined (a type error or "Cannot read properties of undefined").

- [ ] **Step 3: Write `prisma/schema/ledger.prisma`** to the Interfaces block, with the back-relations in the other schema files. Generate the migration with `pnpm prisma migrate dev --create-only --name journal` and rename its folder to `20261202100000_journal`.

- [ ] **Step 4: Append the database rules** to `migration.sql`:
  - CHECK constraints on `JournalLine`:
    - `"debitUsd" >= 0 AND "creditUsd" >= 0`
    - `("debitUsd" > 0) <> ("creditUsd" > 0)`
  - `journal_balance()`: a `CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED FOR EACH ROW`, fired `AFTER INSERT OR UPDATE ON "JournalEntry"` and `AFTER INSERT ON "JournalLine"`. When the entry (for a line, `NEW."entryId"`) has status `POSTED`, it needs at least 2 lines and `SUM("debitUsd") = SUM("creditUsd")`. Otherwise it runs `RAISE EXCEPTION 'JOURNAL_UNBALANCED %', entry_id`.
  - `journal_immutable()`:
    - It is a `BEFORE UPDATE OR DELETE` trigger on `"JournalEntry"`, and `RAISE EXCEPTION 'JOURNAL_IMMUTABLE'` fires when `OLD.status = 'POSTED'`.
    - It is a `BEFORE UPDATE OR DELETE` trigger on `"JournalLine"` too, and raises the same exception when the line's entry is `POSTED`.
    - DELETE (never UPDATE) goes through when `current_setting('makhzan.ledger_purge', true) = 'on'`.
    - Moving a `PENDING_APPROVAL` entry to `POSTED` or `REJECTED` is allowed, because `OLD.status` is not `POSTED`.
  - `journal_period()`: `BEFORE INSERT OR UPDATE ON "JournalEntry"`, run when `NEW.status = 'POSTED'`. It needs `NEW.period = to_char((NEW.date AT TIME ZONE 'UTC') AT TIME ZONE COALESCE((SELECT timezone FROM "AppSettings" WHERE id = 'app'), 'Africa/Tripoli'), 'YYYY-MM')`; otherwise `JOURNAL_PERIOD_MISMATCH`. `date` is a plain `timestamp(3)` holding UTC (the schema has no `Timestamptz`), so it must first be read as UTC and only then shifted to the business timezone; a single `AT TIME ZONE tz` goes the wrong way and puts the last two hours of every month in the previous month. Then, if an `"AccountingPeriod"` row for `NEW.period` has `"closedAt" IS NOT NULL`, it raises `JOURNAL_PERIOD_CLOSED`.

  Apply with `pnpm prisma migrate dev`. The client is regenerated.

- [ ] **Step 5: Change `resetDb`** to send `BEGIN; SET LOCAL makhzan.ledger_purge = 'on'; <the existing DELETEs>; COMMIT;` as one `$executeRawUnsafe`. The TRUNCATE branch is unchanged.

- [ ] **Step 6: Run the tests and confirm they pass**

  Run: `pnpm vitest run tests/ledger/triggers.test.ts`
  Expected: PASS (13 tests).

- [ ] **Step 7: Run the full suite**

  Run: `pnpm test`
  Expected: all pass. Every file's `resetDb` still empties the schema.

- [ ] **Step 8: Commit**

  ```bash
  git add prisma/schema prisma/migrations/20261202100000_journal tests/helpers/db.ts tests/ledger/triggers.test.ts
  git commit -m "feat(ledger): journal tables with database-enforced balance, immutability and closed periods"
  ```

---

### Task 2: The chart of accounts

**Files:**
- Create: `lib/ledger/chart.ts` (the pure catalog), `lib/ledger/accounts.ts` (lookups and creation), `prisma/seed-ledger.ts`
- Modify: `modules/banking/service.ts` (`createAccount`, `updateAccount`, `createExpenseCategory`, `updateExpenseCategory`), `package.json` (`"db:seed:ledger": "tsx prisma/seed-ledger.ts"`), `docs/runbook.md` §3.1 (2a release step)
- Test: `tests/ledger/accounts.test.ts`

**Interfaces:**
- Consumes: the `LedgerAccount` model from Task 1.
- Produces:
  - `SYSTEM_ACCOUNTS` (`as const`), with `SystemAccountKey = keyof typeof SYSTEM_ACCOUNTS`. Each entry is `{ code, type, isControl, name, nameEn }`.
  - `CASH_CODE_RANGE = [1101, 1199]` and `EXPENSE_CODE_RANGE = [6101, 6999]`
  - `type LedgerDb = Prisma.TransactionClient | PrismaClient`
  - `systemAccountId(db: LedgerDb, key: SystemAccountKey): Promise<string>`
  - `cashAccountId(db: LedgerDb, bankAccountId: string): Promise<string>`
  - `expenseAccountId(db: LedgerDb, expenseCategoryId: string): Promise<string>`
  - `renameCashAccount(db: LedgerDb, bankAccountId: string): Promise<void>` and `renameExpenseAccount(db: LedgerDb, expenseCategoryId: string): Promise<void>`. Each copies `name` and `nameEn` from the source row, and does nothing if there is no ledger account yet.
  - `ensureChart(db: LedgerDb): Promise<{ created: number }>`. It creates every system account and the account for each bank account and expense category. It is idempotent.
  - `class LedgerError extends Error { code: "LEDGER_CODE_RANGE_FULL" | "LEDGER_SOURCE_MISSING" }`. `LEDGER_SOURCE_MISSING` means the bank account or category id does not exist.

**The catalog** (exact values for `SYSTEM_ACCOUNTS`):

| key | code | type | control | name | nameEn |
|---|---|---|---|---|---|
| receivables | 1200 | ASSET | yes | ذمم العملاء | Receivables |
| stock | 1300 | ASSET | yes | المخزون | Stock |
| goodsInTransit | 1310 | ASSET | yes | بضاعة في الطريق | Goods in transit |
| salaryAdvances | 1400 | ASSET | yes | سلف الموظفين | Salary advances |
| loansGiven | 1410 | ASSET | yes | قروض ممنوحة | Loans given |
| payables | 2100 | LIABILITY | yes | ذمم الموردين | Payables |
| customerCredit | 2200 | LIABILITY | yes | أرصدة العملاء الدائنة | Customer credit |
| loansTaken | 2300 | LIABILITY | yes | قروض مستلمة | Loans taken |
| ownerCapital | 3100 | EQUITY | no | رأس مال المالك | Owner's capital |
| ownerDrawings | 3200 | EQUITY | no | مسحوبات المالك | Owner's drawings |
| openingBalances | 3900 | EQUITY | no | أرصدة افتتاحية | Opening balances |
| sales | 4100 | INCOME | no | المبيعات | Sales |
| salesReturns | 4200 | INCOME | no | مردودات المبيعات | Sales returns |
| salesDiscounts | 4300 | INCOME | no | خصومات المبيعات | Sales discounts |
| bankRateDifference | 4800 | INCOME | no | فرق سعر المصرف | Bank rate difference |
| realisedFx | 4810 | INCOME | no | فروق عملة محققة | Realised FX gain/loss |
| unrealisedFx | 4820 | INCOME | no | فروق عملة غير محققة | Unrealised FX gain/loss |
| rounding | 4990 | INCOME | no | فروق التقريب | Rounding |
| cogs | 5100 | EXPENSE | no | تكلفة البضاعة المباعة | Cost of goods sold |
| salaries | 6000 | EXPENSE | no | الرواتب | Salaries |

Cash accounts are `ASSET`, control, currency = the bank account's, with the bank account's names. Expense category accounts are `EXPENSE`, not control, with the category's names.

- [ ] **Step 1: Write the failing tests** in `tests/ledger/accounts.test.ts` (`beforeEach(resetDb)`, `await asSuperAdmin()` before calling a service). First add two direct fixtures to `tests/helpers/fixtures.ts`, written in the same style as `makeProduct`: `makeBankAccount(overrides)` (ref `A<n>`, Arabic and English names, LYD) and `makeExpenseCategory(overrides)`. These skip the service, the way production rows from before 2a were made.
  - "system accounts are created on first lookup and reused": calling `systemAccountId(prisma, "sales")` twice returns the same id. The row has code `"4100"`, type `INCOME` and `isControl` false.
  - "a new bank account gets its cash account": `createAccount` for a USD account produces a `LedgerAccount` with `systemKey` `cash:<id>`, code `"1101"`, currency `USD`, `isControl` true, and the bank account's names.
  - "a bank account with no ledger account gets one on first lookup": `makeBankAccount()`, then `cashAccountId(prisma, id)` returns an account with code `"1101"`. A second bank account gets `"1102"`.
  - "renaming a bank account renames its ledger account": after `updateAccount` with a new name, the ledger account's `name` matches.
  - "a new expense category gets its account": `createExpenseCategory` produces an account with code `"6101"`, type `EXPENSE` and the category's names.
  - "renaming an expense category renames its account".
  - "an unknown bank account id is refused": rejects with `LedgerError` code `LEDGER_SOURCE_MISSING`, and no row is written.
  - "a full code range is refused": create a `LedgerAccount` directly with code `"1199"` and systemKey `"cash:x"`. Then `cashAccountId` for a new bank account rejects with `LEDGER_CODE_RANGE_FULL`.
  - "ensureChart is idempotent": with 2 bank accounts and 1 category made by the direct fixtures, the first call returns `created` = 20 + 2 + 1 = 23, and a second call returns 0.
  - "concurrent first lookups make one account": `Promise.all` of two `prisma.$transaction(tx => cashAccountId(tx, id))` resolves to the same id, and `ledgerAccount.count({ where: { systemKey: { startsWith: "cash:" } } })` is 1.

- [ ] **Step 2: Run the tests and confirm they fail**

  Run: `pnpm vitest run tests/ledger/accounts.test.ts`
  Expected: FAIL. `Cannot find module '@/lib/ledger/accounts'`.

- [ ] **Step 3: Implement `lib/ledger/chart.ts` and `lib/ledger/accounts.ts`.**
  - System accounts: use `createMany({ skipDuplicates: true })` from the catalog, then `findUniqueOrThrow` by `systemKey`. Fixed codes cannot collide.
  - Cash and expense accounts:
    1. Look the account up by `systemKey`. If found, return it.
    2. Otherwise take `SELECT pg_advisory_xact_lock(hashtext('ledger-account-code'))`.
    3. Look it up again.
    4. Read the source row, or throw `LEDGER_SOURCE_MISSING`.
    5. Take the highest numeric `code` in the range, add 1, and throw `LEDGER_CODE_RANGE_FULL` if that is past the end.
    6. Insert.

    The lock serializes all generated-account creation, so codes and system keys cannot race. A lookup outside a transaction (a bare `PrismaClient`) wraps steps 2–6 in its own `$transaction`.

- [ ] **Step 4: Wire the banking service.** Inside the existing transactions:
  - `createAccount` calls `cashAccountId(tx, account.id)` after the create.
  - `updateAccount` calls `renameCashAccount(tx, id)`.
  - `createExpenseCategory` and `updateExpenseCategory` move into `prisma.$transaction` and call `expenseAccountId` and `renameExpenseAccount`. They return the same row as before.

- [ ] **Step 5: Write `prisma/seed-ledger.ts`.** It follows `prisma/seed-sequences.ts`'s shape, calls `ensureChart` and prints `ledger accounts: <created> created`. Add the `db:seed:ledger` script.

- [ ] **Step 6: Run the tests and confirm they pass**

  Run: `pnpm vitest run tests/ledger/accounts.test.ts tests/banking`
  Expected: PASS. The banking tests are unchanged and green.

- [ ] **Step 7: Add the release step** to `docs/runbook.md` §3.1, as "2a". There is no backfill and no visible change. Steps:
  1. Back up.
  2. Run the migration (the app can stay up).
  3. Run `docker compose … run --rm migrate pnpm db:seed:ledger` and expect `ledger accounts: <20 + bank accounts + expense categories> created`.
  4. Run `pnpm db:reconcile`, which is unchanged and must pass.

  Rollback: the migration only adds tables, so the previous image runs against it unchanged.

- [ ] **Step 8: Run the full suite and commit**

  Run: `pnpm test`. Expected: all pass.

  ```bash
  git add lib/ledger/chart.ts lib/ledger/accounts.ts prisma/seed-ledger.ts modules/banking/service.ts package.json docs/runbook.md tests/helpers/fixtures.ts tests/ledger/accounts.test.ts
  git commit -m "feat(ledger): chart of accounts, created with bank accounts and expense categories"
  ```

---

### Task 3: `postJournal`

**Files:**
- Create: `lib/ledger/post.ts`, `docs/how-it-works/books.md`
- Modify: `lib/sequences.ts` (the `journal-entry` series), `docs/how-it-works/README.md` (add the chapter), `docs/superpowers/handoff-2026-11-28-books.md` (2a done, next is 2b)
- Test: `tests/ledger/post.test.ts`

**Interfaces:**
- Consumes: `systemAccountId(db, "rounding")` (Task 2), `nextRef(tx, "journal-entry")` (`lib/sequence.ts`), `getSettings()`, `businessIsoDay(date, timezone)` (`lib/reports/period.ts`), and the models from Task 1.
- Produces, in `lib/ledger/post.ts`:
  ```ts
  export type JournalLineInput = {
    accountId: string;
    debitUsd?: Prisma.Decimal.Value;   // exactly one side above zero
    creditUsd?: Prisma.Decimal.Value;
    amount: Prisma.Decimal.Value;      // original amount, positive
    currency: Currency;
    rate: Prisma.Decimal.Value;        // 1 for USD
    counterpartyId?: string | null;
    productId?: string | null;
    warehouseId?: string | null;
    bankAccountId?: string | null;
  };
  export type JournalEntryInput = {
    date: Date;
    kind: JournalKind;
    sourceType?: string | null;
    sourceId?: string | null;
    reason?: string | null;
    reversesId?: string | null;
    createdById?: string | null;
    lines: JournalLineInput[];
  };
  export function periodOf(date: Date, timezone: string): string; // "YYYY-MM"
  export async function postJournal(
    tx: Prisma.TransactionClient,
    entry: JournalEntryInput,
  ): Promise<{ id: string; number: string; period: string }>;
  export class JournalError extends Error {
    code: "EMPTY_ENTRY" | "INVALID_LINE" | "UNBALANCED" | "PERIOD_CLOSED";
  }
  ```
  `postJournal` always writes `status: POSTED`. Phase 3 adds the pending path.

- [ ] **Step 1: Write the failing tests** in `tests/ledger/post.test.ts` (`beforeEach(resetDb)`, each call inside `prisma.$transaction`, accounts from `systemAccountId`):
  - "a balanced entry posts with a JE number": a debit of 100 to stock and a credit of 100 to payables, currency USD, rate 1, dated `2026-12-05T10:00:00Z`. The result has `number` matching `/^JE-\d{4}-\d{6}$/` and `period` `"2026-12"`, and 2 lines are stored with their tags.
  - "the original amount and rate are kept": a line of 500 LYD at rate 5 with `debitUsd` 100 stores `amount` 500, `currency` LYD and `rate` 5.
  - "a cent of rounding goes to the rounding account": debits of 1.005 and 1.005 against a credit of 2.01. It posts with 4 lines (the three input lines plus the rounding line), and the last is a 0.01 credit to `rounding` with currency USD and rate 1.
  - "a real imbalance writes nothing": a debit of 10 against a credit of 9 rejects with `JournalError` `UNBALANCED`. `journalEntry.count()` is 0, and the next successful post still gets `…-000001`, so no number was used up.
  - "a line rounding to zero is dropped": a debit of 10, a credit of 10 and a debit of 0.004. It posts with 2 lines, plus no rounding line, because 0.004 rounds to 0 and the rounded entry balances.
  - "a negative or two-sided line is refused": both cases reject with `INVALID_LINE`.
  - "an entry needs a debit and a credit": a single debit, and an empty `lines`, both reject with `EMPTY_ENTRY`.
  - "period follows the business timezone": the date `2026-11-30T23:30:00Z` gives period `"2026-12"` (with the default `Africa/Tripoli`).
  - "a closed month is refused by the app": with `AccountingPeriod { period: "2026-11", closedAt: now }`, an entry dated `2026-11-10T10:00:00Z` rejects with `JournalError` `PERIOD_CLOSED` (a `JournalError`, not the database message).
  - "an entry can be reversed once": post A, post B with `reversesId: A.id` (it succeeds), and a third entry with `reversesId: A.id` rejects.
  - `periodOf` unit cases: `("2026-01-31T21:59:00Z", "Africa/Tripoli")` gives `"2026-01"`, and `("2026-01-31T22:00:00Z", "Africa/Tripoli")` gives `"2026-02"`.

- [ ] **Step 2: Run the tests and confirm they fail**

  Run: `pnpm vitest run tests/ledger/post.test.ts`
  Expected: FAIL. `Cannot find module '@/lib/ledger/post'`.

- [ ] **Step 3: Add the sequence.** In `lib/sequences.ts`, under a new `// --- books ---` group, add `"journal-entry"` with `labelEn: "Journal entry"`, `labelAr: "قيد يومية"`, the Decision 10 values and `source: { table: "JournalEntry", field: "number" }`.

- [ ] **Step 4: Implement `lib/ledger/post.ts`** in this order: validate and round (Decisions 8 and 9), check balance and add the rounding line, compute `periodOf` with `getSettings().timezone`, check `AccountingPeriod` (`PERIOD_CLOSED`), call `nextRef(tx, "journal-entry")`, then make one `journalEntry.create` with nested `lines: { create: [...] }`. The period check comes before `nextRef`, so a refused entry never touches the counter.

- [ ] **Step 5: Run the tests and confirm they pass**

  Run: `pnpm vitest run tests/ledger`
  Expected: PASS (all three files).

- [ ] **Step 6: Write the docs.**
  - `docs/how-it-works/books.md`: one short chapter in plain words, for the people running the business. It covers what a journal entry is, that every line is in dollars and keeps its original amount and rate, the chart of accounts table (code, Arabic name, English name), the three rules the database enforces, and that in 2a the journal holds nothing yet (entries begin with Phase 2's posting rules and stay hidden until Phase 4).
  - Link the chapter from `docs/how-it-works/README.md`.
  - In the handoff's "Next steps", mark 2a as built and name 2b (sales and purchase posting rules, with goods in transit) as next.

- [ ] **Step 7: Run the final checks**

  Run: `pnpm test`, `pnpm tsc --noEmit`, `pnpm lint`, then `graphify update .`
  Expected: all clean.

- [ ] **Step 8: Commit**

  ```bash
  git add lib/ledger/post.ts lib/sequences.ts tests/ledger/post.test.ts docs/how-it-works docs/superpowers/handoff-2026-11-28-books.md
  git commit -m "feat(ledger): postJournal writes balanced, rounded, numbered entries into open months"
  ```

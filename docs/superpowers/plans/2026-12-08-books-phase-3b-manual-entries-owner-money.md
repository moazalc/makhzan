# Books Phase 3b: Manual entries and owner money Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People with the new `journal:manual` permission can add their own ledger accounts, post balanced manual journal entries in USD, LYD or AED, and reverse them; a bank account can record an owner deposit or withdrawal that posts to owner's capital or drawings.

**Architecture:** Two new service modules under `modules/books/` (`accounts.ts` for user accounts, `manual.ts` for manual entries), both through the `lib/command.ts` envelope and both writing the journal only through `postJournal`/`reverseJournal`. One pure helper (`modules/books/manual-math.ts`) does the USD conversion and the balance check, shared by the form's live indicator and the server. Owner money is two new `AccountTxnType` values that ride the existing hand-entered cash path end to end: `postManualTransaction` → `postSource("MANUAL_CASH")` → `manualCash` rule, and the existing manual reversal.

**Tech Stack:** Next.js App Router (server components + server actions), Prisma 7, PostgreSQL 17, zod, `Prisma.Decimal`, Vitest against `makhzan_test`.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`, "Phase 3: Running the books": the **Manual entries** and **Owner capital and drawings** bullets, as changed by "Changes to earlier decisions" (2026-12-08: approval deferred, lines take a currency, users add accounts, one owner). Phase split and carried-forward items: top of `docs/superpowers/plans/2026-12-07-books-phase-3a-reading-the-books.md`.

## Decisions

Items marked *(user)* were answered by the user on 2026-12-08. Everything else is a ruling made in this plan, open to change at review.

1. ***(user)* No approval in 3b.** Every manual entry posts as POSTED at once. No `manualEntryApprovalLimit`, no `journal:approve`; PENDING_APPROVAL and REJECTED stay unused. The two 3a carried-forward items about pending numbers and REJECTED immutability move to a `docs/gaps.md` entry "Manual entry approval (deferred)".
2. ***(user)* Line currency.** Each line is USD, LYD or AED. USD: rate fixed at 1, hidden. LYD and AED: the rate box shows **units of the line currency per USD** (what `JournalLine.rate` stores), prefilled with the entry date's cash rate and editable. USD value = `amount ÷ rate`, rounded half-up to cents.
3. **Default rate.** `perUsdRate(currency, date): Promise<Prisma.Decimal | null>` in `modules/books/manual.ts`: USD → 1; otherwise `rateOn("USD", date) ÷ rateOn(currency, date)` to 6 places (`rateOn` returns 1 for the base currency, so this works whatever the base is). Null when either rate is missing (`FxError("NO_RATE")`). Cash rates only: `rateOn` reads the cash rate table; never `todaysBankRate`.
4. **Balancing.** The entry may be saved only when |Σ debit USD − Σ credit USD| ≤ 0.005 × number of lines, the same tolerance `postJournal` uses; any remaining cent goes to the `rounding` account inside `postJournal`. The form shows the gap live and disables Save above it; the server relies on `postJournal`'s `UNBALANCED`.
5. ***(user)* Users add accounts.** User accounts: `isControl: false`, `currency: null`, `systemKey` = `user:{code}`. `isUserAccount(a) = a.systemKey.startsWith("user:")`. Code ranges per type, in `lib/ledger/chart.ts` as `USER_CODE_RANGES`: ASSET 1500–1999, LIABILITY 2500–2999, EQUITY 3300–3899, INCOME 4400–4799, EXPENSE 7000–7999 (none overlaps a system or generated code). The form suggests the next free code in the range; the user may type another inside the range.
6. **Type and code are fixed at creation** (simpler than "fixed once used"; nothing needs changing them). Arabic and English names can be renamed at any time. There is no delete, in the service or the UI. System, cash and expense accounts cannot be renamed here (`NOT_USER_ACCOUNT`); cash and expense accounts follow their bank account or category as today.
7. **Which accounts a manual entry may use:** every `LedgerAccount` with `isControl = false` (system non-control accounts, expense-category accounts, user accounts). `postableAccounts()` calls `ensureChart(prisma)` first so every system account and expense category is pickable even if nothing has posted to it yet. The server refuses a control account with `CONTROL_ACCOUNT` regardless of what the form sent.
8. **Manual entry rules.** At least 2 lines (`TOO_FEW_LINES`); reason required, trimmed, non-empty; date not in the future (end of today in the business timezone, as banking's `rejectFutureDate`), empty date = now, a date-only value parses as banking's `valueDateOf` does; `kind: "MANUAL"`, `sourceType`/`sourceId` null, `createdById` = the user. No line tags (no party, product, warehouse, bank account or employee: every taggable account is a control account).
9. **Journal OFF refuses.** `postManualEntry` and `reverseManualEntry` throw `JOURNAL_OFF` when `AppSettings.journalMode` is OFF (read it as `modeOf` in `lib/ledger/shadow.ts` does). Owner money does not need this: it posts through `postSource`, which already does nothing when OFF and records a `JournalFailure` in SHADOW.
10. **Reverse.** Only on an entry with `kind = MANUAL`, `status = POSTED` and no reversal (`NOT_MANUAL`, and `reverseJournal`'s own `LEDGER_ALREADY_REVERSED`). Reason required. Dated now. A reversal of a manual entry is not itself reversible (`reverseJournal` already refuses REVERSAL).
11. **Permission `journal:manual`**: "Post and reverse manual journal entries, and add or rename accounts". The Administrator role gets it when `pnpm db:seed:rbac` is re-run at release. Pages that write also require `books:read` (the nav and the read pages already need it).
12. **Audit actions** (add to `lib/audit-actions.ts`): `ledger-account.create`, `ledger-account.update`, `journal-entry.create`, `journal-entry.reverse`. Entity types `LedgerAccount` and `JournalEntry`; `entityRef` = account code or entry number.
13. **Owner money** *(user: one owner)*: new `AccountTxnType` values `OWNER_IN` ("Owner deposit" / "إيداع المالك") and `OWNER_OUT` ("Owner withdrawal" / "سحب المالك"). They are two new kinds in the existing "Add transaction" dialog on a bank account (`modules/banking/components/manual-txn-dialog.tsx`), amount + date + reference + note, no party. Permission `banking:manual-entry`. `sourceType: "MANUAL"` on the cash row, so `reverseManualTransaction` undoes them unchanged. The overdraft guard in `postTransaction` applies to a withdrawal like any other money out.
14. **Owner money in the journal**: `manualCash` books `OWNER_IN` as debit cash / credit `ownerCapital`, `OWNER_OUT` as debit `ownerDrawings` / credit cash, both at the row's USD (`usdOf` at stored rates). A reversal row keeps its original's type with the opposite sign, so the same lines come out flipped, as for `MANUAL_IN`. `CASH_SOURCES` maps both to `["MANUAL_CASH"]`; the loader's and replay's `MANUAL_CASH_TYPES` gain both.
15. **Owner money in reports**: it is real cash that moved, so `getCashFlowThisMonth` counts it (it is not added to that function's `notIn` list), exactly as it counts `MANUAL_IN`/`MANUAL_OUT`. It never reaches profit: no P&L figure reads bank transaction types, and in the journal it lands on equity accounts.
16. **Pages.**
    - Journal list (`/books/journal`): a "New entry" button in the `PageHeader` actions when the viewer has `journal:manual`.
    - New entry (`/books/journal/new`): `guardPage("books:read", "journal:manual")`; client form `components/books/manual-entry-form.tsx`; on success, redirect to the new entry's page.
    - Entry page (`/books/journal/[id]`): a "Reverse" button through `ConfirmAction` with a required reason, shown when the viewer has `journal:manual` and the entry is reversible (Decision 10).
    - Accounts page (`/books/accounts`): a "New account" button (dialog) when the viewer has `journal:manual`; user accounts show even with no posted line (balance 0.00), and carry a small "user account" mark.
    - Ledger page (`/books/accounts/[id]`): a "Rename" button (dialog) for user accounts when the viewer has `journal:manual`.
17. **Labels.** The source column shows "قيد يدوي" / "Manual entry" for an entry with `kind = MANUAL` and no source, instead of the empty cell 3a shows (`resolveEntrySources` stays untouched; the label is chosen in the column renderer from `kind`).

## Global Constraints

- One migration only: `20261208100000_owner_money` (`ALTER TYPE "AccountTxnType" ADD VALUE 'OWNER_IN'; ALTER TYPE "AccountTxnType" ADD VALUE 'OWNER_OUT';`). Run `npx prisma generate` after it.
- No change to `postJournal`, `reverseJournal`, the journal triggers, or any existing posting rule's output. `manualCash` gains two branches; existing types book exactly as before.
- Money is `Prisma.Decimal` end to end; amounts cross the action boundary as strings. No `Number()` on an amount, client or server (the form's live indicator uses `Prisma.Decimal` via `decimal.js` the way other forms do, or the project's existing client-side decimal helper).
- Every mutation goes through `command()` in `lib/command.ts` (permission → transaction → handler → audit).
- Arabic is the primary language; every label in both `lib/i18n/dictionaries/ar.ts` and `en.ts` (`books` block, and `banking.txnType` / `banking.manual.kinds` for owner money).
- Pages follow the page template layer; confirmations use `ConfirmAction`; never `window.confirm`.
- Never run migrations, seeds or psql against the database in `.env` (a production copy). `pnpm test` migrates `makhzan_test`.
- Run the suite as `TZ=UTC pnpm test`. TDD: see each new test fail first. `pnpm tsc --noEmit` and `pnpm lint` (0 errors) before the final commit. `pnpm build` must pass.
- Service tests set the journal mode explicitly: `prisma.appSettings.update({ where: { id: "app" }, data: { journalMode: "SHADOW" } })`, and use `asUser([...])` from `tests/helpers/auth`.
- After code changes run `graphify update .`. Never commit `graphify-out`. Push, merge and deploy nothing.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **An LYD line whose USD rounds**: three lines of 1,000 LYD debit against one line of 3,000 LYD credit at 6.5 differ by a cent after rounding; the entry must still post, with the cent on Rounding, and the form must allow Save. (Task 2, "LYD lines that round post with a rounding cent".)
2. **A control account sent by a tampered form** (e.g. receivables' id) is refused by the server, not just hidden from the picker. (Task 2, "a control account is refused even if posted directly".)
3. **Reversing twice, or reversing an automatic entry**, is refused with a readable error and writes nothing. (Task 2, "reverse refuses an auto entry and a second reversal".)
4. **An owner withdrawal bigger than the balance** is refused by the overdraft guard like any other money out, and undoing an owner deposit posts the mirror lines so owner's capital nets to zero. (Task 4, "a withdrawal above the balance is refused" and "undoing a deposit nets capital to zero".)
5. **The nightly check after owner money**: the cash account in its own currency still equals `BankAccount.balance`, and replay posts owner rows written while the journal was OFF. (Task 4, "replay posts owner rows and the journal check passes".)

---

### Task 1: User accounts and the `journal:manual` permission

**Files:**
- Modify: `lib/ledger/chart.ts` (add `USER_CODE_RANGES`)
- Modify: `lib/rbac/permissions.ts` (add `journal:manual`)
- Modify: `lib/audit-actions.ts` (the four actions of Decision 12)
- Create: `modules/books/accounts.ts`, `modules/books/schema.ts`, `modules/books/actions.ts`
- Modify: `modules/books/ledger.ts` (`listAccountBalances` includes user accounts with no lines), `modules/books/account-columns.tsx` (user mark)
- Create: `components/books/account-dialog.tsx` (create and rename, one dialog)
- Modify: `app/(app)/books/accounts/page.tsx`, `app/(app)/books/accounts/[id]/page.tsx`
- Modify: `lib/i18n/dictionaries/ar.ts`, `en.ts`
- Test: `tests/books/accounts.test.ts`

**Interfaces:**
- Produces:
  - `USER_CODE_RANGES: Record<LedgerAccountType, readonly [number, number]>`
  - `class BooksError extends Error { code: BooksErrorCode }` in `modules/books/accounts.ts`, `BooksErrorCode` = `"CODE_OUT_OF_RANGE" | "CODE_TAKEN" | "NOT_USER_ACCOUNT" | "ACCOUNT_NOT_FOUND" | "CONTROL_ACCOUNT" | "TOO_FEW_LINES" | "FUTURE_DATE" | "NO_RATE" | "JOURNAL_OFF" | "NOT_MANUAL"` (Task 2 uses the rest)
  - `isUserAccount(a: { systemKey: string }): boolean`
  - `nextUserCode(type: LedgerAccountType): Promise<string>`
  - `createUserAccount(input: { type: LedgerAccountType; code?: string; name: string; nameEn?: string | null }): Promise<{ id: string; code: string }>`
  - `renameUserAccount(id: string, input: { name: string; nameEn?: string | null }): Promise<void>`
  - `postableAccounts(): Promise<{ id: string; code: string; name: string; nameEn: string | null; type: LedgerAccountType }[]>` (ordered by code)

- [ ] **Step 1: Write the failing tests** in `tests/books/accounts.test.ts`:
  - "suggests the next free code per type": empty DB → `nextUserCode("ASSET") === "1500"`; after creating 1500 → `"1501"`; `nextUserCode("EXPENSE") === "7000"`.
  - "creates a non-control account with a user key": `createUserAccount({ type: "EXPENSE", name: "إهلاك" })` → row has `code "7000"`, `systemKey "user:7000"`, `isControl false`, `currency null`.
  - "refuses a code outside the range or taken": `code: "1200"` on ASSET → `CODE_OUT_OF_RANGE`; `code: "abc"` → `CODE_OUT_OF_RANGE`; the same code twice → `CODE_TAKEN`.
  - "renames a user account but never a system one": rename changes `name`/`nameEn`; `renameUserAccount(await systemAccountId(prisma, "sales"), …)` → `NOT_USER_ACCOUNT`.
  - "postable accounts are exactly the non-control ones": contains `sales`, `rounding`, `ownerCapital`, an expense category's account and the user account; contains no `receivables`, `stock` or cash account.
  - "needs journal:manual": `asUser(["books:read"])` → `createUserAccount` throws `ForbiddenError`.
  - "a user account with no lines shows on the accounts list with a zero balance" (`listAccountBalances`).
- [ ] **Step 2: Run** `TZ=UTC pnpm test tests/books/accounts.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `USER_CODE_RANGES`, the permission, the audit actions, and `modules/books/accounts.ts`. Creation takes `pg_advisory_xact_lock(hashtext('ledger-account-code'))`, the same lock `generatedAccountId` uses, then checks range and uniqueness. `createUserAccount` and `renameUserAccount` are `command()`s with permission `journal:manual`; `postableAccounts` enforces `books:read`. zod schemas in `modules/books/schema.ts` (`type` enum, `code` optional digits, `name` trimmed non-empty).
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: UI.** Server actions in `modules/books/actions.ts` mapping `BooksError` codes to field messages (pattern: `modules/banking/actions.ts`). `AccountDialog` in create mode (type select, code prefilled from `nextUserCode` and re-suggested when the type changes, names) on the accounts page, and in rename mode (names only) on a user account's ledger page; both buttons only when `can(user, "journal:manual")`. Labels in both dictionaries.
- [ ] **Step 6:** `pnpm tsc --noEmit`, then commit: `feat(books): user accounts and the journal:manual permission`.

### Task 2: Manual entry service

**Files:**
- Create: `modules/books/manual-math.ts` (pure, client-safe), `modules/books/manual.ts`
- Modify: `modules/books/schema.ts`
- Test: `tests/books/manual-math.test.ts`, `tests/books/manual.test.ts`

**Interfaces:**
- Consumes: `BooksError`, `postableAccounts` (Task 1); `postJournal`, `reverseJournal` (`lib/ledger`); `rateOn`, `FxError` (`lib/fx.ts`).
- Produces:
  - `type ManualLine = { accountId: string; side: "DEBIT" | "CREDIT"; amount: string; currency: Currency; rate: string }`
  - `lineUsd(l: Pick<ManualLine, "amount" | "currency" | "rate">): Prisma.Decimal | null` (null when amount or rate is not a positive number; USD ignores `rate`)
  - `entryTotals(lines): { debit: Prisma.Decimal; credit: Prisma.Decimal; gap: Prisma.Decimal; balanced: boolean }` (`balanced` = every line valid, ≥ 2 lines, one debit and one credit at least, |gap| ≤ 0.005 × lines)
  - `perUsdRate(currency: Currency, date: Date): Promise<Prisma.Decimal | null>` (Decision 3)
  - `postManualEntry(input: { date?: string; reason: string; lines: ManualLine[] }): Promise<{ id: string; number: string }>`
  - `reverseManualEntry(entryId: string, input: { reason: string }): Promise<{ id: string; number: string }>`

- [ ] **Step 1: Write the failing tests.**
  `tests/books/manual-math.test.ts`:
  - "USD line ignores the rate": `lineUsd({ amount: "100", currency: "USD", rate: "7" })` equals `100`.
  - "LYD line divides by the rate to the cent": `lineUsd({ amount: "3000", currency: "LYD", rate: "6.5" })` equals `461.54`.
  - "balanced allows a rounding cent": three debits of 1,000 LYD and one credit of 3,000 LYD at 6.5 → `gap` is `0.01` in absolute value and `balanced` is true; debit 100 USD against credit 90 USD → `balanced` false.
  `tests/books/manual.test.ts` (journal mode SHADOW, `asUser(["books:read", "journal:manual"])` unless stated):
  - "posts a balanced manual entry": debit a user expense account $50, credit `ownerCapital` $50 → entry has `kind MANUAL`, `status POSTED`, `sourceType null`, the reason, `createdById` = the user, two lines.
  - "stores the line currency and rate": one 650 LYD line at 6.5 → line `amount 650`, `currency LYD`, `rate 6.5`, `debitUsd 100`.
  - "LYD lines that round post with a rounding cent": Review Focus 1's entry posts, and one extra line sits on the `rounding` account with 0.01.
  - "a control account is refused even if posted directly": a line on `receivables` → `CONTROL_ACCOUNT`, and `journalEntry.count()` is unchanged.
  - "refuses one line, a blank reason, a future date and an unbalanced entry": `TOO_FEW_LINES`; zod error on reason; `FUTURE_DATE` for tomorrow; `JournalError` `UNBALANCED` for $100 against $90.
  - "refuses while the journal is OFF": mode OFF → `JOURNAL_OFF`.
  - "fills a missing LYD rate from the cash rate of the entry date": rate `""` and a cash USD rate of 6.4 on file for that date → line `rate 6.4`; with no rate on file → `NO_RATE`.
  - "reverses a manual entry once": `reverseManualEntry` posts a `REVERSAL` with sides swapped and `reversesId` set; a second call → `LedgerError` `LEDGER_ALREADY_REVERSED`.
  - "reverse refuses an auto entry and a second reversal": an entry posted with `kind: "AUTO"` → `NOT_MANUAL`.
  - "needs journal:manual": `asUser(["books:read"])` → `ForbiddenError` for both functions.
- [ ] **Step 2: Run** both files. Expected: FAIL (modules not found).
- [ ] **Step 3: Implement** `manual-math.ts` (no server imports; `Prisma.Decimal` from the client-safe decimal import the project's forms already use), then `manual.ts`: both functions are `command()`s with permission `journal:manual` and audit actions `journal-entry.create` / `journal-entry.reverse`. The input is parsed with the zod schema in `modules/books/schema.ts` first (a `ZodError` propagates, as in the other services). In the handler: mode check (Decision 9), load every line's account in one query (missing → `ACCOUNT_NOT_FOUND`, control → `CONTROL_ACCOUNT`), fill blank rates with `perUsdRate` at the entry date (`NO_RATE` when null), then `postJournal(tx, { kind: "MANUAL", lines: [...] })` with `debitUsd`/`creditUsd` = `lineUsd`. Reverse: load the entry, `kind !== "MANUAL"` → `NOT_MANUAL`, then `reverseJournal(tx, { entryId, date: new Date(), reason, createdById })`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5:** commit `feat(books): manual journal entries and their reversal`.

### Task 3: Manual entry pages

**Files:**
- Create: `app/(app)/books/journal/new/page.tsx`, `components/books/manual-entry-form.tsx`, `components/books/reverse-entry-button.tsx`
- Modify: `modules/books/actions.ts`, `app/(app)/books/journal/page.tsx`, `app/(app)/books/journal/[id]/page.tsx`, `modules/books/entry-columns.tsx` (Decision 17), `lib/i18n/dictionaries/ar.ts`, `en.ts`
- Test: `tests/books/manual-entry-form.test.tsx`

**Interfaces:**
- Consumes: `postManualEntry`, `reverseManualEntry`, `entryTotals`, `lineUsd`, `perUsdRate`, `postableAccounts` (Tasks 1–2).
- Produces: `postManualEntryAction(formState, formData)` and `reverseManualEntryAction(entryId, formState, formData)` in `modules/books/actions.ts`; the form posts the lines as a JSON string field `lines`, parsed with the Task 2 zod schema.

- [ ] **Step 1: Write the failing component tests** in `tests/books/manual-entry-form.test.tsx` (pattern: `tests/banking/transfer-form-reset.test.tsx`):
  - "starts with two lines and Save disabled".
  - "shows the USD of an LYD line and the live difference": typing 650 LYD at 6.5 debit shows `100.00`; with no credit line filled, the difference shows `100.00` and Save stays disabled; filling a 100 USD credit makes Save enabled.
  - "hides the rate for USD and prefills it for LYD": switching a line to LYD fills the rate from the `rates` prop (`{ LYD: "6.5", AED: "1.77" }`, units per USD); switching back to USD hides it.
  - "lists only the accounts it is given": the picker shows the `accounts` prop and nothing else.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The page loads `postableAccounts()` and the per-USD rate of each non-USD currency for today with `perUsdRate`, passing nulls through as empty rate boxes.
  - The form: date, reason, a line table (account, debit or credit, amount, currency, rate, USD), add and remove line (minimum 2), the totals row and the difference from `entryTotals`, and Save disabled unless `balanced`.
  - On success the action redirects to `/books/journal/{id}`.
  - Server errors map to field messages: `CONTROL_ACCOUNT`, `NO_RATE`, `FUTURE_DATE`, `UNBALANCED`, `JOURNAL_OFF`.
  - Reverse button: a `ConfirmAction` with a reason field, shown per Decision 16.
  - "New entry" header button on the journal list.
  - Decision 17's label.
- [ ] **Step 4: Run** the component tests and `TZ=UTC pnpm test tests/books`. Expected: PASS.
- [ ] **Step 5:** `pnpm tsc --noEmit`, `pnpm lint`; commit `feat(books): manual entry form, reverse button and new-entry action`.

### Task 4: Owner deposit and withdrawal

**Files:**
- Create: `prisma/migrations/20261208100000_owner_money/migration.sql`
- Modify: `prisma/schema/banking.prisma` (enum), `lib/ledger/rules/cash.ts` (`ManualCashFacts.type`, `manualCash`), `lib/ledger/rules/coverage.ts`, `lib/ledger/load/money.ts` and `lib/ledger/replay.ts` (`MANUAL_CASH_TYPES`), `modules/banking/schema.ts` (two kinds), `modules/banking/manual.ts` (`postManualTransaction`), `modules/banking/components/manual-txn-dialog.tsx`, `lib/i18n/dictionaries/ar.ts`, `en.ts` (`banking.txnType`, `banking.manual.kinds`)
- Test: `tests/ledger/rules/cash.test.ts` (extend), `tests/banking/owner-money.test.ts`

**Interfaces:**
- Consumes: nothing from Tasks 1–3.
- Produces: `AccountTxnType.OWNER_IN | OWNER_OUT`; `manualTxnInputSchema` kinds `"OWNER_IN"` and `"OWNER_OUT"`, each `{ kind, ...manualBase }`.

- [ ] **Step 1: Write the failing tests.**
  Rules (`tests/ledger/rules/cash.test.ts`):
  - "owner deposit credits capital": `manualCash({ type: "OWNER_IN", amountDelta: 650 LYD, exchangeRate: 1, usdRate: 6.5, credits: [] … })` → debit cash 100 / credit `ownerCapital` 100.
  - "owner withdrawal debits drawings": `OWNER_OUT`, −650 → debit `ownerDrawings` 100 / credit cash 100.
  - "owner rows move no party": `credits` non-empty → `RuleError` `INVALID_FACTS`.
  Service (`tests/banking/owner-money.test.ts`, mode SHADOW, `asUser(["banking:read", "banking:manual-entry"])`, an LYD account with a cash rate on file):
  - "records an owner deposit and posts it": `postManualTransaction({ kind: "OWNER_IN", accountId, amount: "650" })` → balance +650, row type `OWNER_IN`, `sourceType "MANUAL"`, one journal entry `MANUAL_CASH` crediting `ownerCapital`.
  - "a withdrawal above the balance is refused": the overdraft `BankError`; nothing posted.
  - "undoing a deposit nets capital to zero": `reverseManualTransaction` on the deposit → `ownerCapital` journal balance 0.
  - "replay posts owner rows and the journal check passes": with mode OFF, record a deposit and a withdrawal; switch to SHADOW; run the replay as `tests/ledger/replay.test.ts` does → both rows posted, and the journal checks report no failure.
- [ ] **Step 2: Run** both files. Expected: FAIL (enum value unknown).
- [ ] **Step 3: Implement.**
  - Write the migration (the two `ALTER TYPE ... ADD VALUE` lines), add the enum values, run `npx prisma generate`.
  - `manualCash`: `OWNER_IN` → credit `{ system: "ownerCapital" }`; `OWNER_OUT` → credit `{ system: "ownerDrawings" }`. Both for the cash line's `usd`, where a negative USD flips to a debit as `line()` already does, and both refuse non-empty `credits`.
  - `CASH_SOURCES` entries, and both `MANUAL_CASH_TYPES` lists.
  - The two schema kinds.
  - `postManualTransaction`: a branch for the two kinds that calls `postTransaction` with type `OWNER_IN`/`OWNER_OUT`, `amountDelta` = +/− magnitude, `sourceType "MANUAL"`, no counterparty, then `postSource(tx, "MANUAL_CASH", txn.id, …)`. Permission stays `banking:manual-entry` (the existing `enforce` line already covers every kind other than ADJUSTMENT).
  - The dialog gets the two kinds, with amount, date, reference and note and no party field.
  - Labels (Decision 13) in both dictionaries.
- [ ] **Step 4: Sweep.** `grep -rn "MANUAL_OUT" --include=*.ts --include=*.tsx modules lib components app` and confirm every list or switch over `AccountTxnType` either handles the new values or does not need to. `pnpm tsc --noEmit` must pass (the `Record<AccountTxnType, …>` maps and the dictionaries fail the build until filled).
- [ ] **Step 5: Run** `TZ=UTC pnpm test tests/ledger tests/banking tests/reconcile`. Expected: PASS.
- [ ] **Step 6:** commit `feat(banking): owner deposit and withdrawal, posted to owner's capital and drawings`.

### Task 5: Docs, gaps and the full check

**Files:**
- Modify: `docs/how-it-works/books.md` (new section "Manual entries and owner money"), `docs/gaps.md` (entries: "Manual entry approval (deferred)" carrying the two 3a items; "Partners in owner money"; "Fixed-asset register"), `docs/superpowers/handoff-2026-11-28-books.md` (3b state), runbook §3.4 (`pnpm db:seed:rbac` again for `journal:manual`; one migration)

- [ ] **Step 1:** write the docs above. Each gap entry has What / Why deferred / When to revisit.
- [ ] **Step 2:** `TZ=UTC pnpm test` (whole suite), `pnpm tsc --noEmit`, `pnpm lint`, `pnpm build`. Expected: all green, 0 lint errors.
- [ ] **Step 3:** `graphify update .`, then commit `docs(books): 3b manual entries and owner money`.

## Release notes (for the user, not the executor)

- One migration (`20261208100000_owner_money`), no backfill. After deploy: `pnpm db:seed:rbac` so the Administrator role gets `journal:manual`.
- Manual entries are refused while the journal is OFF, so they appear only once the journal is in SHADOW. Owner deposits and withdrawals work in every mode, like every other bank row.
- Phase 3b cannot reach production until Phases 1 and 2 are there.

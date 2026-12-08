# Books Phase 3c: Month close and revaluation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user with `books:close` can close the earliest open, fully ended month. The close runs automatic checks, posts a month-end revaluation of every LYD and AED money balance (reversed on the 1st of the next month), and locks the month. The super admin can reopen the latest closed month with a reason. Once a month is closed, new documents dated in it are refused with a readable message, and corrections, undos and late discounts of older documents post on the first day of the first open month.

**Architecture:** Three layers.
- `lib/ledger/periods.ts`: pure period arithmetic plus "first open date" lookups, used by `lib/ledger/shadow.ts` to move reversal and repost dates out of closed months in one place.
- `lib/ledger/revaluation.ts`: computes and posts the revaluation from the journal itself, incrementally, so a reopen and re-close only posts the difference.
- `modules/books/periods.ts`: the close and reopen commands and the Periods page data.

A sweep maps the closed-month refusal to a readable form error in every module whose actions post.

**Tech Stack:** Next.js App Router, Prisma 7, PostgreSQL 17, `Prisma.Decimal`, Vitest against `makhzan_test`.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`. The relevant parts:
- "Phase 3: Running the books": the **Month close** and **Month-end revaluation** bullets.
- "Changes to earlier decisions": late discounts in the current month, plus the four 2026-12-08 entries.
- The phase split, and the 3c items carried forward, are at the top of `docs/superpowers/plans/2026-12-07-books-phase-3a-reading-the-books.md`.

## Decisions

Items marked *(user)* were answered by the user on 2026-12-08. Everything else is a ruling made in this plan, open to change at review.

1. ***(user)* Reopen is super admin only** (`CurrentUser.isSuperAdmin`), needs a reason (trimmed, non-empty), and is audited. Only the **latest closed** month can be reopened (`NOT_LATEST_CLOSED`).
2. ***(user)* A new document dated in a closed month is refused.** Posting already throws `PERIOD_CLOSED` from `postJournal`, and `guarded` in `lib/ledger/shadow.ts` re-throws it in every mode. What 3c adds is the readable message in every action (Decision 13).
3. ***(user)* The checklist is automatic only.** Closing period `M` requires all of the following:
   - (a) the journal mode is not OFF (`JOURNAL_OFF`);
   - (b) `M` has ended: `M` is before the current business month (`PERIOD_NOT_ENDED`);
   - (c) `M` is not already closed (`ALREADY_CLOSED`);
   - (d) every period from the **first journal period** (the smallest `JournalEntry.period`, or `M` itself when the journal is empty) up to `M − 1` is closed (`EARLIER_OPEN`);
   - (e) there are no unresolved `JournalFailure` rows of any date (`OPEN_FAILURES`);
   - (f) every check in `JOURNAL_CHECKS` passes when run live inside the close transaction (`CHECKS_FAILED`). The check is `runChecks(tx, JOURNAL_CHECKS)` from `lib/reconcile/run.ts`.
   - (g) a cash rate exists at `M`'s last moment for every currency the revaluation needs (`NO_RATE`).

   An empty month (no entries) closes like any other.
4. **Months close in order.** Only the earliest open, ended month shows a Close button. Rows of `AccountingPeriod` are upserted on close (`closedAt`, `closedById`) and set back to `closedAt: null, closedById: null` on reopen.
5. **Period arithmetic** (`lib/ledger/periods.ts`, pure apart from the lookups):
   - `periodStart(period, tz): Date` is the first instant of the month in the business timezone.
   - `periodEnd(period, tz): Date` is `periodStart(nextPeriod(period), tz)` minus 1 ms.
   - `nextPeriod(p)` and `prevPeriod(p)` move one month.
   - `currentPeriod(now, tz)` uses the same logic as `periodOf` in `lib/ledger/post.ts`.

   Each of these must satisfy `periodOf(periodStart(p)) === p` and `periodOf(periodEnd(p)) === p` for every month, including in a UTC+2 timezone. Build them on the business-timezone helpers already in `lib/reports/period.ts` (`businessDayStart`) or `lib/calendar`, rather than new date arithmetic.
6. **First open date.** `firstOpenDate(tx, date): Promise<Date>` returns `date` if its period is open. Otherwise it returns `periodStart` of the first period after it that has no closed `AccountingPeriod` row. It is used at exactly three places in `lib/ledger/shadow.ts`:
   - `unpost()` dates the reversal at `firstOpenDate(args.date)`. This covers `unpostSource`, `repostSource` and `repostIfPosted`, and so every undo path: `deleteExpense`, `reverseLoan`, transfer undo, discount undo and landed-cost delete.
   - `post()` dates the entry at `firstOpenDate(entry.date)` when the action is **REPOST** (rate corrections and reposts).
   - `post()` dates the entry at `firstOpenDate(entry.date)` when the source type is **`INVOICE_DISCOUNT`** (the spec's late discount).

   A plain POST of any other source keeps its own date, so a new document in a closed month is refused (Decision 2). `post()` must know which action it serves, so pass the action through from `guarded`.
7. **Zero held amounts, for revaluation only.** `JournalEntryInput` gains `allowZeroAmount?: boolean`, and `postJournal` accepts `amount = 0` on a line only when `entry.kind === "REVALUATION"` or `entry.allowZeroAmount` is true. `reverseJournal` sets `allowZeroAmount: true` when the original's kind is REVALUATION. Every other entry keeps today's `amount must be above zero`. The rate on a zero-amount line is still the revaluation rate (positive).
8. **Revaluation scope.** These are the money accounts:
   - every `LedgerAccount` whose `systemKey` starts with `cash:`;
   - `receivables`, `customerCredit`, `payables`, `loansGiven`, `loansTaken`, `salaryAdvances`, `salariesToPay`, `expensesToPay` and `landedCostsToPay`.

   Lines are grouped by `(accountId, counterpartyId, employeeId, bankAccountId, currency)` with `currency <> 'USD'`, over POSTED entries of **every kind** with `period <= M`. For each group:
   - `H` = Σ `HELD_SQL` (the held amount);
   - `U` = Σ (`debitUsd − creditUsd`);
   - `target` = `H ÷ perUsd(currency, periodEnd(M))`, rounded half-up to cents;
   - `diff` = `target − U`.

   Groups where `H = 0` and `U ≠ 0` are included (they come out with `target` 0). Groups where `diff = 0` give no line.
9. **The revaluation entry.**
   - kind `REVALUATION`, `sourceType "REVALUATION"`, `sourceId` = `M`;
   - date `periodEnd(M)`, reason `"Month-end revaluation M"`;
   - one line per group: debit `diff` when it is positive, credit `|diff|` otherwise, `amount 0`, the group's currency, `rate = perUsd`, and the group's tags;
   - plus one line on `unrealisedFx` for `−Σdiff`, as a USD line with amount = its USD and rate 1. That line is left out when `Σdiff = 0`.

   The entry is then reversed at once with `reverseJournal(tx, { entryId, date: periodStart(nextPeriod(M)), reason: "Revaluation reversal M" })`. With no group lines nothing is posted, and the close still goes ahead. Because `U` already includes earlier revaluations of `M`, a re-close after a reopen posts only the change. The reversal lands in `M + 1`, which is open because only the latest closed month reopens.
10. **Per-USD rate.** Move `perUsdRate` from `modules/books/manual.ts` to `lib/fx.ts` as `perUsdRateOn(currency, date, db?)`, with the same behaviour (USD → 1, null on `NO_RATE`). `modules/books/manual.ts` imports it from there. Revaluation throws `BooksError("NO_RATE")` when it is null for a group's currency.
11. **Permission `books:close`**: "Close accounting months". The Administrator role gets it at re-seed. Audit actions `accounting-period.close` and `accounting-period.reopen` (entity type `AccountingPeriod`, `entityRef` = the period; the reopen reason goes in the audit row's meta or after). Both commands use `command({ permission: "books:close" })`. The reopen handler then also requires `user.isSuperAdmin`, or it throws `ForbiddenError`.
12. **Periods page** (`/books/periods`, nav entry "Periods" / "الفترات" after Trial balance, `books:read`):
    - **The table** lists one row per month, from the first journal period to the previous month. Columns: month, status (Open/Closed), closed by, closed at, and the revaluation entry number linked to its entry page.
    - **Closing:** the earliest open ended month has a **Close** action (shown with `books:close`). It opens a review on `/books/periods/[period]` showing:
      - each checklist item with pass/fail and the failing detail (for failed journal checks: the check title and failing row count);
      - the revaluation preview table (account, party or employee, currency, held amount, current USD, new USD, difference) and its total;
      - a **Close month** button through `ConfirmAction`, enabled only when every check passes.
    - **Reopening:** the latest closed month has a **Reopen** action, shown to super admins only. A reason field sits beside it and `ConfirmAction` asks before reopening. Enter must not submit (see `components/books/reverse-entry-button.tsx`).
    - **Journal off:** the journal-mode note shows when the mode is OFF.
13. **Readable closed-month refusal everywhere.** In each action file whose services post: `modules/banking/actions.ts`, `modules/invoices/actions.ts`, `modules/warehouses/actions.ts` and `modules/money/actions.ts`.
    - Every catch block that maps domain errors also maps `isPeriodClosed(error)` (from `lib/ledger/shadow.ts`) to the code `PERIOD_CLOSED`. It goes into the action's normal error shape: `_form`, or the `?error=` redirect where that action redirects.
    - Each module's `errors` dictionary block, in both languages, gains `PERIOD_CLOSED`: "هذا الشهر مغلق في الدفاتر. اختر تاريخًا في شهر مفتوح أو اطلب من المالك إعادة فتحه." / "That month is closed in the books. Pick a date in an open month, or ask the owner to reopen it."
    - Books' own actions already map it (3b).
14. **Labels.** `SOURCE_LABELS.REVALUATION` = "Month-end revaluation" / "إعادة تقييم نهاية الشهر". The journal kind label already exists.

## Global Constraints

- No migration. `AccountingPeriod`, `JournalKind.REVALUATION` and the period trigger already exist. If a task finds it needs one, it stops and reports.
- No change to any posting rule's lines or to the journal checks' SQL. `postJournal` changes only as Decision 7 says, and `shadow.ts` only as Decision 6 says.
- Money is `Prisma.Decimal` end to end. Raw SQL `numeric` comes back as a string and goes into `new Prisma.Decimal(...)`. Never call `Number()` on an amount.
- Every mutation goes through `command()` in `lib/command.ts`. Confirmations use `ConfirmAction`. Pages follow the page template layer. Every label goes in both `lib/i18n/dictionaries/ar.ts` and `en.ts`.
- Never run migrations, seeds or psql against the database in `.env` (a production copy). `pnpm test` migrates `makhzan_test`.
- Run the suite as `TZ=UTC pnpm test`, using TDD. Before the final commit, `pnpm tsc --noEmit` and `pnpm lint` must give 0 errors, and `pnpm build` must pass.
- Tests set the journal mode explicitly (`prisma.appSettings.update({ where: { id: "app" }, data: { journalMode: "SHADOW" } })`) and use `asUser([...])`. A super admin in tests is made the way `tests/helpers/auth` supports it (read it first).
- Push, merge and deploy nothing. Never commit `graphify-out`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Tripoli midnight.** An entry posted at 23:30 Tripoli on 31 March is in March. The revaluation is dated `periodEnd("2026-03")`, which `periodOf` must put in March, and its reversal in April. (Task 1, "period bounds round-trip in UTC+2".)
2. **Reopen, edit, re-close.** Close March, reopen it, add an LYD payment dated March, close again. The second revaluation posts only the change, and after it every group's USD at end of March equals held ÷ rate. (Task 2, "re-close posts only the difference".)
3. **A residue group.** A party's LYD balance is 0 but 0.01 USD is left over. The revaluation clears it to 0.00. (Task 2, "a zero-dinar group is cleared".)
4. **An undo across a close.** Deleting an expense whose entry is in a closed month reverses it on the first day of the first open month, and the deletion goes through. A brand-new expense dated in the closed month is refused with `PERIOD_CLOSED`. (Task 1, "an undo moves to the first open day, a new post is refused".)
5. **The checks after close.** After a close with revaluation, `runChecks(prisma, JOURNAL_CHECKS)` is all green, because zero-amount lines don't move held balances. (Task 2, "journal checks stay green after revaluation".)

---

### Task 1: Period helpers, dates out of closed months, zero-held allowance

**Files:**
- Create: `lib/ledger/periods.ts`
- Modify: `lib/ledger/shadow.ts` (Decision 6), `lib/ledger/post.ts` and `lib/ledger/reverse.ts` (Decision 7)
- Test: `tests/ledger/periods.test.ts`, `tests/ledger/closed-dates.test.ts`

**Interfaces:**
- Produces:
  - `periodStart(p: string, tz: string): Date`, `periodEnd(p: string, tz: string): Date`
  - `nextPeriod(p: string): string`, `prevPeriod(p: string): string`
  - `currentPeriod(now: Date, tz: string): string`
  - `isPeriodClosedRow(db, p: string): Promise<boolean>`
  - `firstOpenDate(db: LedgerDb, date: Date): Promise<Date>`
  - `JournalEntryInput.allowZeroAmount?: boolean`

- [ ] **Step 1: Write the failing tests.**
  - "period bounds round-trip in UTC+2": for every month of 2026 with tz `Africa/Tripoli`, `periodOf(periodStart(p)) === p`, `periodOf(periodEnd(p)) === p`, and `periodEnd(p) + 1ms === periodStart(nextPeriod(p))`. Also check `nextPeriod("2026-12") === "2027-01"` and `prevPeriod("2026-01") === "2025-12"`.
  - "first open date skips closed months": with March and April 2026 closed, a date in March gives `periodStart("2026-05")`, and a date in May is returned unchanged.
  - "an undo moves to the first open day, a new post is refused" (journal SHADOW):
    - record an expense dated 2026-03-10 with its payment, then close March by upserting the `AccountingPeriod` row directly;
    - `deleteExpense` succeeds, and the reversal entries are dated `periodStart("2026-04")`;
    - a new expense dated 2026-03-15 throws a period-closed error (`isPeriodClosed(e)`), and its business row is not written.
  - "a rate correction reposts on the first open day": a posted invoice in a closed month gets a cash-rate correction through `modules/money/service.ts`. The new entry and the reversal are both dated the first open day.
  - "a late discount posts in the first open month": a discount on an invoice dated in a closed month posts at `periodStart` of the first open month.
  - "zero amounts only for revaluation":
    - `postJournal` with an `amount 0` line and kind AUTO throws `INVALID_LINE`;
    - with kind REVALUATION it posts;
    - `reverseJournal` of that entry posts.
- [ ] **Step 2: Run them** (`TZ=UTC pnpm test tests/ledger/periods.test.ts tests/ledger/closed-dates.test.ts`). They should fail.
- [ ] **Step 3: Implement** Decisions 5, 6 and 7.
- [ ] **Step 4: Run them again.** They should pass. Then run `TZ=UTC pnpm test tests/ledger tests/banking tests/invoices tests/money` to confirm that nothing else moved.
- [ ] **Step 5:** commit `feat(ledger): period helpers, reversals and reposts leave closed months, zero amounts for revaluation`.

### Task 2: Revaluation

**Files:**
- Create: `lib/ledger/revaluation.ts`
- Modify: `lib/fx.ts` (add `perUsdRateOn`), `modules/books/manual.ts` (use it), `modules/books/source-labels.ts`
- Test: `tests/ledger/revaluation.test.ts`

**Interfaces:**
- Consumes: `periodEnd`, `periodStart`, `nextPeriod` (Task 1); `postJournal` and `reverseJournal`; `HELD_SQL`; `systemAccountId`.
- Produces:
  - `type RevaluationLine = { accountId: string; accountCode: string; accountName: string; counterpartyId: string | null; employeeId: string | null; bankAccountId: string | null; currency: Currency; held: Prisma.Decimal; usd: Prisma.Decimal; target: Prisma.Decimal; diff: Prisma.Decimal; rate: Prisma.Decimal }`
  - `computeRevaluation(tx, period: string): Promise<{ lines: RevaluationLine[]; total: Prisma.Decimal; missingRates: Currency[] }>`
  - `postRevaluation(tx, period: string, createdById: string | null): Promise<{ entryId: string; reversalId: string } | null>` (throws `BooksError("NO_RATE")` when `missingRates` is non-empty)
  - `perUsdRateOn(currency, date, db?)` in `lib/fx.ts`

- [ ] **Step 1: Write the failing tests.** Write journal rows with `postJournal` directly, as `tests/books/helpers.ts` does. Cash rates come from `ExchangeRate` rows dated before the month's end.
  - "revalues an LYD cash account": the cash account holds 650 LYD booked at 100 USD, and the end-of-March rate is 6.25. `diff` is +4.00. The entry debits the cash account 4.00 (amount 0, rate 6.25, bankAccountId tag) and credits `unrealisedFx` 4.00. The reversal is dated `periodStart("2026-04")` with the sides swapped.
  - "revalues party balances per party and currency": an LYD receivable for party A and an LYD payable for party B each get their own line carrying their `counterpartyId`. A USD receivable gets no line.
  - "revalues AED at the cross rate": `perUsd` for AED is `rate(USD) ÷ rate(AED)` at month end.
  - "a zero-dinar group is cleared": a receivable group with held 0 and USD 0.01 gives `diff` −0.01.
  - "re-close posts only the difference": post the revaluation for March, add an LYD cash line dated March, then compute again. Only the new line's group has a non-zero `diff`. After posting, every group's USD at end of March equals `round(held ÷ rate)`.
  - "journal checks stay green after revaluation": `runChecks(prisma, JOURNAL_CHECKS)` has no failures after `postRevaluation`, using a data set built through the services so that the checks are green before.
  - "nothing to revalue posts nothing": an all-USD journal makes `postRevaluation` return null.
  - "a missing rate is refused": no LYD rate on file, with an LYD group, throws `NO_RATE`.
- [ ] **Step 2: Run the tests.** They should fail.
- [ ] **Step 3: Implement** Decisions 8, 9, 10 and 14. Use one raw SQL query for the groups (`HELD_SQL`, `l` alias, `e."status" = 'POSTED' AND e."period" <= $1`). Load the account names in the same query.
- [ ] **Step 4: Run the tests.** They should pass. Also run `tests/books`.
- [ ] **Step 5:** commit `feat(ledger): month-end revaluation, incremental and reversed on the 1st`.

### Task 3: Close and reopen commands

**Files:**
- Create: `modules/books/periods.ts`
- Modify: `modules/books/accounts.ts` (`BooksErrorCode` gains `PERIOD_NOT_ENDED`, `ALREADY_CLOSED`, `EARLIER_OPEN`, `OPEN_FAILURES`, `CHECKS_FAILED`, `NOT_LATEST_CLOSED`, `NOT_CLOSED`), `lib/rbac/permissions.ts`, `lib/audit-actions.ts`
- Test: `tests/books/periods.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2; `runChecks` and `JOURNAL_CHECKS`.
- Produces:
  - `type CheckItem = { key: "mode" | "ended" | "order" | "failures" | "checks" | "rates"; ok: boolean; detail?: string }`
  - `listPeriods(): Promise<{ period: string; closedAt: Date | null; closedBy: string | null; revaluationEntry: { id: string; number: string } | null; canClose: boolean; canReopen: boolean }[]>` (`books:read`)
  - `reviewClose(period: string): Promise<{ checks: CheckItem[]; revaluation: Awaited<ReturnType<typeof computeRevaluation>> }>` (`books:read`)
  - `closePeriod(period: string): Promise<{ revaluationEntryId: string | null }>`
  - `reopenPeriod(period: string, input: { reason: string }): Promise<void>`

- [ ] **Step 1: Write the failing tests.**
  - "closes the earliest ended month and posts its revaluation": the `AccountingPeriod` row is closed with `closedById`, there is a revaluation entry and its reversal, and there is an audit row `accounting-period.close`.
  - "refuses each failed check": one test per code:
    - `JOURNAL_OFF`
    - `PERIOD_NOT_ENDED` (the current month)
    - `ALREADY_CLOSED`
    - `EARLIER_OPEN` (closing April while March is open)
    - `OPEN_FAILURES` (an unresolved `JournalFailure` row)
    - `CHECKS_FAILED` (make a bank balance disagree with the journal)
    - `NO_RATE`

    Each refusal must leave nothing written.
  - "an empty month closes": a month with no entries between two months that have them can be closed.
  - "reopen is super admin only, latest only, with a reason":
    - a user with `books:close` who is not super admin gets `ForbiddenError`;
    - the super admin reopening an earlier closed month gets `NOT_LATEST_CLOSED`;
    - a blank reason is a zod error;
    - a success clears `closedAt` and writes an audit row `accounting-period.reopen` that carries the reason.
  - "review lists every check and the preview": `reviewClose` returns all six `CheckItem` keys and the revaluation lines without writing anything.
  - "needs books:close": `asUser(["books:read"])` gets `ForbiddenError` from `closePeriod`.
- [ ] **Step 2: Run the tests.** They should fail.
- [ ] **Step 3: Implement** Decisions 1, 3, 4 and 11. `closePeriod` runs everything in one `command()` transaction:
  - take a `pg_advisory_xact_lock(hashtext('period-close'))`;
  - run the checks in order and throw the first failing code;
  - `postRevaluation`;
  - upsert the `AccountingPeriod` row.
- [ ] **Step 4: Run the tests.** They should pass.
- [ ] **Step 5:** commit `feat(books): close and reopen accounting months`.

### Task 4: Periods pages

**Files:**
- Create: `app/(app)/books/periods/page.tsx`, `app/(app)/books/periods/[period]/page.tsx`, `components/books/close-period-button.tsx`, `components/books/reopen-period-button.tsx`
- Modify: `modules/books/nav.ts`, `modules/books/actions.ts` (`closePeriodAction`, `reopenPeriodAction`, with the new codes mapped), `lib/i18n/dictionaries/ar.ts`, `en.ts`
- Test: `tests/books/period-buttons.test.tsx`

**Interfaces:**
- Consumes: Task 3's functions.

- [ ] **Step 1: Write the failing component tests.**
  - "close is disabled while a check fails".
  - "reopen needs a reason and Enter does not submit": copy the shape of `tests/books/reverse-entry-button.test.tsx`.
- [ ] **Step 2: Run the tests.** They should fail.
- [ ] **Step 3: Implement Decision 12.**
  - The page guards:
    - list page: `guardPage("books:read")`;
    - review page: `guardPage("books:read")`, with an invalid or out-of-range period giving `notFound()`.
  - The buttons show only with `can(user, "books:close")`; the reopen button also needs `user.isSuperAdmin`.
  - After a successful close or reopen, redirect to `/books/periods`.
- [ ] **Step 4: Run** the component tests and `tests/books`. They should pass.
- [ ] **Step 5:** run `pnpm tsc --noEmit` and `pnpm lint`, then commit `feat(books): periods page, close review and reopen`.

### Task 5: Readable closed-month refusal in every module

**Files:**
- Modify: `modules/banking/actions.ts`, `modules/invoices/actions.ts`, `modules/warehouses/actions.ts`, `modules/money/actions.ts`, and both dictionaries (each module's `errors` block)
- Test: `tests/books/closed-month-refusals.test.ts`

- [ ] **Step 1: Write the failing tests.** Journal SHADOW, with March closed by an upserted row. Each service call dated in March must throw an error that `isPeriodClosed` accepts, and must write no business row:
  - validating a sales invoice dated in March
  - a stock adjustment dated in March
  - a bank transfer dated in March
  - a manual receipt dated in March

  Then, for one action per module, call the server action with March-dated form data and assert that the result is `{ errors: { _form: ["PERIOD_CLOSED"] } }` (or the module's redirect equivalent). Use whatever action-calling pattern the existing action tests use. If no module has action tests, test the shared mapping helper instead.
- [ ] **Step 2: Run the tests.** They should fail on the action assertions.
- [ ] **Step 3: Implement Decision 13.** Grep each action file for the catch blocks that call posting services. Leave no catch block that maps domain errors without the period-closed branch.
- [ ] **Step 4: Run** the new test plus `tests/banking tests/invoices tests/warehouses tests/money`. They should pass.
- [ ] **Step 5:** commit `feat(books): closed-month refusals read clearly in every module`.

### Task 6: Docs, gaps and the full check

**Files:**
- Modify:
  - `docs/how-it-works/books.md`: new section "Closing a month and revaluation (Phase 3c)"
  - `docs/gaps.md`: entries for "Journal mode can be set to OFF after months are closed", and "Revaluation reads every money account; a new money account type must be added to its list"
  - `docs/runbook.md`: a new §3.6 "Releasing books 3c" with `pnpm db:seed:rbac` for `books:close`, no migration, and a rollback note saying rollback is safe (no schema change); revaluation entries stay in the journal
  - the handoff (`docs/superpowers/handoff-2026-11-28-books.md`): a 3c bullet, with "Next: 3d late landed costs"

- [ ] **Step 1:** Write the docs. Gap entries use the existing What / Why deferred / When to revisit shape.
- [ ] **Step 2:** Run `TZ=UTC pnpm test`, `pnpm tsc --noEmit`, `pnpm lint` and `pnpm build`. All must be green.
- [ ] **Step 3:** Run `graphify update .` if it is installed, then commit `docs(books): 3c month close and revaluation`.

## Release notes (for the user, not the executor)

- There is no migration. After deploying, run `pnpm db:seed:rbac` so the Administrator role gets `books:close`.
- Closing needs the journal ON (SHADOW or LIVE) and a cash rate for the month's last day. Close months oldest first. The first close after go-live covers the earliest journal month.
- Phase 3c can only reach production once Phases 1–3b are there.

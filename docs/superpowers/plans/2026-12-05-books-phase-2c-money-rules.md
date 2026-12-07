# Books Phase 2c: Money, salary and loan posting rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every remaining action that moves money or a party's balance gets a pure rule that turns its stored facts into balanced journal lines: expenses, salaries, advances, loans, transfers between own accounts, hand-entered movements, opening balances and party settlements.

**Architecture:** Same shape as 2b. Rules live in `lib/ledger/rules/`, take a plain facts object whose fields name their source columns, and return a `RuleEntry`. `postRule` writes it. Nothing in `modules/` calls them yet. The only database change is an employee tag on journal lines.

**Tech Stack:** TypeScript, `Prisma.Decimal`, Prisma 7, PostgreSQL 17, Vitest against `makhzan_test`.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`, "Phase 2: The journal", the **Code** part. Built on 2b (`docs/superpowers/plans/2026-12-02-books-phase-2b-posting-rules.md`). Live posting, the code that reads facts from rows, history replay and the nightly check are 2d.

**Before Task 1:** the 2b final-review fixes must be committed (they were uncommitted on 2026-12-05). Branch `feat/books-phase-2c-money-rules` from the tip of `feat/books-phase-2b-posting-rules`.

## Decisions

Items marked *(user)* were answered by the user on 2026-12-05. The rest are rulings, open to change at review.

1. **What clears at which USD value.**
   - **A document** (expense, payslip, loan) clears at the USD it was **booked** at, along the cumulative curve 2b's refunds use, so instalments add up to the booked USD exactly. The gap to the cash's own USD is `realisedFx`.
   - **A running balance** (salary advances, party balances moved by hand, cash accounts) moves at the **event's own rate**. What a rate move leaves behind is swept by Phase 3's month-end revaluation, which must therefore include `salaryAdvances` as well as the accounts the spec lists.
2. **An expense counts when it is recorded**, as the expense report does today. Dr the category's account, Cr `expensesToPay`. Paying it clears `expensesToPay`.
3. ***(user)* A salary counts in the month its payslip is for.** The entry is dated at the payslip's creation when that falls in its month. Created later, it takes noon UTC on the last day of the month. Created earlier, noon UTC on the first day. A month cannot take a payslip once it is closed.
4. ***(user)* The gap when changing currency between own accounts goes to `bankRateDifference`**, so it cancels the gain booked when a customer paid by transfer. Every other gap from an agreed rate (a party settlement, an expense paid in another currency) goes to `realisedFx`, as 2b already does for invoice payments. *That second part is a ruling, not the user's answer.*
5. ***(user)* A loan with no cash account is an old loan:** the other side is `openingBalances`. *Ruling, not the user's answer:* a repayment with no cash account means the debt was dropped, so the other side is `debtAdjustments`.
6. ***(user)* Hand corrections change profit, on their own lines:** `cashDifferences` for a bank or cash account, `debtAdjustments` for a party's balance.
7. **New accounts** (in `lib/ledger/chart.ts`):

   | key | code | type | control | name | nameEn |
   |---|---|---|---|---|---|
   | `expensesToPay` | 2120 | LIABILITY | yes | مصروفات مستحقة | Expenses to pay |
   | `salariesToPay` | 2130 | LIABILITY | yes | رواتب مستحقة | Salaries to pay |
   | `cashDifferences` | 5210 | EXPENSE | no | فروقات الصندوق | Cash differences |
   | `debtAdjustments` | 5220 | EXPENSE | no | تسويات الديون | Debt adjustments |

8. **Which party account.** RECEIVABLE → `receivables`. PAYABLE → `payables` when the party is a vendor (`ThirdParty.isVendor`), otherwise `customerCredit`. Loans use `loansGiven` and `loansTaken`.
9. **The 2d check compares groups**, per party and currency, because loans share `CreditBalance` with trade debt and a hand-entered receipt can pay down either: RECEIVABLE = `receivables` + `loansGiven`; PAYABLE = `payables` + `customerCredit` + `loansTaken`.
10. **Undoing things.**
    - **Transfers and loans:** `reverseJournal` on the original entry.
    - **Editing or deleting an unpaid expense:** `reverseJournal`, dated the old expense's date, then a fresh entry if it was edited.
    - **Manual entries:** not `reverseJournal`. The undo can land on the other side of the party's balance, so the same rule runs on the reversal's own rows. It is given the **original row's** `exchangeRate` and `usdRate`, so the pair cancels in USD.
11. **Employees are tagged.** `JournalLine` gains `employeeId`, because an employee is not a `ThirdParty`. Lines on `salaryAdvances` and `salariesToPay` carry it.
12. **Owner's capital and drawings wait for Phase 3**, which adds the bank transaction types they come from. The spec lists the rule in Phase 2, but there is no stored fact for it to read yet.

**Sources and dates** (2d's fact loaders read exactly these):

| Rule | sourceType / sourceId | Entry date |
|---|---|---|
| `recordExpense` | `EXPENSE` / Expense.id | Expense.date |
| `payExpense` | `EXPENSE_PAYMENT` / AccountTransaction.id | AccountTransaction.valueDate |
| `issuePayslip` | `PAYSLIP` / Payslip.id | Decision 3 |
| `paySalary` | `SALARY_PAYMENT` / SalaryPayment.id | SalaryPayment.date |
| `giveAdvance` | `SALARY_ADVANCE` / SalaryAdvance.id | SalaryAdvance.date |
| `repayAdvance` | `ADVANCE_REPAYMENT` / AdvanceRepayment.id | AdvanceRepayment.date |
| `giveLoan` | `LOAN` / Loan.id | Loan.date |
| `repayLoan` | `LOAN_REPAYMENT` / CreditEntry.id | CreditEntry.valueDate |
| `bankTransfer` | `BANK_TRANSFER` / AccountTransfer.id | AccountTransfer.valueDate |
| `manualCash` | `MANUAL_CASH` / AccountTransaction.id | AccountTransaction.valueDate |
| `partyEntry` | `PARTY_ENTRY` / CreditEntry.id | CreditEntry.valueDate |
| `partySettlement` | `PARTY_SETTLEMENT` / PartySettlement.id | PartySettlement.valueDate |

## Global Constraints

- Money is `Prisma.Decimal` end to end. No `Number()` on an amount. Round with `cents`.
- Rules are pure: no Prisma client, no `Date.now()`, no settings reads. Every facts field names its source column in a JSDoc comment.
- A missing stored figure or rate is `RuleError("MISSING_USD")`, never zero. Impossible facts are `RuleError("INVALID_FACTS")`.
- "Before" facts (`settledBefore`, `repaidBefore`, and 2b's `refundedBefore`) count earlier rows by `createdAt`, then `id`, never by value date. Live posting sees them in that order, so replay must too.
- Every rule test calls `expectBalanced` before any other assertion, and each rule has at least one test asserting its `sourceType` and `sourceId`.
- Lines are held in the row's own currency at `currencyPerUsd(...)`. Lines on income, expense and equity accounts are held in USD (`usdHeld`). Party lines carry `counterpartyId`, cash lines `bankAccountId`.
- Never run migrations, seeds or psql against the database in `.env` (a production copy). Migration SQL is hand-written, and `pnpm test` applies it to `makhzan_test`. Run `npx prisma generate` after the schema change.
- No screen, no setting, no service change, no visible change.
- TDD: see each test fail first. Run the full `pnpm test` before each commit. `pnpm tsc --noEmit` and `pnpm lint` (0 errors) before the final commit.
- After code changes run `graphify update .`. Never commit `graphify-out`. The executor pushes, merges and deploys nothing.

## Review Focus

1. **An LYD expense paid in parts after the rate moved.** `expensesToPay` must end at exactly zero. (Task 2, "two part payments clear exactly what was booked".)
2. **A July payslip created in August.** It must land in July. (Task 3, "a late payslip is dated in its own month".)
3. **A salary paid partly by deducting an advance.** Cash, the advance and the payslip must all come out right in one entry. (Task 3, "a payment with an advance deduction".)
4. **A receipt for more than the customer owes.** The debt clears and the rest becomes customer credit, never a negative debt. (Task 5, "a receipt above the debt opens customer credit".)
5. **Undoing a mistyped opening balance after the rate moved.** Nothing may be left in opening balances. (Task 5, "a reversed opening balance cancels in USD".)

---

### Task 1: Accounts, employee tag and shared helpers

**Files:**
- Create: `prisma/migrations/20261205100000_journal_employee_tag/migration.sql`
- Modify: `prisma/schema/ledger.prisma` (`JournalLine`), `prisma/schema/banking.prisma` (`Employee` back-relation)
- Modify: `lib/ledger/chart.ts`, `lib/ledger/post.ts`, `lib/ledger/reverse.ts`, `lib/ledger/rules/types.ts`, `lib/ledger/rules/post-rule.ts`, `lib/ledger/rules/lines.ts`, `lib/ledger/rules/returns.ts`
- Modify: `docs/runbook.md` §3.2 (`23 +` becomes `27 +`)
- Test: `tests/ledger/rules/lines.test.ts`, `tests/ledger/rules/post-rule.test.ts`, `tests/ledger/reverse.test.ts`

**Interfaces:**
- Produces, in `types.ts`: `AccountRef` gains `{ expense: string /* expenseCategoryId */ }`; `RuleLine` gains `employeeId?: string | null`. `Tags` in `lines.ts` gains `employeeId`.
- Produces, in `post.ts`: `JournalLineInput` gains `employeeId?: string | null`.
- Produces, in `lines.ts`:
  ```ts
  /** USD value of `amount` at stored rates, as lib/measure.ts froze it: cents(cents(amount × exchangeRate) ÷ usdRate). USD returns cents(amount). Null usdRate on another currency: MISSING_USD. */
  export function usdOf(amount: Prisma.Decimal, currency: Currency, exchangeRate: Prisma.Decimal, usdRate: Prisma.Decimal | null): Prisma.Decimal;
  /** The booked USD that settling `amount` clears, after `before` was already settled: c(before + amount) − c(before). INVALID_FACTS when total ≤ 0, amount ≤ 0, before < 0, or before + amount > total. */
  export function clearedUsd(bookedUsd: Prisma.Decimal, total: Prisma.Decimal, before: Prisma.Decimal, amount: Prisma.Decimal): Prisma.Decimal;
  ```
  where c(x) = `bookedUsd` when x ≥ total, else `cents(bookedUsd × x ÷ total)`.

- [ ] **Step 1: Write the failing tests**

`lines.test.ts`:
- `"usdOf measures like the stored columns"`: 1400 LYD, rate 1, usdRate 7.2 → 194.44. 100 USD, rate 7, usdRate 7 → 100.00. LYD with null usdRate throws `MISSING_USD`.
- `"clearedUsd instalments add up to the booked figure"`: booked 14.29, total 100, parts 33.33, 33.33, 33.34 → the sum is 14.29.
- `"clearedUsd refuses more than the total"`: total 100, before 70, amount 30.01 throws `INVALID_FACTS`.

`post-rule.test.ts`:
- `"postRule resolves an expense account and writes the employee tag"`: an entry with `{ expense: category.id }` on the debit and `salaryAdvances` with `employeeId` on the credit. The first line's `accountId` equals `expenseAccountId(prisma, category.id)`; the second line's `employeeId` is the employee's id.
- `"the 2c accounts exist"`: codes 2120, 2130, 5210, 5220 for the four keys.

`reverse.test.ts`:
- `"a reversal keeps the employee tag"`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run tests/ledger`
Expected: the new tests FAIL; the rest pass.

- [ ] **Step 3: Write the migration**

```sql
ALTER TABLE "JournalLine" ADD COLUMN "employeeId" TEXT;
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

Match it in the Prisma schema, then run `npx prisma generate`.

- [ ] **Step 4: Implement** the accounts (Decision 7), the tag through `postRule`, `postJournal` and `reverseJournal`, the `{ expense }` ref, and the two helpers. Replace the inline curve in `creditNoteRefund` with `clearedUsd`, keeping its existing checks and messages.

- [ ] **Step 5: Run the full suite**

Run: `pnpm test`
Expected: PASS, with no change to `returns.test.ts`.

- [ ] **Step 6: Commit**

```bash
git add prisma lib/ledger tests/ledger docs/runbook.md
git commit -m "feat(ledger): 2c accounts, employee tag and settlement helpers"
```

---

### Task 2: Expenses

**Files:**
- Create: `lib/ledger/rules/expenses.ts`
- Test: `tests/ledger/rules/expenses.test.ts`

**Interfaces:**
- Consumes: `clearedUsd`, `{ expense }` (Task 1).
- Produces:
  ```ts
  export type ExpenseFacts = {
    expenseId: string; date: Date; categoryId: string;
    amount: Prisma.Decimal; currency: Currency;
    exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null; amountUsd: Prisma.Decimal | null; // the Expense row's
  };
  export function recordExpense(f: ExpenseFacts): RuleEntry;

  export type ExpensePaymentFacts = {
    cashTxnId: string; date: Date;
    expense: Omit<ExpenseFacts, "expenseId" | "date" | "categoryId">;
    settledAmount: Prisma.Decimal | null;   // AccountTransaction.settledAmount, expense currency
    settledBefore: Prisma.Decimal;          // Σ settledAmount of the expense's earlier payments
    bankAccountId: string; accountCurrency: Currency;
    cashAmount: Prisma.Decimal;             // AccountTransaction.amountDelta, < 0
    cashExchangeRate: Prisma.Decimal; cashUsdRate: Prisma.Decimal | null; cashUsd: Prisma.Decimal | null; // amountDeltaUsd
  };
  export function payExpense(f: ExpensePaymentFacts): RuleEntry;
  ```
  `recordExpense`: Dr `{ expense: categoryId }`, Cr `expensesToPay`, both at `amountUsd`. `payExpense`: Dr `expensesToPay` at `clearedUsd`, Cr cash at `|cashUsd|`, gap to `realisedFx`.

- [ ] **Step 1: Write the failing tests**

- `"recording an expense books it to its category"`: 700 LYD at 7, 100.00 USD. Expect Dr category 100.00, Cr `expensesToPay` 100.00 held as 700 LYD at 7.
- `"two part payments clear exactly what was booked"`: that expense, paid 300 then 400 LYD at 7.2 (cash 41.67 and 55.56 USD). Expect Dr `expensesToPay` 42.86 then 57.14, and Cr `realisedFx` 1.19 then 1.58.
- `"a USD expense paid in dinars books the rate gap"`: 100 USD expense, cash −720 LYD at 7 (102.86 USD), `settledAmount` 100. Expect Dr `expensesToPay` 100.00, Dr `realisedFx` 2.86, Cr cash 102.86 held as 720 LYD.
- `"an expense with no USD figure is refused"`: `amountUsd: null` throws `MISSING_USD` from both rules.
- `"a payment that never stored what it settled is refused"`: `settledAmount: null` throws `MISSING_USD` (an old row lacking a figure, not impossible facts).

- [ ] **Step 2: Run** `pnpm vitest run tests/ledger/rules/expenses.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `expenses.ts`.
- [ ] **Step 4: Run** the file again, then `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add lib/ledger/rules/expenses.ts tests/ledger/rules/expenses.test.ts
git commit -m "feat(ledger): expense rules"
```

---

### Task 3: Payslips, salary payments and advances

**Files:**
- Create: `lib/ledger/rules/payroll.ts`
- Test: `tests/ledger/rules/payroll.test.ts`

**Interfaces:**
- Consumes: `clearedUsd`, `usdOf`, `employeeId` (Task 1).
- Produces:
  ```ts
  type Measured = { currency: Currency; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null };

  export type PayslipFacts = Measured & {
    payslipId: string; employeeId: string;
    period: string;          // Payslip.period, "YYYY-MM"
    createdAt: Date;
    createdPeriod: string;   // periodOf(createdAt, AppSettings.timezone)
    gross: Prisma.Decimal; grossUsd: Prisma.Decimal | null;
  };
  export function payslipDate(f: Pick<PayslipFacts, "period" | "createdAt" | "createdPeriod">): Date; // Decision 3
  export function issuePayslip(f: PayslipFacts): RuleEntry;

  export type SalaryPaymentFacts = Measured & {  // the SalaryPayment row's rates
    paymentId: string; date: Date; employeeId: string;
    payslip: Measured & { gross: Prisma.Decimal; grossUsd: Prisma.Decimal | null };
    settledBefore: Prisma.Decimal;   // Σ amount + advanceDeduction of the payslip's earlier payments
    amount: Prisma.Decimal; amountUsd: Prisma.Decimal | null; bankAccountId: string | null;
    advanceDeduction: Prisma.Decimal;
  };
  export function paySalary(f: SalaryPaymentFacts): RuleEntry;

  export type AdvanceFacts = Measured & {
    id: string; date: Date; employeeId: string; bankAccountId: string;
    amount: Prisma.Decimal; amountUsd: Prisma.Decimal | null;
  };
  export function giveAdvance(f: AdvanceFacts): RuleEntry;
  export function repayAdvance(f: AdvanceFacts): RuleEntry;
  ```
  `issuePayslip`: Dr `salaries`, Cr `salariesToPay`. `paySalary`: Dr `salariesToPay` at `clearedUsd` of `amount + advanceDeduction`; Cr cash at `amountUsd`; Cr `salaryAdvances` at `usdOf(advanceDeduction)`; gap to `realisedFx`. `giveAdvance`: Dr `salaryAdvances`, Cr cash. `repayAdvance`: the mirror.

- [ ] **Step 1: Write the failing tests**

- `"a late payslip is dated in its own month"`: period 2026-07, created 2026-08-02 → `2026-07-31T12:00:00Z`.
- `"an early payslip is dated on the first of its month"`: period 2026-07, created 2026-06-28 → `2026-07-01T12:00:00Z`.
- `"a payslip created in its month keeps its own date"`.
- `"issuing a payslip books the gross salary"`: 2100 LYD at 7. Expect Dr `salaries` 300.00, Cr `salariesToPay` 300.00 held as 2100 LYD, tagged with the employee.
- `"a payment with an advance deduction"`: that payslip, cash 1400 LYD at 7.2 (194.44 USD), deduction 700. Expect Dr `salariesToPay` 300.00, Cr cash 194.44, Cr `salaryAdvances` 97.22 held as 700 LYD, Cr `realisedFx` 8.34.
- `"a deduction-only payment moves no cash"`: `amount` 0, `bankAccountId` null, deduction 700. Expect no cash line, Dr `salariesToPay` 100.00, Cr `salaryAdvances` 97.22, Cr `realisedFx` 2.78.
- `"cash with no account is refused"`: `amount` 1400, `bankAccountId` null throws `INVALID_FACTS`.
- `"an advance and its repayment"`: 700 LYD at 7. Give: Dr `salaryAdvances` 100.00, Cr cash 100.00. Repay at 7.2: Dr cash 97.22, Cr `salaryAdvances` 97.22.
- `"payroll rows with no USD figure are refused"`: `grossUsd: null` and `amountUsd: null` throw `MISSING_USD`.

- [ ] **Step 2: Run** `pnpm vitest run tests/ledger/rules/payroll.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `payroll.ts`. The month's last day is `Date.UTC(year, month, 0, 12)` with the 1-based month from `period`.
- [ ] **Step 4: Run** the file again, then `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add lib/ledger/rules/payroll.ts tests/ledger/rules/payroll.test.ts
git commit -m "feat(ledger): payslip, salary payment and advance rules"
```

---

### Task 4: Loans

**Files:**
- Create: `lib/ledger/rules/loans.ts`
- Test: `tests/ledger/rules/loans.test.ts`

**Interfaces:**
- Consumes: `clearedUsd` (Task 1).
- Produces:
  ```ts
  export type LoanFacts = {
    loanId: string; date: Date; counterpartyId: string;
    direction: CreditDirection;        // RECEIVABLE = we lent, PAYABLE = we borrowed
    currency: Currency; principal: Prisma.Decimal; principalUsd: Prisma.Decimal | null;
    exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null;
    bankAccountId: string | null;      // Loan.accountId
  };
  export function giveLoan(f: LoanFacts): RuleEntry;

  export type LoanRepaymentFacts = {
    creditEntryId: string; date: Date;
    loan: Omit<LoanFacts, "loanId" | "date" | "bankAccountId">;
    amount: Prisma.Decimal;            // |CreditEntry.amountDelta|, loan currency
    repaidBefore: Prisma.Decimal;      // Σ of the loan's earlier LOAN_REPAID entries
    cash: {                            // null when no account was chosen
      bankAccountId: string; usd: Prisma.Decimal | null;  // AccountTransaction.amountDeltaUsd
      exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null;
    } | null;
  };
  export function repayLoan(f: LoanRepaymentFacts): RuleEntry;
  ```
  Lent: Dr `loansGiven`, Cr cash. Borrowed: Dr cash, Cr `loansTaken`. No cash: Decision 5. Repayments clear at `clearedUsd`, gap to `realisedFx`.

- [ ] **Step 1: Write the failing tests** (7000 LYD at 7 = 1000.00 USD throughout)

- `"lending money"`: Dr `loansGiven` 1000.00 (party tag), Cr cash 1000.00.
- `"borrowing money"`: Dr cash 1000.00, Cr `loansTaken` 1000.00.
- `"an old loan with no cash goes against opening balances"`: lent → Cr `openingBalances` 1000.00. Borrowed → Dr `openingBalances` 1000.00.
- `"a repayment to us after the rate moved"`: 3500 LYD at 7.2 (486.11 USD). Expect Dr cash 486.11, Dr `realisedFx` 13.89, Cr `loansGiven` 500.00.
- `"repaying what we borrowed after the rate moved"`: the same figures. Expect Dr `loansTaken` 500.00, Cr cash 486.11, Cr `realisedFx` 13.89.
- `"a repayment with no cash is a debt adjustment"`: lent, 3500. Expect Dr `debtAdjustments` 500.00, Cr `loansGiven` 500.00.
- `"repaying more than is left is refused"`: `repaidBefore` 5000, `amount` 2000.01 throws `INVALID_FACTS`.
- `"a loan with no USD figure is refused"`: throws `MISSING_USD`.

- [ ] **Step 2: Run** `pnpm vitest run tests/ledger/rules/loans.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `loans.ts`.
- [ ] **Step 4: Run** the file again, then `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add lib/ledger/rules/loans.ts tests/ledger/rules/loans.test.ts
git commit -m "feat(ledger): loan rules"
```

---

### Task 5: Transfers and hand-entered cash

**Files:**
- Create: `lib/ledger/rules/party.ts`, `lib/ledger/rules/cash.ts`
- Test: `tests/ledger/rules/cash.test.ts`

**Interfaces:**
- Consumes: `usdOf`, `clearedUsd` (Task 1).
- Produces, in `party.ts` (Task 6 uses it too):
  ```ts
  /** One CreditEntry row. */
  export type PartyMove = { counterpartyId: string; isVendor: boolean; direction: CreditDirection; amountDelta: Prisma.Decimal };
  /** RECEIVABLE up or PAYABLE down is a debit; the other two are credits. Account per Decision 8. */
  export function partyLine(m: PartyMove, usd: Prisma.Decimal, currency: Currency, rate: Prisma.Decimal): RuleLine[];
  ```
- Produces, in `cash.ts`:
  ```ts
  type Leg = {  // one AccountTransaction of the transfer
    bankAccountId: string; currency: Currency; amountDelta: Prisma.Decimal; amountDeltaUsd: Prisma.Decimal | null;
    exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null;
  };
  export type TransferFacts = { transferId: string; date: Date; out: Leg; into: Leg };
  export function bankTransfer(f: TransferFacts): RuleEntry;

  export type ManualCashFacts = {
    cashTxnId: string; date: Date;
    type: "OPENING" | "ADJUSTMENT" | "MANUAL_IN" | "MANUAL_OUT";
    bankAccountId: string; currency: Currency; amountDelta: Prisma.Decimal;
    /** The row's own rates; on a reversal, the reversed row's (Decision 10). */
    exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null;
    credits: PartyMove[];  // CreditEntry rows whose cashTxnId is this row; [] for OPENING and ADJUSTMENT
  };
  export function manualCash(f: ManualCashFacts): RuleEntry;
  ```
  `bankTransfer`: each leg moves at its stored `|amountDeltaUsd|`, gap to `bankRateDifference`. `manualCash`: cash moves at `usdOf(|amountDelta|)`. Other side: `openingBalances` (OPENING), `cashDifferences` (ADJUSTMENT), or the party lines (MANUAL_*), which share the cash USD in order through `clearedUsd`.

- [ ] **Step 1: Write the failing tests**

- `"a transfer in one currency is two lines"`: 1000 LYD at 7. Expect Dr cash (into) 142.86, Cr cash (out) 142.86.
- `"changing dinars to dollars above the cash rate books the bank rate difference"`: out 7500 LYD (1071.43 USD), in 1000 USD. Expect Dr cash 1000.00, Dr `bankRateDifference` 71.43, Cr cash 1071.43.
- `"an opening balance"`: +70000 LYD at 7. Expect Dr cash 10000.00, Cr `openingBalances` 10000.00.
- `"a reversed opening balance cancels in USD"`: −70000 LYD with the original's rate of 7. Expect Dr `openingBalances` 10000.00, Cr cash 10000.00.
- `"a short till is a cash difference"`: ADJUSTMENT −20 LYD at 7. Expect Dr `cashDifferences` 2.86, Cr cash 2.86.
- `"a receipt above the debt opens customer credit"`: MANUAL_IN +800 USD; credits RECEIVABLE −300 and PAYABLE +500, `isVendor` false. Expect Dr cash 800.00, Cr `receivables` 300.00, Cr `customerCredit` 500.00.
- `"paying a vendor by hand"`: MANUAL_OUT −500 USD; PAYABLE −500, `isVendor` true. Expect Dr `payables` 500.00, Cr cash 500.00.
- `"split party lines add up to the cash"`: MANUAL_IN +100 LYD at 7; RECEIVABLE −33.33 and PAYABLE +66.67. Expect 4.76 and 9.53 against cash 14.29.
- `"undoing a receipt whose credit was used lands on both sides"`: MANUAL_IN −800 USD; PAYABLE −200 and RECEIVABLE +600, `isVendor` false. Expect Dr `customerCredit` 200.00, Dr `receivables` 600.00, Cr cash 800.00.
- `"party rows that do not match the cash are refused"`: cash +800 with one RECEIVABLE −300; and cash +800 with RECEIVABLE +800. Both throw `INVALID_FACTS`.
- `"a cash row with no USD rate is refused"`: LYD, `usdRate: null` throws `MISSING_USD`.

- [ ] **Step 2: Run** `pnpm vitest run tests/ledger/rules/cash.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4: Run** the file again, then `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add lib/ledger/rules/party.ts lib/ledger/rules/cash.ts tests/ledger/rules/cash.test.ts
git commit -m "feat(ledger): transfer and manual cash rules"
```

---

### Task 6: Party balances, the coverage map and docs

**Files:**
- Create: `lib/ledger/rules/parties.ts`, `lib/ledger/rules/coverage.ts`
- Modify: `prisma/schema/banking.prisma` (comment on `PartySettlement.fxDifferenceBase` only: the gap is posted to realised FX once 2d is on, so "never posted as a journal entry" goes)
- Modify: `docs/how-it-works/books.md`, `docs/gaps.md`, `docs/superpowers/handoff-2026-11-28-books.md`
- Test: `tests/ledger/rules/parties.test.ts`

**Interfaces:**
- Consumes: `PartyMove`, `partyLine` (Task 5), `usdOf` (Task 1).
- Produces, in `parties.ts`:
  ```ts
  export type PartyEntryFacts = {  // sourceType MANUAL, no cashTxnId
    moves: PartyMove[];  // two when an undo crossed to the other side (final review)
    creditEntryId: string; date: Date; type: "OPENING" | "ADJUSTMENT";
    currency: Currency;
    /** The row's own rates; on a reversal, the reversed row's (Decision 10). */
    exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null;
  };
  export function partyEntry(f: PartyEntryFacts): RuleEntry; // other side: openingBalances or debtAdjustments

  export type SettlementFacts = {
    settlementId: string; date: Date;
    legs: (PartyMove & { currency: Currency; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null })[]; // its two CreditEntry rows
  };
  export function partySettlement(f: SettlementFacts): RuleEntry; // each leg at usdOf, gap to realisedFx
  ```
- Produces, in `coverage.ts`: `type JournalSource` (a union of every `sourceType` in the two tables below), `CASH_SOURCES: Record<AccountTxnType, readonly JournalSource[]>` and `CREDIT_SOURCES: Record<CreditEntryType, readonly JournalSource[]>`: the journal `sourceType`s that book each kind of row. A new enum value or a mistyped source then fails `tsc`.

  | `AccountTxnType` | sources |
  |---|---|
  | `OPENING`, `ADJUSTMENT`, `MANUAL_IN`, `MANUAL_OUT` | `MANUAL_CASH` |
  | `TRANSFER_IN`, `TRANSFER_OUT` | `BANK_TRANSFER` |
  | `EXPENSE` | `EXPENSE_PAYMENT` |
  | `SALARY` | `SALARY_PAYMENT` |
  | `ADVANCE_OUT` | `SALARY_ADVANCE` |
  | `ADVANCE_IN` | `ADVANCE_REPAYMENT` |
  | `LOAN_OUT`, `LOAN_IN` | `LOAN`, `LOAN_REPAYMENT` |
  | `INVOICE_PAYMENT_IN`, `INVOICE_PAYMENT_OUT` | `PAYMENT` |
  | `LANDED_COST` | `LANDED_COST_PAYMENT` |
  | `REFUND_OUT`, `REFUND_IN` | `CREDIT_NOTE_REFUND` |

  | `CreditEntryType` | sources |
  |---|---|
  | `OPENING` | `PARTY_ENTRY` |
  | `LOAN_GIVEN` | `LOAN` |
  | `LOAN_REPAID` | `LOAN_REPAYMENT` |
  | `ACCRUED` | `INVOICE`, `LANDED_COST_PAYMENT` |
  | `SETTLEMENT` | `PAYMENT`, `CREDIT_NOTE_REFUND`, `MANUAL_CASH` |
  | `ADJUSTMENT` | `CREDIT_NOTE`, `PARTY_ENTRY`, `LOAN` |
  | `PARTY_SETTLEMENT` | `PARTY_SETTLEMENT` |
  | `DISCOUNT` | `INVOICE_DISCOUNT` |

- [ ] **Step 1: Write the failing tests**

- `"a customer's opening debt"`: OPENING, RECEIVABLE +1000 USD. Expect Dr `receivables` 1000.00, Cr `openingBalances` 1000.00.
- `"what we owed a vendor at the start"`: OPENING, PAYABLE +1000 USD, `isVendor` true. Expect Dr `openingBalances`, Cr `payables`.
- `"lowering a customer's debt by hand is a debt adjustment"`: ADJUSTMENT, RECEIVABLE −50 USD. Expect Dr `debtAdjustments` 50.00, Cr `receivables` 50.00.
- `"a customer pays our vendor"`: legs RECEIVABLE −1000 USD and PAYABLE −1000 USD (vendor). Expect Dr `payables` 1000.00, Cr `receivables` 1000.00, no other line.
- `"a settlement at an agreed rate books the gap"`: RECEIVABLE −1000 USD and PAYABLE −7500 LYD at 7. Expect Dr `payables` 1071.43, Cr `receivables` 1000.00, Cr `realisedFx` 71.43.
- `"a settlement needs exactly two legs"`: one leg throws `INVALID_FACTS`.
- `"a party row with no USD rate is refused"`: throws `MISSING_USD`.

- [ ] **Step 2: Run** `pnpm vitest run tests/ledger/rules/parties.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `parties.ts` and `coverage.ts`.
- [ ] **Step 4: Write the docs**

- `books.md`: the four accounts in the chart table, and one plain bullet per action in "What each action will book" (expenses, salaries, advances, loans, transfers, hand corrections, opening balances, settlements between parties).
- `gaps.md`, one entry each, in the file's format:
  - Phase 3's revaluation must include `salaryAdvances` (Decision 1).
  - The 2d check compares account groups (Decision 9), and must also check: `expensesToPay` per currency = Σ(`amount − paidAmount`); `salariesToPay` per employee and currency = Σ(`grossSalary − paidAmount − advanceDeducted`); `salaryAdvances` per employee = `advanceOutstanding`.
  - Correcting an exchange rate changes stored USD figures on invoices already posted; 2d must reverse and repost them.
  - When undoing a party opening balance splits over both sides, the second row has no link to the original, so it is valued at its own day's rate.
  - A payslip with a zero gross salary, or any row worth less than a cent, has nothing to post; 2d must skip it, not record a failure.
  - Old `ACCRUED` rows with `sourceType` `EXPENSE`, if production has any, have no rule.
- Handoff: 2c built, next is 2d.

- [ ] **Step 5: Verify everything**

Run: `pnpm test`, `pnpm tsc --noEmit`, `pnpm lint`, `graphify update .`
Expected: all tests pass, tsc is clean, lint has 0 errors.

- [ ] **Step 6: Commit**

```bash
git add lib/ledger/rules tests/ledger/rules docs prisma/schema/banking.prisma
git commit -m "feat(ledger): party balance and settlement rules; coverage map; 2c docs"
```

---

## Release notes (for the user, not the executor)

- 2c adds one migration, `20261205100000_journal_employee_tag`.
- The runbook §3.2 seed now expects `27 + bank accounts + expense categories` accounts.
- Phase 2 cannot reach production until Phase 1 is back there.

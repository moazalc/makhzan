# The books: USD measurement and double entry

Date: 2026-11-17. Status: design approved in conversation, spec awaiting review.
Updated 2026-11-28: two rates (cash and bank), sale-rate buffer deferred. See "Two rates".

This is the master spec. It records every decision and splits the work into
five phases. Each phase gets its own implementation plan (and, where a phase
needs more detail than this page gives, its own short spec) before any code.

## Why

The client sells in the millions of LYD and lands several containers a year.
Three things in Makhzan today no longer fit that:

1. **Profit is measured in a currency that falls during the day.** Goods are
   bought in USD, cost is frozen in LYD, and sales come in weaker dinars, so LYD
   profit is inflated (`docs/how-it-works/money.md`, known gap 2).
2. **There are no books, only ledgers.** Makhzan is single-entry (architecture
   §13). Each report decides which ledgers to add up, so payroll is missing from
   "gross margin less recorded expenses", exchange gains and losses are stored
   but have nowhere to go, and a customs bill arriving after the goods can never
   reach cost.
3. **Credit sales in LYD lose money.** A customer who buys on credit and pays a
   month later pays in dinars that are worth less. Nobody may lose money to a
   customer, however trusted (the user).

## Decisions (from the user)

| # | Decision |
|---|---|
| D1 | Cost, stock value, profit and expenses are **measured in USD**. Holdings (bank accounts, what a party owes) stay in their own currency. |
| D2 | Products are **priced in USD**. At the moment of sale the price is converted to LYD at the rate in force for how the customer pays (D12). |
| D3 | **Credit debts are fixed in USD**, no exceptions. Every sale to a named customer is a USD document. |
| D4 | **History is restated in USD** for all time, from the rates already stored. Old LYD figures stay stored, untouched. |
| D5 | New USD list prices are **repriced from USD cost × margin**, reviewed on Products › Pricing before applying. |
| D6 | **Full double entry**: automatic posting, journal screen, trial balance and audited manual entries, all in this round. |
| D7 | **Closed months are locked.** Reopening needs an admin and a reason. |
| D8 | **Approach B**: each business action posts one balanced journal entry inside its own transaction, using pure posting rules that also replay history. |
| D9 | Exchange-risk tools: **LYD exposure figure, month-end revaluation, convert-now alert**. The **sale-rate buffer is deferred** (2026-11-28), not in Phase 1. |
| D10 | Manual entries **cannot touch control accounts** (cash, receivables, payables, stock, goods in transit). Above a set amount they need **a second person's approval**. |
| D11 | *Deferred with the buffer (2026-11-28).* When it returns: the buffer applies to counter sales **and** to dinars received against a USD debt. |
| D12 | **Two rates, both typed in by hand: Cash (كاش) and Bank (مصرف).** The rate charged follows how the customer pays. Measurement uses the cash rate only. See "Two rates". |

## Two rates (2026-11-28)

Libya quotes two dinar rates for the dollar: **Cash (كاش)** and **Bank (مصرف)**.
Makhzan stores both. They are names for the two quotes, nothing more: there is no
third rate, no rate feed, and neither has anything to do with how the business
itself buys dollars.

- **Both are typed in by hand**, the same way rates are entered today. Each
  `ExchangeRate` row gains a type, `CASH` or `BANK`. Corrections stay within
  their type. **Only USD has a bank rate**; AED keeps cash rates only.
- **Every rate stored before this change is a cash rate.** Existing rows get
  type `CASH`.
- **Selling.** Products are priced in USD. The customer pays in LYD at today's
  rate, and the rate follows how they pay: **cash → cash rate, transfer → bank
  rate**. There are no cheques. Credit customers still owe in USD (D3); when
  they pay, the same rule applies at the moment of payment.
- **Documents show only the rate used.** An invoice, receipt or payment shows
  "Cash" and its rate, or "Bank (مصرف)" and its rate. Never both. The record
  stores the rate type and the rate it used.
- **Measurement uses the cash rate, always.** Profit, cost, stock value and
  every `*Usd` column convert at the cash rate. A bank rate never feeds
  measurement.
- **Bank rate difference.** When a USD debt is paid by transfer, the LYD
  received is the debt × the bank rate, but its USD value is that LYD ÷ the cash
  rate. The gap, amount × (bank − cash) ÷ cash, is booked as **bank rate
  difference**, its own line, never inside realised FX gain or loss. Realised FX
  keeps only the gains and losses from the rate moving over time. Example: cash
  7.00, bank 7.50, a $1,000 debt paid by transfer brings 7,500 LYD = $1,071.43,
  so $71.43 is bank rate difference. Counter sales paid by transfer work the
  same way. Every payment stores the gap in USD so Phase 2 can post it.
- **The daily prompt (1c).** The first page of the day asks users with
  `settings:manage` for today's USD cash and bank rates. It can be closed but
  returns on every page until both are entered; others see nothing. A
  transfer payment is refused when no bank rate was entered today (business
  timezone); cash keeps the latest cash rate.
- **The counter gap on the invoice (1c).** A counter sale stays an LYD
  document. It stores the rate type and rate its prices were converted at
  (`priceRateType`, `priceRate`) and its own gap,
  `bankRateDiffUsd = totalUsd - round(totalBase / priceRate, 2)`; `usdRate`
  stays the cash rate. It is counted at its USD price and the extra dinars go
  to bank rate difference, not to sales.
- **Lookups.** The "rate in force" lookup (`documentRates` and the backfill)
  reads cash rates only. Only the selling and payment screens read the bank
  rate, and only when the customer pays by transfer.

## Release safety (every phase)

Production runs at makhzan.cn7bro.com with live data, backed up on the VPS and R2.

1. **Add, never overwrite.** Existing columns and values are never rewritten.
   New columns sit beside them; old ones keep being written until the phase that
   retires them says so.
2. **Rehearse on staging.** Every backfill or replay runs first on a copy of
   production restored from the latest backup, and its check report must pass
   before it runs on the real server.
3. **Fresh backup immediately before each release**, with a written rollback
   step in that phase's plan.
4. **Visible numbers change in Phase 1 and Phase 4 only**, each with a
   before/after report the client can read.

## Phases

| Phase | Ships | Visible numbers change? |
|---|---|---|
| 0. Groundwork | `modules/invoices/service.ts` split by flow, no behaviour change; staging restore; reconciliation harness; docs corrected | No |
| 1. USD measurement | USD columns and backfill, rate type (cash/bank), product cost replay, USD prices, USD credit sales, selling with the two rates, expense payment rate column | Yes |
| 2. The journal | Chart of accounts, posting rules, live posting in shadow, goods in transit, history replay, nightly check | No |
| 3. Running the books | Journal screen, trial balance, manual entries with approval, month close and lock, revaluation, late landed costs | No (new screens) |
| 4. Reports and going live | Journal goes live, P&L, balance sheet, cash flow, LYD exposure, convert-now alert, apply credit to an invoice | Yes |

Order: Phase 2 posts USD values, so it needs Phase 1. Phase 2 runs in shadow so
a journal bug cannot change a number the business sees. Phase 0 comes first
because every later phase edits the invoices service.

---

## Phase 0: Groundwork

- **Split `modules/invoices/service.ts`** (6,051 lines) into files by flow:
  sales (orders, invoices, delivery, payment, discounts, counter), purchases
  (purchase orders, vendor invoices, receiving, paying vendors), landed costs,
  returns and credit notes, and read-side queries. Shared helpers stay shared.
  Pure moves: the existing test suite and `tsc` must stay green with no test
  changed except imports.
- **Staging restore**: a documented, repeatable way to restore the latest
  production backup into a staging database and app.
- **Reconciliation harness**: a script that runs a named set of checks against a
  database and prints pass/fail with the failing rows. Later phases add checks to
  it; Phase 0 ships it with checks for what exists today (bank balances equal
  their transactions, credit balances equal their entries, stock levels equal
  their movements).
- **Docs**: `docs/architecture.md` loses the "draft / pre-implementation" banner;
  §15's purchase flow is corrected to Order → Vendor invoice → (landed costs) →
  Receipt → Payment, as the code enforces (`RECEIPT_NEEDS_INVOICE`).

## Phase 1: USD measurement

**The base currency does not change.** `AppSettings.baseCurrency` stays LYD and
rates are still typed as "1 USD = N LYD". Flipping the base would make every
stored `*Base` value wrong.

- **New setting `measureCurrency` = USD.** Every measurement that has a `*Base`
  column gets a `*Usd` sibling: invoice totals, paid and refunded amounts, late
  discounts, line costs (`expectedUnitCostUsd`, `DeliveryLine.unitCostUsd`,
  `ReceiptLine.unitCostUsd`, `StockMovement.unitCostUsd`), landed cost lines,
  payment allocations (`amountUsd`, `fxGainLossUsd`), account transactions,
  credit entries, expenses, payslips, salary payments, advances, loans and
  settlements.
- **Conversion**: USD value = LYD value ÷ the USD rate at that moment. Orders and
  invoices already store `usdRate`. Every other record gains a stored `usdRate`;
  the backfill fills it with the USD **cash** rate in force at the record's date
  and time (the same lookup `documentRates` uses), and new records store it when
  created.
- **Rate type**: `ExchangeRate` gains a `type` column (`CASH`, `BANK`); existing
  rows are `CASH`. Measurement reads cash rates only. The backfill result does
  not change, since every stored rate is cash.
- **Product cost is replayed, not converted.** A backfill walks every
  `StockMovement` in time order and rebuilds a USD moving weighted average from
  each receipt's own figures: unit price in the invoice currency at the invoice
  rate, plus each landed-cost line at its own rate, spread by the same
  multiplier receiving uses. Output: `Product.costPriceUsd` and the per-line
  `unitCostUsd` columns. From then on receiving updates both averages.
- **Prices**: products gain a USD list price. Products › Pricing suggests
  `costPriceUsd × (1 + margin)`; nothing changes until a user applies it.
- **Selling**
  - Named customers: sale orders and invoices are USD. An unpaid invoice prints
    no LYD amount; the LYD amount and the rate used appear once it is paid.
    Statements show USD. Paying in dinars
    uses the existing cross-currency payment (`paymentRates`).
  - Counter (walk-in): LYD, paid immediately, priced at USD price × the rate for
    how they pay (cash or bank).
  - Paying in LYD, at the counter or against a USD debt: the payment method picks
    the rate (cash → cash rate, transfer → bank rate). The document stores and
    prints the rate type and the rate used, never both rates.
  - LYD credit invoices issued before the switch stay LYD until settled.
- **Sale-rate buffer**: deferred (2026-11-28), not in Phase 1.
- **Expense payments** store their rate in a column. The backfill reads it from
  the description text written today (`"<amount> <currency> @ <rate>"`) where
  present.
- **Reports** switch to USD, with a before/after report.
- **Checks** (added to the harness): every invoice's USD total equals its LYD
  total ÷ `usdRate` to the cent; every product's replayed USD cost × today's rate
  is listed beside its current LYD cost, and any product more than 10% apart is
  listed for review.

## Phase 2: The journal

**Tables**

- `Account`: code, Arabic and English name, type (ASSET, LIABILITY, EQUITY,
  INCOME, EXPENSE), a unique `systemKey` the posting rules look up, and an
  `isControl` flag. Seeded set: cash (one per bank account), receivables,
  customer credit, payables, stock, goods in transit, sales, sales returns,
  sales discounts, cost of goods sold, bank rate difference, realised FX
  gain/loss, unrealised FX gain/loss, one per expense category, salaries,
  salary advances, loans given, loans taken, owner's capital, owner's drawings,
  opening balances, rounding. New bank accounts and expense categories create
  their account automatically. Control accounts: cash, receivables, customer
  credit, payables, stock, goods in transit, salary advances, loans.
- `JournalEntry`: number (`JE-2026-000123`), date, period (`YYYY-MM`), source
  (`sourceType`, `sourceId`), kind (AUTO, MANUAL, REVERSAL, REVALUATION,
  OPENING), status (POSTED, PENDING_APPROVAL, REJECTED), reason, `reversesId`,
  created by, approved by.
- `JournalLine`: account, `debitUsd`, `creditUsd`, original `amount`,
  `currency`, `rate`, and optional tags: counterparty, product, warehouse,
  bank account.

**Database-enforced rules** (triggers, in addition to the app's checks)

1. A posted entry's debits equal its credits.
2. Posted entries and lines are never updated or deleted.
3. No posted entry is dated in a closed period.

Line amounts are rounded to cents; any residual goes to the rounding account.

**Code**

- `lib/ledger/rules/`: one pure function per business action: issue sale
  invoice, deliver, counter sale, receive payment, give and undo discount,
  return and refund, validate vendor invoice, landed cost, receive goods, pay
  vendor, pay landed cost, expense and its payment, payslip and salary payment,
  advance and repayment, loan, repayment and reversal, bank transfer, manual
  bank in/out, party settlement, opening balances, owner capital and drawings.
  Each takes the action's facts and returns balanced lines.
- `lib/ledger/post.ts`: `postJournal(tx, entry)` checks balance and period,
  then writes. Called from each service function inside its existing transaction.

**Goods in transit.** Validating a vendor invoice debits goods in transit, and
landed costs debit it too; receiving moves the received share from goods in
transit to stock.

**Shadow mode** (`AppSettings.journalMode` = SHADOW in Phase 2): posting runs in
a savepoint. If it fails, the business action still commits and a
`JournalFailure` row records the action and the error. A closed-period refusal
is the exception: it always aborts the action, in every mode.

**History replay**: a script feeds every past document, in time order, through
the same rule functions at each document's stored rates and Phase 1 USD values.
Opening bank balances, `OPENING` credit entries and `INITIAL` stock become one
opening entry against opening balances. Rehearsed on staging first.

**Nightly check** (in the harness, plus a dashboard badge):

| Journal account | Must equal |
|---|---|
| Each cash account, in its own currency | `BankAccount.balance` |
| Receivables, customer credit and payables, per party and currency | `CreditBalance` |
| Stock | Σ quantity on hand × `unitCostUsd` |
| Goods in transit | validated purchase invoices + landed costs − received |

## Phase 3: Running the books

- **Journal screen**: every entry, filterable by date, account, party, source
  and kind; an entry opens to its lines and links to its document. Each account
  has a ledger view with a running balance in USD and, for LYD and AED
  accounts, in its own currency.
- **Trial balance** for any period: opening, movement and closing per account,
  totals must match, account drills to its ledger. Printable and exportable.
- **Manual entries**: permission `journal:manual`. Two or more lines, live
  balance indicator, required reason, audited, never edited or deleted; a
  Reverse action posts the opposite entry into an open month. Control accounts
  are refused (D10). Entries above `AppSettings.manualEntryApprovalLimit` (USD)
  save as PENDING_APPROVAL and post only when a different user with
  `journal:approve` approves them.
- **Owner capital and drawings**: two new bank transaction types, so owner cash
  moves are documents posting to equity, not manual entries.
- **Month close**: permission `books:close`. A checklist must pass (nightly
  check green, no unresolved `JournalFailure`, revaluation run), then the
  period locks. Reopening needs an admin and a reason, audited. No year-end
  closing entries: retained earnings are computed from prior years' income and
  expense accounts.
- **Month-end revaluation**: at close, each LYD and AED cash account and each
  open LYD or AED party balance is revalued at the period's last cash rate; the
  difference posts to unrealised FX gain/loss and reverses automatically on the
  first day of the next period, so a payment's realised gain or loss stays
  measured against the original booking.
- **Late landed costs**: allowed after receipt (`landedCostsLocked` is removed).
  The amount is split by where the shipment's units are now: in transit to goods
  in transit; on hand to stock, re-averaging `costPriceUsd` over the units on
  hand; already sold to cost of goods sold, dated the day the cost is entered.

## Phase 4: Reports and going live

- **Going live**: `journalMode` = LIVE once the nightly check has passed on
  production for 14 consecutive days with no unresolved `JournalFailure`. In
  LIVE, a posting failure aborts the action. Rollback is setting it back to
  SHADOW; the old reports stay available behind that setting for one month.
- **Profit and loss** by period with comparison: sales − returns and discounts −
  cost of goods sold = gross profit; ± bank rate difference − expenses by category
  − salaries ± realised FX ± unrealised FX = net profit. Replaces "gross margin
  less recorded expenses".
- **Balance sheet** at any date: assets, liabilities, equity including retained
  earnings and current-year profit.
- **Cash flow**: cash account movements grouped as trading (customers,
  suppliers, expenses, salaries) and financing (loans, owner); transfers between
  own accounts excluded.
- **Sales & margin** keeps its per-invoice and per-product detail; its totals are
  checked against the P&L.
- **LYD exposure** (dashboard): LYD cash + LYD receivable − LYD payable, in LYD
  and its USD value today, with 90 days of history. AED shown the same way if held.
- **Convert-now alert**: `AppSettings.lydExposureLimit`. Above it, a dashboard
  banner and at most one email a day to users with banking permission.
- **Apply credit**: an action on an open sale invoice that uses the customer's
  credit in the same currency. No cash moves; credit and receivable both go
  down, the invoice status updates; journal: customer credit / receivables.
  Cross-currency stays a party settlement.
- **Docs**: `docs/how-it-works/` gains chapters for the books, closing and the
  exchange rules; `money.md` is rewritten for USD measurement. Each phase
  updates them in the same commits.

## Changes to earlier decisions

- **Late discounts dated by the invoice** (2026-10-22 spec): a discount on an
  invoice whose month is closed posts in the current month instead. Open months
  keep today's behaviour.
- **Landed costs lock at the first receipt** (architecture §20): removed in
  Phase 3.
- **"Never call it net profit"** (`modules/banking/reports.ts`): retired once the
  P&L reads a complete journal.
- **Manual entry approval deferred** (user, 2026-12-08): Phase 3b ships manual
  entries that post at once. `manualEntryApprovalLimit`, `journal:approve`,
  PENDING_APPROVAL and REJECTED wait for a later phase (the businesses are
  usually run by their owner alone).
- **Manual entry lines take a currency** (user, 2026-12-08): USD, LYD or AED;
  LYD and AED default to the day's cash rate, editable.
- **Users add their own accounts** (user, 2026-12-08): non-control, no held
  currency, renamable, never deleted; type and code fixed once used. System
  accounts stay fixed.
- **One owner** (user, 2026-12-08): owner capital and drawings carry no partner.
- **Reopening a month is super admin only** (user, 2026-12-08), with a reason,
  audited. Months close in order; only the latest closed month reopens.
- **A new document dated in a closed month is refused** (user, 2026-12-08), not
  moved. Corrections, undos and late discounts of older documents still post in
  the first open month.
- **The close checklist is automatic only** (user, 2026-12-08): no hand-ticked
  items.

## Not in this round

- Tax returns, official filing formats, editing or deleting system accounts.
- A fixed-asset register (depreciation is a manual entry).
- A market rate feed. Rates stay hand-entered.
- Budgets, cost centres, multiple companies.

## Testing

- Every posting rule has unit tests, including the full container walk-through
  (supplier invoice, freight, LYD customs, payments at a moved rate, a split
  receipt, a late storage bill, a counter sale, a USD credit sale paid in
  dinars by transfer at the bank rate, month-end revaluation) with every entry balanced.
- Backfills and replay are tested on fixtures, then rehearsed on a staging
  restore of production with the harness passing before any production run.
- The existing suite and `tsc` stay green at the end of every phase.

# One main currency

Date: 2026-12-28. Status: direction agreed in conversation, spec awaiting review.

Changes the 2026-11-17 books spec (`2026-11-17-books-usd-double-entry-design.md`).
Where the two disagree, this one wins. See "What this changes".

## Why

The client wants everything in dollars. Dinars should appear only where dinars
really change hands. Other clients want the same with a different main currency.

Today Makhzan stores two values for everything: a dinar one (`*Base`) and a dollar
one (`*Usd`). Some screens read one, some the other, and a few mix them:

- **Wrong margins.** The product page compares today's price in dinars with a cost
  frozen in old dinars. Bought at $100 when the rate was 5, listed at $120, rate now
  7: it shows 68%. The true figure, which Pricing shows, is 20%.
- **Wrong suggested cost.** A new purchase order divides the old dinar cost by
  today's rate, so the same part is suggested at $71.43 instead of $100.
- **Wrong profit preview** on orders and counter sales, for the same reason.
- **Two costs that drift.** A late landed cost moves the dollar cost only.

## Words used here

- **Main currency**: the one currency a company measures itself in. USD for this client.
- **Other currency**: any other currency the company handles. LYD for this client.
- **Rate**: how much one currency is worth in another, shown as "1 USD = 7 LYD".
- **Book worth**: what the money in an account was worth, in the main currency, when it arrived.

Examples use USD as main and LYD as the other currency.

## Decisions

"User" was decided in conversation. "Proposed" is a default chosen here, to confirm in review.

| # | Rule | From |
|---|---|---|
| R1 | Every cost, price, profit, stock value, total and report is in the main currency. | User |
| R2 | An other-currency amount appears only where that money really moved or is really owed: an account's balance, a payment, an expense, a payslip, an old dinar debt. Its main-currency value is always shown with it. | User |
| R3 | Every sale is a main-currency sale. A counter customer may pay in dinars at that moment's rate. | User |
| R4 | A credit customer owes the main currency. Each dinar payment clears its value at that payment's rate, until the full dollar price is paid. | User |
| R5 | One rate per transaction, prefilled with the latest and editable. ~~The separate cash and bank rates go away.~~ Changed 2026-12-29: both come back as a choice in the rate box, see `2026-12-29-full-audit-design.md`. | User |
| R6 | Expenses, petty cash, salaries and landed costs can be entered and paid in dinars, or paid from a dollar account at a rate. | User (landed costs: proposed) |
| R7 | Dinars leave an account at their average book worth. The gap to that day's value is exchange gain or loss, worked out by the app. This applies when they are exchanged **and** when they are spent. | User |
| R8 | Gain or loss counts in profit only when the dinars leave. Until then the account shows it as information. | Proposed |
| R9 | A counter sale paid in dinars is refunded at the sale's own rate, so the customer gets the same dinars back. | Proposed |
| R10 | The main currency is chosen at first-run setup and locks once any money is recorded. | Proposed |
| R11 | Existing installations become USD companies and skip setup. | Proposed |
| R12 | Dinar debts that already exist stay in dinars until settled. | User, 2026-11-17 |

## How money works

### Selling at the counter

1. Parts are listed in dollars. The clerk picks "Paid in: USD / LYD".
2. For LYD, a rate box appears, prefilled, and the screen shows the dinars to collect.
3. Saving creates one USD invoice, already paid. The payment stores 700 LYD, rate 7 and
   $100. The 700 LYD goes into the chosen dinar account.
4. The receipt prints the dinars collected and the rate.

**Rounding cash (proposed).** The clerk may change the dinars collected, for example
700.30 to 700. The difference is stored on the invoice as rounding and included in its
total, so the sale equals what was received. It may be up to 1% either way. Beyond
that, the clerk changes a price or gives a discount.

### Credit customers

Invoice $100. The customer pays 350 LYD at 7, which clears $50. Later the rate is 7.5
and they pay 375 LYD, which clears the last $50. No exchange gain or loss arises on the
debt itself, because it was always dollars.

Clearing the balance never leaves a cent behind: the last payment clears exactly what
is left. An overpayment is kept as dollar credit, as today.

A refund on a credit sale is owed in dollars. If it is paid out in dinars, it uses the
rate of the day it is paid.

### What happens inside a dinar account

Every other-currency account keeps two figures: its balance and its book worth.

| Movement | Balance | Book worth |
|---|---|---|
| Dinars in | + amount | + value at that movement's rate |
| Dinars out | − amount | − amount × (book worth ÷ balance) |
| Last dinars out | to 0 | to exactly 0 |

Gain or loss on money out = its value that day − the book worth that left.

- **Exchange:** 1,070 LYD with a book worth of $150 becomes $146.58. Loss $3.42.
- **Spending:** 730 LYD of rent at 7.3 is a $100 expense. The dinars had a book worth
  of $104.29. Loss $4.29. The expense stays $100.

Details:

- **Exchanging** asks for the dinars given and the dollars received, and shows the rate.
  Dollars into dinars works the same way.
- **Moving dinars between two dinar accounts** carries the book worth across. No gain or loss.
- **Overdrawn accounts.** The average applies to the part of a movement that brings the
  balance toward zero. Any part that takes it further from zero uses the movement's rate.
- **Backdated movements** use the average at the moment they are entered. Later
  movements are not recalculated.
- **Undoing** a movement restores exactly the balance, book worth and gain or loss it had
  recorded.
- **Two people at once.** `postTransaction` reads the balance and writes it back without
  locking the account. It must lock the account row first, or two payments at the same
  moment can corrupt the balance and the average.

### Expenses, salaries and landed costs

- The cost in dollars is fixed when the expense, payslip or landed cost is **recorded**,
  at the rate on it. When it is paid straight away, that is the payment's rate.
- If it is paid later at another rate, the difference is exchange gain or loss. This is
  how the journal already treats them.
- A dinar salary stays a dinar salary, so its dollar cost can differ each month.
- Paying a dinar bill from a dollar account takes the dollars at the rate typed.
- Landed costs reach product cost in dollars only.

### Buying

Purchases default to the main currency. A company may also buy in any other currency it
has enabled: a client whose main currency is LYD still imports in USD. The cost is fixed
in the main currency at the vendor invoice's rate, and a payment at a different rate
gives exchange gain or loss.

### Rates

- One list of rates per other currency on Settings › Exchange rates, entered by hand,
  as many a day as needed.
- A rate box is prefilled with the latest rate at the transaction's date and shows how
  old it is. With no rate on file it is empty and required. Never a silent 1.
- A rate typed on a transaction belongs to that transaction. It does not change the list.
- The warning when a rate is more than 20% off the latest one stays.
- The daily prompt for two rates is removed. (Back since 2026-12-30: cash and bank, for the currencies money is held in.)
- Correcting a wrong rate fixes the list and any drafts, and lists the posted
  transactions that used it. Those are undone and re-entered by hand, because changing
  a payment's rate would change how much of the debt it paid.

### The profit figures

```
Sales                       $300.00
Cost of goods               -$240.00
Profit from sales           $60.00
Exchange gain/loss          -$3.42
Profit after exchange       $56.58
Expenses                    ...
```

Exchange gain/loss opens to the movements behind it. It never changes the profit of a sale.

## What each part of the app shows

There are 116 pages today. Any page not listed shows no money, or is already right.

| Area | Change |
|---|---|
| Dashboard | Sales, margin and cash flow in main. Account balances keep their own currency with the main value beside them, plus one main total. |
| Products: list, detail, form, pricing, import, export | Cost, prices, margins and stock totals in main. The currency picker on a product goes away. |
| Warehouses: list, detail, movements, transfers, count and reorder sheets | Already main for cost. Prices and defaults follow. |
| Purchase orders, vendor invoices, vendor credit notes | Main by default. Suggested cost comes from the main cost. |
| Goods receipts, screen and print | Unit cost and value in main. |
| Landed costs: list, detail, form, payments | Totals, paid, remaining and converted amounts in main. A line paid in dinars also shows its dinars and rate. |
| Sale orders, invoices, credit notes, deliveries | Main only. The "show in base currency" switch is removed. |
| Counter sale and its receipt | Rebuilt as above. |
| Payments, single and bulk | One rate box. No cash-or-transfer question. |
| Accounts, transactions, vouchers | Own currency, book worth, worth today, and gain/loss per movement. |
| Transfers | Between currencies this becomes "Exchange": amount given, amount received. |
| Expenses, payslips, advances, loans, settlements | Main value first, the dinars and rate as detail. List totals in main. |
| Customers and vendors, statements | Balances in main. An old dinar debt keeps its own table and shows its main value. |
| Reports, saved views, printed reports | Main. Aging lists main debts, with old dinar debts separate. The bank rate and before/after reports are removed. |
| Books | Already main. The label comes from the setting instead of "USD". |
| Exports and import templates | Same currency as the screen, named in the column header. |
| Settings | Company currencies, one rate per currency. |

Forms for new accounts, employees, loans, products and settlements stop defaulting to
LYD. They default to the main currency.

With no other currency enabled, every currency picker, rate box and the exchange rates
page are hidden.

## First-run setup

Shown once, to a user with `settings:manage`, instead of the app. Anyone else sees "This
company is still being set up". Nothing is saved until the last step.

1. **Company:** name, and Arabic name (optional).
2. **Date and time:** timezone, first day of the week, calendar.
3. **Main currency:** with the note "This cannot be changed after you record your first
   transaction."
4. **Other currencies (optional):** "Do you sell, buy or pay in any other currency?"
   Pick any, and enter today's rate for each.
5. **Review and finish.**

- `AppSettings.setupCompletedAt` records completion. The migration fills it for a
  database that already has a product, an account or a document.
- The server checks it in the app and print layouts, and in the API routes that read or
  write business data.
- Everything set here can be changed later in Settings, except the main currency once locked.
- The lock is checked by the server on save. "Any money" means any account movement,
  party balance entry, order, invoice, expense, payslip, loan or costed product.
- Another currency can be enabled at any time. One that holds a balance or an open debt
  cannot be disabled.
- The seed stops creating placeholder rates (USD 5.00, AED 1.36). Today a new trial
  could sell at that rate without anyone noticing.
- `trial create` needs no new option. The client meets setup at first login.

**Currencies offered:** LYD, USD, AED, plus EUR, GBP, SAR, QAR, EGP, TRY and CNY. All are
kept to 2 decimals. Currencies that need 3, such as KWD and TND, are not offered yet.
Each new one needs its name in words in Arabic and English for vouchers.

## Data

### Settings and rates

- `AppSettings.mainCurrency` replaces `baseCurrency` and the fixed `MEASURE_CURRENCY`.
- `AppSettings.otherCurrencies`: the enabled list.
- New table `CurrencyRate`: currency, moment, `rateToMain`, correction link, user, note.
  `rateToMain` is main per 1 unit with 15 decimals, because 1 LYD is $0.142857…. Screens
  show whichever direction is 1 or more, so people always read and type "1 USD = 7 LYD".
- `ExchangeRate` is kept read-only until the last stage.

### Money columns

- `*Usd` columns become `*Main`. Their values do not change: for every existing company
  they already are the main currency. Each row keeps one `rateToMain`.
- `*Base` columns stop being read, then stop being written, then are dropped.
- `BankAccount.bookWorthMain` is new. An account movement gains `bookWorthDeltaMain` and
  `fxGainLossMain`.
- Counter rounding is an `InvoiceDiscount` marked `rounding` (as built, instead of a new
  invoice column: totals, returns and the journal already handle discounts). `priceRateType`, `priceRate`, `bankPriced`, `rateType`
  and `bankRateDiff*` stop being used.
- Main values become required. Nothing may be saved without one.

### Journal

- `debitUsd` and `creditUsd` are renamed to `debitMain` and `creditMain`, along with the
  checks and triggers that name them. No posted row is changed.
- Exchange gain or loss posts to `realisedFx`, renamed "Exchange gain/loss".
- `bankRateDifference` and `unrealisedFx` get no new entries. Their history stays, and
  reports group it under exchange gain/loss.
- Month close no longer revalues balances (R8). Past revaluations already reversed
  themselves on the 1st, so nothing is left over.

## Moving existing clients

Everything is rehearsed on a restored copy of each client's database first. The real run
follows a fresh backup and only starts if the rehearsal's checks passed.

1. **Fill the gaps.** Rows with no dollar value, from before the first dollar rate, take
   the first rate ever entered. The journal replay already uses this rule. The script
   lists every row it filled.
2. **Convert the rates.** Each past dollar cash rate becomes a dinar rate (1 ÷ rate). AED
   is worked out through the dollar rate in force at that moment. Bank rates are not
   carried over.
3. **Set each account's book worth** to its balance at the latest rate on the day of the
   switch. If the journal holds a different figure, one entry per account posts the
   difference to exchange gain/loss, dated that day with its reason. The client sees
   this amount before it is posted.
4. **Product prices still in dinars** are listed for the client to reprice on
   Products › Pricing. They are not converted silently. Until repriced, a part shows its
   converted dollar price, marked "needs a price".
5. **Old documents keep their currency.** A past dinar receipt still prints dinars. Lists
   and reports use its stored dollar value.
6. **Open dinar debts, loans and salaries** stay in dinars and are paid at the rate of the
   day.
7. **Draft dinar sale orders and invoices** are listed. Each must be moved to dollars before
   it can be issued.

A trial whose owner wants a main currency other than USD starts as a fresh trial. Its
history cannot be converted by this script.

**Checks before and after:** account balances, stock quantities, open debts in their own
currency, and total sales and cost in dollars are identical, apart from rows filled in
step 1 and the entries from step 3.

**Way back:** until the first new transaction is saved, restore the backup and the
previous build. After that, problems are fixed forward.

**As built:** the script warns when the books are off, since the exchange report reads the
journal. Vouchers never show exchange gain/loss: they go to outside parties.

**As built, stage 4:**

- `AppSettings.mainCurrency` holds the choice. It is chosen in the setup (stage 5).
- `CurrencyRate` replaces `ExchangeRate` for every read and write. Each row has one
  `rateToMain`; the old columns stay in the database, unwritten, until stage 6.
- Currencies: LYD, USD, AED, EUR, GBP, SAR, QAR, EGP, TRY, CNY.
- A payment between two currencies that are both not the main one is worth what the
  money that left was worth.
- The client move also replaces the two older backfill scripts.

**As built, stage 5:**

- The setup is one page, `/setup`, outside the app shell. Someone without
  `settings:manage` sees that the company is still being set up.
- A product with a price locks the main currency too, not only one with a cost.
- Changing the main currency before the lock clears the exchange rates.
- The backup download, the shell's pictures and signing in do not wait for the setup.

## Order of work

Each stage gets its own plan, ships on its own and leaves the app correct.

| Stage | Ships |
|---|---|
| 1. Wrong numbers | Product margins, suggested purchase cost and profit previews use the dollar cost. Small and safe, goes first. |
| 2. Every page | All screens, prints, exports and reports show the main currency, still fixed to USD. The currency test below. |
| 3. Money rules | One rate, dinar account book worth, exchange screen, new counter sale, gain/loss, no month-end revaluation. Moving existing clients, steps 1 and 3 to 7. |
| 4. Any main currency | The setting, new rate table and step 2 of the move, renamed columns, more currencies. `*Base` no longer written. |
| 5. Setup | First-run setup and the lock. |
| 6. Clean-up | Drop `*Base` and `ExchangeRate`, a month after stage 4 with no problems. |

Books Phase 4 (P&L, balance sheet, going live) comes after stage 4, so it is built once
on the final columns.

## Testing

- **The currency test.** A test company with every kind of record opens every page, print
  and export, in two setups:
  - Main EUR with no other currency: no other currency code may appear anywhere. This
    catches any fixed "LYD" or "USD".
  - Main USD with LYD: LYD may appear only on the pages R2 allows, from a written list.
    A new page fails until someone decides where it belongs.
- **A code check** refuses "LYD" or "USD" typed directly in `app`, `modules` or
  `components`, and `formatMoney` without a currency. Today it falls back to dinars.
- **Money rules:** every example in this document is a test with its exact figures, plus
  overdrawn, emptied, backdated, undone and simultaneous movements.
- **Agreement:** the same product shows one cost and one margin on the product page,
  Pricing, the builders, warehouses and reports.
- **Journal:** cash accounts match both balance and book worth in the nightly check.
- **The move** is tested on fixtures, then on a restored copy of every client.

## What this changes

| 2026-11-17 books spec | Now |
|---|---|
| The base currency stays LYD, dollars beside it | One main currency, the dinar set is retired |
| D9: month-end revaluation | Removed: gain/loss counts when the money leaves |
| D12: cash and bank rates, bank rate difference | One rate per transaction, no such line |
| A counter sale is an LYD document | A main-currency sale paid in LYD |
| "Convert-now" alert and exposure figure (Phase 4) | Still planned, using book worth |

One effect of dropping the bank rate: a $100 part paid by transfer at 7.5 brings in
750 LYD with a book worth of $100. If the dinars are later exchanged at 7, the extra $7.14
shows as an exchange gain.

## Not included

- An automatic rate feed.
- Selling on credit in anything but the main currency.
- Printing a dinar price on a dollar invoice or quotation.
- Changing the main currency of a company that has records.
- Currencies with 3 decimals.
- Several companies in one installation.

## Documents to update as stages ship

`docs/how-it-works/money.md` (rewritten in stage 3), `docs/architecture.md` §20,
`docs/spec.md` Phase 3.5, `docs/gaps.md` (closes the late landed cost and transfer refund
entries), and the What's New list.

# Money and rates

How money is recorded, which rate each thing uses, and where the numbers on
reports come from. Checked against the code on 2026-12-28. The design
is `docs/superpowers/specs/2026-12-28-main-currency-design.md`.

## The two kinds of money figures

The company has **one main currency, USD**. Every price, cost, total, profit and
report is in it. Every figure in the app is one of two kinds:

- **What really moved stays in its own currency.** A dinar account holds dinars,
  and an old dinar debt is still owed in dinars. Its worth in the main currency
  is shown beside it.
- **Everything else is in the main currency**, so it can be added up.

**Other currencies** are chosen on **Settings › Preferences**. With none chosen,
every currency box, rate box and the exchange rates page are hidden. A currency
that still has a balance or an open debt cannot be turned off.

Underneath, records also still store a LYD value (`*Base` columns,
`AppSettings.baseCurrency`). No screen reads them for a total, and a later stage
drops them.

## Rule 1: rates are typed in by hand

- Rates live on **Settings › Exchange rates**. There is no market feed.
- A rate says "from this moment on, 1 USD = N LYD". It holds until the next
  rate is entered, so a gap of a few days is fine.
- **A day can have several rates**, because the street rate moves. A rate
  entered for today applies from the moment it is entered. A rate entered for
  an earlier day (a missed day) covers that whole day.
- A document dated today takes the rate in force **right now**. A document
  dated an earlier day takes the **last rate of that day**.
- If there is no rate at all by then, the app refuses to save the document
  rather than guess.
- **There is one rate per currency.** Bank (مصرف) rates from before December 2026
  stay in the history and nothing reads them.

## Rule 1b: a typo is corrected, not overwritten

A new rate and a correction both put a second number on the same day, but
they mean opposite things:

- **New rate:** the market moved. Documents made before it were right.
- **Correct** (the button on a rate): the number was typed wrong. You type the
  right number and a reason. The wrong rate stays in the history, struck
  through, and lookups skip it from then on.

Every order and invoice remembers which rate entry it used (`rateId`,
`usdRateId`), so the correction lists exactly the documents that used the
wrong number, and does this to each:

- **Drafts**, and orders nothing has been built on yet: switch to the right
  rate, and their LYD totals are recalculated.
- **Validated documents whose dollar rate was wrong** (LYD sales): the dollar
  rate is fixed, and the invoice's dollar figures with it. Nothing owed
  changes.
- **Validated documents in that currency** (a USD invoice): they stay as
  issued, because the rate decided what is owed. Fix them with a return.

Not linked, so never in a correction's list: a rate typed by hand on a
document, returns (they follow their invoice), documents made before
2026-10-27, and payments and bank entries.

## Rule 2: a document freezes its rate when it is created

- Orders, invoices, receipts, returns, expenses, payslips, salary payments,
  advances, loans and bank entries each store the rate in force on their own
  date.
- That rate is never looked up again. A year and three devaluations later, the
  document still explains its own numbers.
- On USD documents, the rate field is shown and can be overwritten by hand.
- On LYD documents the stored rate is 1.
- **Every order and invoice also stores the dollar rate at its moment**
  (`usdRate`), LYD ones included. It is a measurement only: nothing owed
  depends on it. It is what will let any LYD figure be read in dollars. On a
  USD document it is the document's own rate. Documents from before
  2026-10-27 got the USD rate that was in force on their day.

Which rate each thing uses:

| What | Rate it uses |
|---|---|
| Order | The rate on the order's date |
| Invoice made from an order | The **order's** rate. The deal was struck then |
| Goods received | The purchase invoice's rate, or the order's. Never the arrival day's |
| Return | The invoice's rate. It reverses what was charged |
| Late discount | The invoice's rate. No cash moved |
| Refund of a return | The return's rate |
| Landed cost line (freight, customs) | Its own rate, typed in per line |
| Payment | Its own day's rate. See Rule 3 |
| Transfer between bank accounts | A rate typed in by hand |
| Settlement (مقاصة) | The rate the two sides agreed. See Rule 7 |

## Rule 3: one rate per payment

- **A sale is in the main currency.** Named customers owe dollars. A counter
  customer may pay in dinars: the screen shows the latest rate, which can be
  edited, and what to collect. The amount collected can be rounded a little; the
  difference is stored as a discount marked `rounding`.
- **A debt is paid at the payment day's rate.** A customer who owes $100 and pays
  700 LYD at 7 owes nothing. Each part payment uses its own day's rate.
- **Expenses and salaries** are paid from any account, with one rate when the
  account is in another currency.

## Rule 3b: what the dinars cost, and exchange gain or loss

Every account remembers what its balance cost in the main currency
(`BankAccount.bookWorthMain`).

- **Dinars arriving** add what they were worth that day.
- **Dinars leaving** take out their share of that cost, at the account's average.
- The gap between what they cost and what they brought is the **exchange gain or
  loss**. It is worked out when the dinars are exchanged or spent, never typed.

Example: 7,835 LYD that cost $712.27. 3,300 LYD of them cost $300 and are
exchanged for $275, so the loss is $25. The 4,535 LYD left cost $412.27.

It shows on the account page, in the **Exchange gain/loss** report, and beside
profit on **Sales & margin**. It never changes the profit of a sale. The report
reads the journal, so it is empty while the journal mode is OFF.

Payments from before December 2026 may carry a bank rate difference
(`bankRateDiffUsd`). It is kept, and the report counts it as exchange gain/loss.

**List prices in USD.** **Products › Pricing** suggests
`costPriceUsd x (1 + margin)` and applying writes USD prices. USD prices round
to the cent, LYD prices stay whole. Products still listed in LYD sell as
before until repriced; a product without a USD cost is skipped.

## Rule 4: cost is a single LYD average

- When goods are received, each line is converted to LYD **before** averaging:
  `price × invoice rate × landed-cost factor`.
- The product's cost (`Product.costPriceBase`) is the weighted average of what
  is on hand and what just arrived, in LYD.
- Landed costs (freight, customs) are converted to LYD per line and spread over
  the shipment as one multiplier. They can't be changed once the goods are
  received.
- **This is on purpose.** Prices are set in dinars, often by hand when the
  order is made, so cost is kept where the pricing happens.

## Rule 5: profit is counted when the invoice is issued

- On issue, each line freezes the product's cost at that moment
  (`InvoiceLine.expectedUnitCostBase`).
- When the goods are delivered, the delivery's own frozen cost replaces it.
- A return reverses its share of revenue and cost, as its own negative row.
- A late discount scales the line revenue down. It is dated by the invoice.
- **Sales & margin** is in USD on the reports: revenue at each invoice's dollar
  rate, cost at the frozen USD cost. The LYD figures are still stored (see
  "Reports in dollars").

## Rule 6: what a party owes is kept per currency

- Each customer and supplier has a balance per currency and per side (they owe
  us / we owe them) (`CreditBalance`), with every movement in `CreditEntry`.
- Payments, returns, discounts, opening balances and adjustments all post
  there.
- A payment larger than what can be settled leaves the extra as **credit** on
  the party.
- Statements are per currency. The LYD total under a statement is converted at
  today's rate and is for display only.

## Rule 7: settlements (مقاصة) can cross currencies

- A settlement offsets what we owe a party against what they owe us.
- The amounts come from the rate the two sides agreed. Each side's LYD value
  uses that day's book rate.
- If the two rates differ, the gap is stored as `fxDifferenceBase`. No cash
  moved, so it is not a realised gain.

## Rule 8: prices follow LYD cost

- Margin is a percentage **over cost**: cost 100 at 30% is a price of 130.
- Suggested prices come from the USD cost (see Rule 3b) and are written in
  USD. A product without a USD cost is skipped.
- A product with a USD list price is converted when it is added to an order:
  the document's own currency uses the document's rate, and any other
  currency uses the day's rate.
- Receiving goods changes cost only. Prices change only when someone applies
  the suggestions on **Products › Pricing**.

## Rule 9: nothing posted is edited, it is reversed

- A validated invoice isn't edited or deleted. Mistakes are fixed with a
  return.
- Bank entries, transfers, loans and ledger entries are reversed by a new,
  opposite entry. The original stays in the history.
- Late discounts are undone with a reversing entry, and can't be undone after
  a later return has used them.

## Also measured in dollars

Every money record now also stores what it was worth in US dollars, beside
its LYD value, and the dollar rate it used: cash movements, party ledger
entries, invoices and their payments, discounts and refunds, landed costs,
expenses, payroll and loans. The rule is one line (`lib/measure.ts`):

- **dollars = LYD value ÷ the dollar rate**, rounded to the cent.
- A record in USD uses its own rate, so it comes out at exactly its own amount.
- Any other record uses the dollar rate in force at its date.
- A payment uses its cash movement's rate, and a discount uses its invoice's.

A payment also stores its exchange gain or loss in dollars: what the cash was
worth against what the invoice was booked at. A 1,000 LYD sale booked when
the dollar was 10 is worth $100. If it is paid after the dollar reaches 12.5,
the payment is worth $80, a $20 loss that the LYD figures cannot show.

Expense payments store the amount settled and the rate in their own columns.
Before, the rate lived only in the description.

The reports read these figures (see "Reports in dollars"). The reconciliation checks `usd-measure` and
`usd-rate-missing` prove every record follows the rule. For the two rates,
`usd-measure` also replays both bank rate differences from stored columns:
a counter sale's from its bank-priced lines (above), and a transfer's from its
allocation, `round((amountBase - round(amount x usdRate, 2)) / usdRate, 2)` for
a transfer into a base-currency account. That catches a gap that drifted
together with `fxGainLossUsd`, which the FX check alone would miss. A measured
transfer with no gap at all fails too.

## USD cost

Every product also has a cost in dollars, beside its cost in dinars. It is
replayed from the stock ledger: each receipt, manual stock-in and typed cost
moves the average, and each sale freezes the average it left. A cost typed by
hand is converted at the cash rate on the day it was typed. Costs typed before
this existed were converted on the day the backfill ran. When a cost cannot be
known, it is left empty. It is never zero. The check `usd-cost` proves every
stored dollar cost matches the replay.

## Reports in dollars

Books Phase 1d switched the reports from LYD to USD. It needed no migration and
no backfill: every figure was already stored (see "Also measured in dollars"
and "USD cost").

**What is in dollars now**

- **Sales & margin**, in every view: the report, the chart, the KPI cards, the
  export and the print sheet. The dashboard Sales and Margin tiles and the
  12-month history on a party's page are in dollars too.
- **Expense summary**, and "margin less expenses".
- **Stock value**: the inventory report, the stock-levels page, the warehouse
  list, the value tile on a warehouse's page, and the per-warehouse cost and
  value columns and cost summary on a product's page. The coverage banner counts
  products with no stock cost by their dollar cost.

**What stays per currency.** Holdings are unchanged: cash and bank balances,
what a party owes, aging, statements and documents. A USD account still holds
dollars and an LYD invoice is still owed in dinars. Nothing is converted
there.

**Unmeasured documents.**

- An invoice with no dollar rate cannot be put in dollars. It is left out of
  the USD figures and counted, and a note says so on screen and on the print
  sheet.
- A row made up only of such invoices shows a dash (unknown), not 0. When
  nothing in the window is measured, the totals are unknown too.
- Expenses with no dollar value are left out and counted the same way. A
  category with none measured shows unknown, and the "margin less expenses"
  card carries the same note. When the period has expenses and none is
  measured, the dollar total and "margin less expenses" are unknown (a dash);
  a period with no expenses at all is 0.
- The coverage note ("profit on X of Y lines") counts by the dollar cost, over
  the lines of documents that have a dollar rate, since the margin shown is the
  dollar one.
- A product with a dinar cost but no dollar cost has an unknown dollar value,
  and so does the stock total.

## Known gaps

These are true today, and are the starting points for the next pieces of work.

1. ~~**No dollar view on reports yet.**~~ Closed in books Phase 1d: sales,
   margin, expenses and stock value are in dollars (see "Reports in dollars").
2. ~~**A falling dinar inflates LYD profit.**~~ Closed: profit is in dollars.
3. ~~**Exchange gains and losses are stored but never shown.**~~ Closed: see
   Rule 3b.
4. **Kept credit can't pay an invoice.** A settlement offsets it in the ledger,
   but the invoice stays open.

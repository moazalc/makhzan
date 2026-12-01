# Money and rates

How money is recorded, which rate each thing uses, and where the numbers on
reports come from. Checked against the code on 2026-12-01.

## The two kinds of money figures

The books are kept in **one base currency, LYD** (`AppSettings.baseCurrency`).
Every figure in the app is one of two kinds:

- **Holdings stay in their own currency.** A USD bank account holds dollars. A
  customer who owes on a USD invoice owes dollars. Statements, bank balances
  and what a party owes are always shown per currency and never added together.
- **Measurements are in USD.** Cost, profit, stock value, expenses and "how did
  we do this month" are all in dollars on the reports, so they can be added up.
  The books are still kept in LYD underneath (see "Reports in dollars").

So every money record stores three things: the amount in its own currency, the
rate to LYD, and the LYD value. The LYD value is calculated once and never
recalculated.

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
- **Two kinds of rate, cash (كاش) and bank (مصرف).** Every rate has a type.
  Every rate entered so far is a cash rate, and the cash rate is the only one
  the app reads for document rates, the dollar rate, and every USD
  measurement. A bank rate never feeds a measurement. Only USD has bank rates
  (recording one for another currency is refused). Both are entered on
  **Settings › Exchange rates**, and a correction keeps the type of the rate
  it replaces. The bank rate is read in two places only: a payment by
  transfer and a counter sale paid by transfer. See Rule 3b.
- **The daily prompt.** On the first page of the day, a user with
  `settings:manage` is asked for today's USD cash and bank rates. It can be
  closed, but it comes back on every page until both are entered today
  (business timezone). Users without the permission never see it.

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

## Rule 3: payments carry their own rate

In this business, purchases are in dollars and paid from a dollar account, and
sales are mostly in LYD and paid in LYD. Either way the payment is in the same
currency as the invoice, so the rate a payment stores changes nothing that is
owed. It only matters when the two currencies differ.

A payment happens on a different day than its invoice. It stores:

- **The cash rate:** what the invoice's currency bought in the account's
  currency (1 when they match).
- **The day's rate:** what the account's currency is worth in LYD that day.

The LYD value of a payment is the LYD value of the cash that actually moved.
The difference from the invoice's LYD value is the **exchange gain or loss**,
stored on each payment (`PaymentAllocation.fxGainLossBase`).

Example: a USD 1,000 purchase booked at 5.00 is 5,000 LYD. It is paid USD 1,000
from the dollar account when the rate is 5.50, which values that cash at 5,500
LYD: a 500 LYD "exchange loss". No dinar moved, so this is the dinar's fall
showing up in the LYD figures, not money lost.

The rate that really prices your dollars is the one on a **transfer** from an
LYD account to a USD account: that is what the dollars cost.

One payment can only settle invoices in one currency.

## Rule 3b: selling with two rates

Named customers buy in USD (the order screens and actions enforce it; an
existing non-USD draft keeps its currency, and old LYD invoices still work).
The counter stays an LYD document. A USD price change affects new documents
only: issued invoices keep their frozen lines.

**Paying a USD debt in dinars.** The payment dialog asks how the customer
paid: **Cash (كاش)** or **Transfer (تحويل مصرفي)**. It defaults from the
account: a drawer (`CASH`) is Cash, a current or savings account is Transfer.
It is asked only when the two rates matter, a USD debt paid from an LYD
account, and the counter. Every other cross-currency payment (purchases, AED,
a USD account) still uses the typed rate.

- **The rate is not typed.** The server reads today's rate of that type from
  the table and ignores any typed rate. Transfer is refused with
  `NO_BANK_RATE_TODAY` when no bank rate was entered today; yesterday's is not
  used. Cash keeps the latest cash rate on file.
- **The screen's bank rate must still be the server's.** The payment dialog,
  the multi-invoice payment screen and the counter send the bank rate they
  showed. If a newer bank rate was entered while the screen was open, a
  transfer dated today is refused with `BANK_RATE_CHANGED` ("The bank rate
  changed; reload the page"), instead of being booked at a rate the customer
  was never shown. A backdated transfer settles at its own day's rate and is
  not compared with today's.
- **The window** for a bank rate is the payment's (or the sale's) business
  day, capped at now: the latest uncorrected USD bank rate from the start of
  that day to the earlier of the day's end and now. A later bank rate entered
  the same day never touches a cash payment.
- **Bank rate difference on a payment.** The dinars received are the debt
  times the bank rate, but their dollar value is measured at the cash rate.
  The gap is stored per allocation as `bankRateDiffUsd`:
  `round((cash - round(amount x cashRate, 2)) / usdRate, 2)`, where `cashRate`
  is the cash rate the payment's `usdRate` came from. `fxGainLossUsd` drops by
  the same figure and `fxGainLossBase` by the base gap, so the gap is never
  inside realised FX. A dollar debt paid at the dollar's own cash rate has no
  FX gain. Example: cash 7.00, bank 7.50, a $1,000 debt paid by transfer brings
  7,500 LYD, worth $1,071.43, so $71.43 is bank rate difference. A payment over
  several invoices splits the gap per invoice, and the parts add up to the
  whole.
- **Counter sales.** Parts listed in USD are converted at the cash rate, or at
  the bank rate when paid by transfer; parts listed in LYD keep their dinar
  price either way. The invoice stores `priceRateType` and `priceRate`, and
  its `usdRate` stays the cash rate, so measurement is unchanged.
  - **Only bank-priced lines carry a gap.** The server marks a line
    `bankPriced` when the product is listed in USD and the line's price equals
    its USD retail or bulk price times the bank rate, rounded to the cent
    exactly as the screen rounds. It does not take the screen's word for it.
    An LYD-listed part, or a price typed by hand, costs the same dinars by cash
    or transfer, so it has no gap.
  - **The gap.** Over the bank-priced lines only:
    `bankBase = round(sum of their net amounts, 2) + round(sum of their tax, 2)`
    (in base), and
    `bankRateDiffUsd = round(bankBase / usdRate, 2) - round(bankBase / priceRate, 2)`.
    It is null when no line is bank-priced. Example: cash 7.00, bank 7.50, a $100
    part at 750 LYD plus an LYD-listed part at 140 LYD: the sale is 890 LYD and
    its gap is 107.14 - 100.00 = $7.14, from the 750 alone.
  - **Refunds.** A credit note's lines inherit `bankPriced` from the lines they
    credit and the note computes its gap the same way, so a full refund
    cancels the sale's gap. One function (`counterBankRateDiffUsd` in
    `lib/measure.ts`) serves the sale, credit notes, the cash-rate correction
    and the reconcile check.
  - A transfer is allowed on a counter sale in the base currency only
    (`COUNTER_MUST_BE_LYD`).
- **Nothing before 1c is rewritten.** Earlier payments and counter sales have
  no rate type, which reads as cash, and a null `bankRateDiffUsd` counts as 0.
- **Documents** print only the rate used, never both: a USD sale invoice
  prints one line per payment received in dinars ("Paid 750.00 LYD · Bank
  (مصرف) 7.50"; a payment with no rate type reads as Cash), a counter receipt
  its rate type and rate once, a payment voucher its rate when its allocations
  have one. Other cross-currency payments (an LYD invoice paid from a dollar
  account) print no such line: their rate was typed. A printed rate shows at
  least two and at most six decimals, trailing zeros past the second trimmed
  (7.50, 4.8363), so the amount printed equals the amount times the rate.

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

**A counter sale counts at its USD price.** A counter sale paid by transfer
brings more dinars than its price, because of the bank rate. Sales counts it at
its USD price (the line subtotal divided by `priceRate`). The extra dinars stay
out of sales and show on the bank rate difference card.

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

**The bank rate difference card.** Sales & margin has one more card, "Bank rate
difference", on the report page only (not in the export or print). It is the
gap between the bank rate and the cash rate (Rule 3b), added up for the period:

- It sums the sale invoices' `bankRateDiffUsd` (credit notes subtract) and the
  payments' `PaymentAllocation.bankRateDiffUsd`, for sale payments whose cash
  moved in the period.
- Only validated, partially paid and paid invoices count.
- It is not part of margin. Margin stays at the cash rate.

**The before/after page.** `/reports/before-after` (a card on the reports hub,
and a print sheet at `/reports/before-after/print`) puts the old and new
figures side by side, so the owner can see what the switch changed:

- Monthly sales and margin in LYD and in USD, with totals.
- Expenses in both, and today's stock value in LYD and in USD, plus the USD
  value in LYD at the cash rate in force today: the latest one on or before
  today, shown with the date it took effect, since it may be an older rate. A
  dash only when no cash rate exists on or before today.
- Notes for what is unmeasured or uncosted, and the sales coverage of each
  side: costed lines of all lines in LYD, and in USD over the documents that
  have a dollar rate.
- It needs `reports:sales` and `invoices:read`. The expenses section also needs
  `expenses:manage`; the stock section needs `stock:read` and
  `reports:inventory`. A section the viewer may not see is left out.

## Known gaps

These are true today, and are the starting points for the next pieces of work.

1. ~~**No dollar view on reports yet.**~~ Closed in books Phase 1d: sales,
   margin, expenses and stock value are in dollars (see "Reports in dollars").
2. ~~**A falling dinar inflates LYD profit.**~~ Closed in 1d. The dollar figures
   show the real picture, and the before/after page shows the difference. The
   LYD figures are still stored and still show the inflation.
3. **Exchange gains and losses are stored but never shown.** Every payment
   records one, but no report or page displays them. For this business most of
   them are measurement only (see Rule 3).
4. **Kept credit can't pay an invoice.** A settlement offsets it in the ledger,
   but the invoice stays open.

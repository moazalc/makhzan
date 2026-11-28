# Money and rates

How money is recorded, which rate each thing uses, and where the numbers on
reports come from. Checked against the code on 2026-10-27.

## The two kinds of money figures

The books are kept in **one base currency, LYD** (`AppSettings.baseCurrency`).
Every figure in the app is one of two kinds:

- **Holdings stay in their own currency.** A USD bank account holds dollars. A
  customer who owes on a USD invoice owes dollars. Statements, bank balances
  and what a party owes are always shown per currency and never added together.
- **Measurements are in LYD.** Cost, profit, stock value, expenses and "how did
  we do this month" are all in LYD, so they can be added up.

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
  the app reads today: document rates, the dollar rate, and every USD
  measurement. A bank rate never feeds a measurement. Only USD has bank rates,
  and there is no screen to enter them yet. Selling at the bank rate when a
  customer pays by transfer comes in Phase 1c of the books work
  (`docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`,
  "Two rates"). A correction keeps the type of the rate it replaces.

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
- **Sales & margin** is all in LYD: revenue at each invoice's rate, cost at the
  frozen LYD cost.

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
- Suggested prices come from the LYD cost. Only products with an LYD list
  price can be repriced this way.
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

Nothing on screen reads these figures yet. Reports switch to dollars in
books Phase 1d. The reconciliation checks `usd-measure` and
`usd-rate-missing` prove every record follows the rule.

## USD cost

Every product also has a cost in dollars, beside its cost in dinars. It is
replayed from the stock ledger: each receipt, manual stock-in and typed cost
moves the average, and each sale freezes the average it left. A cost typed by
hand is converted at the cash rate on the day it was typed. Costs typed before
this existed were converted on the day the backfill ran. When a cost cannot be
known, it is left empty. It is never zero. The check `usd-cost` proves every
stored dollar cost matches the replay.

## Known gaps

These are true today, and are the starting points for the next pieces of work.

1. **No dollar view on reports yet.** Every order and invoice now stores its
   dollar rate, but no report reads it yet.
2. **A falling dinar inflates LYD profit.** Cost is frozen in old, stronger
   dinars while sales come in weaker ones. The dollar rate on each sale is what
   will show the real picture.
3. **Exchange gains and losses are stored but never shown.** Every payment
   records one, but no report or page displays them. For this business most of
   them are measurement only (see Rule 3).
4. **Kept credit can't pay an invoice.** A settlement offsets it in the ledger,
   but the invoice stays open.

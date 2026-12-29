# Money and rates

How money is recorded, which rate each thing uses, and where the numbers on
reports come from. Checked against the code on 2026-12-28. The design
is `docs/superpowers/specs/2026-12-28-main-currency-design.md`.

## The two kinds of money figures

The company has **one main currency**, `AppSettings.mainCurrency`: dollars for
every company so far, and any of the ten in `lib/currencies.ts` for a new one. Every
price, cost, total, profit and report is in it. The examples below use dollars. Every figure in the app is one of two kinds:

- **What really moved stays in its own currency.** A dinar account holds dinars,
  and an old dinar debt is still owed in dinars. Its worth in the main currency
  is shown beside it.
- **Everything else is in the main currency**, so it can be added up.

**Other currencies** are chosen on **Settings › Preferences**. With none chosen,
every currency box, rate box and the exchange rates page are hidden. A currency
that still has a balance or an open debt cannot be turned off.

**The main currency is chosen in the first-run setup** (`/setup`), which a new
company meets at its first login: name, date and time, main currency, other
currencies with today's rates. Nothing is saved until the last step, and the app,
the prints and the API routes wait for it (`AppSettings.setupCompletedAt`). It can
still be changed on Settings › Preferences until the first money is recorded, which
clears the exchange rates. After that it is locked, because every stored value was
worked out against it (`modules/settings/main-currency.ts`).

No exchange rate is seeded: a company without one is asked for it, never given a
made-up number.

The old dinar columns (`*Base`, `exchangeRate`, `usdRate`) are still in the
database, but nothing writes them any more and only the client move reads them.
A later stage drops them.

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
- **A currency has two named rates, cash (كاش) and bank (مصرف).** Every rate box
  offers both, opens on cash, and can be typed over. They have nothing to do with
  the account or its type. The payment stores the rate used and which one it was.
- What money is worth **today** uses the cash rate. So does anything that nobody
  picks a rate for.

## Rule 1b: a typo is corrected, not overwritten

A new rate and a correction both put a second number on the same day, but
they mean opposite things:

- **New rate:** the market moved. Documents made before it were right.
- **Correct** (the button on a rate): the number was typed wrong. You type the
  right number and a reason. The wrong rate stays in the history, struck
  through, and lookups skip it from then on.

Every order and invoice remembers which rate entry it used (`rateId`), so the
correction lists exactly the documents that used the
wrong number, and does this to each:

- **Drafts**, and orders nothing has been built on yet: switch to the right
  rate, and their main-currency totals are worked out again.
- **Issued documents**: what is owed stays as issued. Fix those with a return.

Not linked, so never in a correction's list: a rate typed by hand on a
document, returns (they follow their invoice), documents made before
2026-10-27, and payments and bank entries.

## Rule 2: a document freezes its rate when it is created

- Orders, invoices, receipts, returns, expenses, payslips, salary payments,
  advances, loans and bank entries each store the rate in force on their own
  date.
- That rate is never looked up again. A year and three devaluations later, the
  document still explains its own numbers.
- A document in another currency shows its rate, which can be typed over. One in
  the main currency has rate 1 and shows no rate.

Each row stores **one rate and one value** (`lib/measure.ts`):

- `rateToMain` is what one unit of its currency was worth in the main currency.
- `*Main = round(amount x rateToMain, 2)`.

People read and type it the other way round, "1 USD = 7.3 LYD"; the form converts.
The checks `main-measure` and `main-rate-missing` prove every row follows this.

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
- **A purchase is in the main currency.** It can be typed and looked at in dinars:
  the prices are converted at the rate in the box, the order and the debt are
  saved in the main currency, and the page shows the dinars and the rate beside
  them (`shownCurrency`, `shownRate`). Those two never enter a sum.
- **Paying more than an invoice owes** is refused unless "keep the extra as
  credit" is ticked. Then the invoice is paid and the rest is the customer's
  credit. A supplier can't be overpaid.
- **When neither side is the main currency** (a dirham cost paid in dinars), the
  payment is worth what the money that left was worth that day.

## Rule 3b: what the dinars cost, and exchange gain or loss

Every account remembers what its balance cost in the main currency
(`BankAccount.bookWorthMain`).

- **Dinars arriving** add what they were worth that day.
- **Dinars leaving** take out their share of that cost, at the account's average.
- The gap between what they cost and what they brought is the **exchange gain or
  loss**. It is worked out when the dinars are exchanged or spent, never typed.

Example: 7,835 LYD that cost $712.27. 3,300 LYD of them cost $300 and are
exchanged for $275, so the loss is $25. The 4,535 LYD left cost $412.27.

The same happens to a debt that is still held in dinars: it leaves the books at
what it was booked at, and what the money is worth beyond that is a gain or loss.
700 LYD booked as $100 and collected when it is worth $101.45 is a $1.45 gain.

It shows on the exchange screen before saving, on the exchange's own page, on the
account page, on the dashboard under the margin, in the **Exchange gain/loss**
report, and beside profit on **Sales & margin**. It never changes the profit of a sale. The report
reads the journal, so while the journal mode is OFF it is empty and says why. A
new company starts with the books on.

Payments from before December 2026 may carry a bank rate difference
(`bankRateDiffMain`). It is kept, and the report counts it as exchange gain/loss.

## Rule 4: cost is one average, in the main currency

- When goods are received, each line is worked out in the main currency
  **before** averaging: `price x invoice rate x landed-cost factor`.
- The product's cost (`Product.costPriceMain`) is the weighted average of what is
  on hand and what just arrived.
- Landed costs (freight, customs) are converted per line and spread over the
  shipment as one multiplier.
- The average is replayed from the stock ledger by the check `main-cost`, which
  proves every stored cost. A cost that cannot be known is left empty, never zero.

## Rule 5: profit is counted when the invoice is issued

- On issue, each line freezes the product's cost at that moment
  (`InvoiceLine.expectedUnitCostMain`).
- When the goods are delivered, the delivery's own frozen cost replaces it.
- A return reverses its share of revenue and cost, as its own negative row.
- A late discount scales the line revenue down. It is dated by the invoice.
- **Sales & margin** is in the main currency: revenue at each invoice's own rate,
  cost at the frozen cost.

## Rule 6: what a party owes is kept per currency

- Each customer and supplier has a balance per currency and per side (they owe
  us / we owe them) (`CreditBalance`), with every movement in `CreditEntry`.
- Payments, returns, discounts, opening balances and adjustments all post
  there.
- A payment larger than what can be settled leaves the extra as **credit** on
  the party.
- Statements are per currency. The main-currency total under one is converted at
  today's rate and is for display only.

## Rule 7: settlements (مقاصة) can cross currencies

- A settlement offsets what we owe a party against what they owe us.
- It pays the invoices behind each side, oldest first, after any debt that has no
  invoice. They show it on their payments tab.
- The amounts come from the rate the two sides agreed. Each side's value in the
  main currency uses that day's rate.
- If the two rates differ, the gap is stored as `fxDifferenceMain`. No cash
  moved, so it is not a realised gain.

## Rule 8: prices follow cost

- Margin is a percentage **over cost**: cost 100 at 30% is a price of 130.
- **Products › Pricing** suggests `costPriceMain x (1 + margin)`, to the cent.
  Applying it lists the product in the main currency. A product with no cost is
  skipped.
- Receiving goods changes cost only. Prices change only when someone applies the
  suggestions.

## Rule 9: nothing posted is edited, it is reversed

- A validated invoice isn't edited or deleted. Mistakes are fixed with a
  return.
- Bank entries, transfers, loans and ledger entries are reversed by a new,
  opposite entry. The original stays in the history.
- Late discounts are undone with a reversing entry, and can't be undone after
  a later return has used them.

## Reports

- **Flows** (sales, margin, expenses, stock value, exchange gain/loss) are in the
  main currency on the screen, the chart, the export and the print sheet.
- **Holdings** stay per currency: cash and bank balances, what a party owes, aging
  and statements.
- **A document with no rate** cannot be measured. It is left out of the figures
  and counted, and a note says so. When nothing in the period is measured the
  total is a dash, not 0.
- The coverage note ("profit on X of Y lines") counts lines with a known cost.

## Which screens may name another currency

`tests/currency/` opens every page: a company with one currency must never see
another (tried with dollars and with euros), and a dollar company that takes dinars
must see a main value beside every dinar amount. No code under `app`, `modules` or
`components` may name a currency.

## Known gaps

These are true today, and are the starting points for the next pieces of work.

1. ~~**No dollar view on reports yet.**~~ Closed in books Phase 1d: sales,
   margin, expenses and stock value are in the main currency (see "Reports").
2. ~~**A falling dinar inflates LYD profit.**~~ Closed: profit is in the main currency.
3. ~~**Exchange gains and losses are stored but never shown.**~~ Closed: see
   Rule 3b.
4. ~~**Kept credit can't pay an invoice.**~~ Closed: a settlement pays the
   invoices it covers. See Rule 7.

# Audit findings

One row for each problem. Plan: [full audit](../superpowers/specs/2026-12-29-full-audit-design.md).

| # | Where | What it did | What it should do | How serious | Decision | Fix |
|---|---|---|---|---|---|---|
| 1 | Bank account, edit | Changing the currency turned 350 LYD into $350 | Refuse once any money has moved in the account | Wrong money | Approved 2026-12-29 | Fixed. The box is locked and says why. `tests/banking/account-money-guards.test.ts` |
| 2 | Bank account, archive | Archiving an account with 350 LYD in it took the money off the cash total | Refuse until the balance is zero | Wrong money | Approved 2026-12-29 | Fixed, same test |
| 3 | Dashboard and Accounts, cash in and out this month | Left out everything that moved in an account archived since | Keep counting it | Wrong money | Part of 2 | Fixed, same test |
| 4 | Any payment, or undoing one, on an archived account | Money could still go into it, out of sight | Refuse and ask to restore the account first | Wrong money | Part of 2 | Fixed, same test |
| 5 | Money received or paid by hand against an old dinar debt | The $1.45 gained on Salem's 700 LYD was never recorded; his debt was off by the same amount | Record it as exchange gain or loss | Wrong money | Sheet choice 3 | Fixed. `tests/banking/old-dinar-debt.test.ts` |
| 6 | Dashboard, Accounts, Expenses: "this month" | Started the month on the server's clock. The 11:30 pm sale of 30 November counted in December's cash | Use the company's timezone | Wrong money | Sheet step 15 | Fixed, same test |
| 7 | Dates on every page, print and export | Showed the server's day, so that sale read 1 December | Show the company's day | Wrong date | Sheet step 15 | Fixed. `tests/example-company` |
| 8 | Printed invoice | After a return it still asked for the money: Omar's printed "Balance due 57.00", the page said 0 | Take returns off and show them | Wrong money | Plain mistake | Fixed. `tests/example-company` |
| 9 | Printed voucher | Printed dollars as dinars: "Refund LYD 120.00" for 840 LYD, "LYD 87.00" for 643.80. Also printed codes such as SETTLEMENT | Print the dinars, and words | Wrong money | Plain mistake | Fixed. `tests/example-company` |
| 10 | A return, payments tab | Showed 840 LYD handed back as $840 | Show $120, with 840 LYD beside it | Wrong money | Plain mistake | Fixed. `tests/invoices/settlements.test.ts` |
| 11 | Invoice payments tab, invoice print, voucher | 520 LYD received showed as 520.03 | Show the money that was handed over | Wrong figure shown | Plain mistake | Fixed, same test |
| 12 | Dashboard, orders waiting | Listed purchase orders whose goods had all arrived | List only orders with something still to come | Wrong figure shown | Plain mistake | Fixed. `tests/dashboard/overview.test.ts` |
| 13 | Dashboard, open and late invoices | Ignored late discounts and returns, so it showed too much owed | Same balance as the invoice page | Wrong money | Plain mistake | Fixed, same test |
| 14 | Customer page and list | Average invoice counted a return as an invoice (256.50 for 513.00); "last invoice" could be a return | Count invoices only | Wrong figure shown | Plain mistake | Fixed. `tests/example-company` |
| 15 | Dashboard and customer page | Returns were labelled "unpaid" | Say what became of the money: refunded, or taken off what they owe | Wrong figure shown | Plain mistake | Fixed. `tests/example-company` |
| 16 | Receivables aging, and the invoices behind it | Setting off what Alpha owes us ($150) against what we owe him moves his balance but closes no invoice. Aging still shows 150 and 281; the real position is that we owe 131 | Setting off should close the invoices it covers | Wrong figure on both sides, the net is right | Phase 2 | Fixed. Settling pays the oldest invoices first. `tests/invoices/kept-and-set-off.test.ts` |
| 17 | Page of someone who is both customer and supplier | Said "no payments recorded" after we paid Alpha $2,200 | Show the last payment either way | Wrong figure shown | Plain mistake | Fixed. `tests/example-company` |
| 18 | Invoice payment | Takes no more than is owed, so Omar's $200 had to be entered as $113 and $87 | Take it all and keep the rest as credit (sheet choice 5) | Extra work, right money | Phase 2 | Fixed. A tick box keeps the extra as credit, same test |
| 19 | Payment typed with an earlier date | The account showed the typed date, the customer's statement showed the day it was entered | The same date on both | Wrong date | Plain mistake | Fixed for new payments. `tests/example-company` |
| 20 | Purchase order in LYD | Saved the order and the debt in dinars | Dollars, with the rate and the dinars beside it | Wrong money | User, 2026-12-29 | Fixed. `tests/invoices/purchase-builder.test.tsx` |
| 21 | Every rate box | Knew one rate | Offer cash and bank (كاش / مصرف), open on cash, stay editable, store which was used | Missing | User, 2026-12-29 | Fixed, landed costs included. `tests/money/two-rates.test.ts` |
| 22 | Customer and supplier form | Asked for a currency | Don't ask | Leftover | User, 2026-12-29 | Removed. The old column stays, unread |
| 23 | Exchange screen, exchange page, dashboard | Never showed the gain or loss | Show it, on the screen before saving | Hard to find | Approved in the plan | Fixed. `tests/banking/exchange-form.test.tsx` |
| 24 | Exchange report with the books off | Empty, with no reason | Say so, and start new companies with the books on | Hard to find | Approved in the plan | Fixed. `tests/first-run/setup.test.ts` |
| 25 | Exchange page, rate | 690 LYD at 7.4 read as 7.4003 | The rate that was typed | Wrong figure shown | Plain mistake | Fixed. `tests/money/agreed-rate.test.ts` |
| 26 | Order, bill and invoice headers in Arabic, and the printed voucher | Number and date ran together: "2026/12/PB0003 · 29". The voucher printed its rate as "USD = 7.45 LYD 1" | Each keeps its own direction | Hard to read | Plain mistake | Fixed |
| 27 | Bill and invoice on a phone | Buttons ran off the screen, "Pay" among them | Wrap onto a second row | Can't be tapped | Plain mistake | Fixed |
| 28 | New order on a small laptop; landed cost form | Boxes one digit wide; "USD" cut off | Follow the width of the pane | Hard to use | Plain mistake | Fixed |
| 29 | Salary payments and settlements | Both numbered `S0001` | Salary payments are `SP` in a new company. Existing ones keep their series, which can be changed in Settings › Numbering | Confusing | Plain mistake | Fixed |
| 30 | Profile, signed-in devices | Time on the browser's clock | The company's clock | Wrong time | Plain mistake | Fixed |

## The three trials

Checked on copies of the three client trials on 2026-12-29: every stock, money and books check
passes. No archived account holds money, no account changed currency, and no old dinar debt
was paid by hand. Nothing to repair. The trials get these fixes at the next release.

## Still open

- **Page stays as it was after a button, on the server's own computer.** With the browser and
  the server on one machine, pressing Confirm works but the page keeps saying "draft" until it
  is reloaded. Over a network, even a fast one, it updates (tried at 40 ms and slower). The last
  committed version does the same, so this work did not cause it. The server's answer is
  complete and React never resumes, which points at Next 16.2.10. Try a newer Next in its own
  piece of work.
- Setting off two dinar debts booked at different rates leaves a small difference between
  the two sides. Only possible with old dinar debts; no trial has one.
- A settlement can't be undone. The way back is a second one the other way.

## Looked at and right

- Stock value has no date picker: it is what the stock is worth now. For a past month use
  the stock account in the books (1,265 at the end of November, as on the sheet).

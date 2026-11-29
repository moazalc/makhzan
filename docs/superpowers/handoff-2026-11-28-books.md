# Handoff: the books (USD measurement and double entry), 2026-11-28

Read this first, then the master spec:
`docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`.

## Where things stand

- **Phase 0 (groundwork):** done, merged to `master` and pushed (`b865eb3`).
- **Phase 1a (USD columns and backfill):** done on this branch,
  `feat/books-phase-1-usd`. Plan: `docs/superpowers/plans/2026-11-17-books-phase-1a-usd-columns.md`.
  - Final review: nothing critical, both important findings fixed with tests that failed first.
  - Full suite green (2,160 passed, 6 skipped).
  - Rehearsed on a staging restore of the 2026-11-17 production dump: dry run and apply passed,
    all five reconcile checks passed, a re-run found nothing left to fill.
  - **Not merged into `master` and not deployed.** Do not deploy without the user saying so.
    Release steps: `docs/runbook.md` §3.1 (fresh backup, stop the app during `--apply`).
  - Deferred minors from the review: unmeasured invoices accumulate `paidAmountUsd`; no check that a
    USD row's `*Usd` equals its own amount; SQL rounding can differ above about $10M (cast to
    `numeric(30,14)`); the runbook doesn't say to re-run the backfill after a backdated rate.
- **Phase 1b–1d, Phases 2–4:** no plans written yet.

## New decisions (2026-11-28, from the user)

These change the spec. **Added to it** (`7f030e5`, "Two rates" section).

1. **Two rates, both typed in by hand:** **Cash (كاش)** and **Bank (مصرف)**. Those are just the names
   used in Libya for the two rates. Nothing else: no third rate, no rate feed, and nothing to do
   with how the business itself buys dollars.
2. **Every rate stored so far is the cash rate.** Existing rows get type CASH.
3. **Selling:** products are priced in USD; the customer pays LYD at today's rate, and the rate
   follows how the customer pays: **cash → cash rate, transfer → bank rate**. No cheques.
   Credit customers still owe in USD; when they pay, the same rule applies at the moment of payment.
4. **The invoice (and payment) shows only the rate that was used:** "Cash" and its rate, or
   "Bank (مصرف)" and its rate. Never both.
5. **Profit and every USD measurement use the cash rate.** A bank rate must never feed measurement.
6. **The sale-rate buffer (D9, D11) is deferred.** Leave it out of Phase 1.

Settled later the same day:

7. **Bank rate difference is its own line.** On a transfer payment, the gap between the bank and
   cash rates (amount × (bank − cash) ÷ cash) goes to "bank rate difference", never into realised
   FX gain or loss. Its own account in Phase 2, its own P&L line in Phase 4.
8. **Only USD has a bank rate.** AED keeps cash rates only.
9. **An unpaid USD credit invoice prints no LYD amount**; the LYD amount and the rate used appear
   once it is paid.
10. **Confirmed 2026-11-29:** a counter sale paid by transfer is counted at its USD price, and the
    extra dinars from the bank rate go to bank rate difference (not to sales).
11. **A USD price change affects new documents only.** Issued invoices keep their prices.
12. **Daily rate prompt:** the first page of the day asks for today's USD cash and bank rates (users
    with `settings:manage` only). It can be closed but returns on every page until both are entered.
13. **A transfer payment is refused if no bank rate was entered today.** Cash keeps the latest cash rate.

## Next steps, in order

1. ~~Update the master spec~~ **Done** (`7f030e5`).
2. Small change to Phase 1a: the rate table gets a type column (existing rows = CASH), and
   measurement reads cash rates only. The backfill result should not change, since all stored rates
   are cash. Then merge into `master` (no deploy).
   **Done** (`ecf2903`, migration `20261128120000_rate_type`; runbook §3.1 updated). Merged into
   `master` locally, **not pushed, not deployed**. Gap for 1c: `listExchangeRates` /
   `ExchangeRateRow` don't carry `type` yet, and there is no screen to enter bank rates.
3. Write the plan for the rest of Phase 1, get the user's approval, then build:
   - 1b: product cost replayed in USD (`costPriceUsd`, per-line `unitCostUsd`, 10% review list).
     **Built** on `feat/books-phase-1b-cost` (plan `docs/superpowers/plans/2026-11-28-books-phase-1b-cost-usd.md`),
     every task reviewed, final review clean, suite green. Not merged, not deployed. Release gate:
     rehearse 1a + 1b backfills on a fresh production dump (runbook §3.1), one window with the app stopped.
   - 1c: **Built** on `feat/books-phase-1c-selling` (plan `docs/superpowers/plans/2026-11-29-books-phase-1c-selling.md`),
     every task reviewed. Not pushed, not merged, not deployed. Full suite green: 2,283 passed.
     Two migrations (`20261129100000_payment_rate_type`, `20261129110000_counter_rate_type`), no backfill;
     after release enter today's USD bank rate, since transfers are refused until then (runbook §3.1).
     Built: bank rates and the daily prompt, payment method (Cash/Transfer) with the rate read from
     the table, bank rate difference on payments and counter sales, named customers in USD,
     USD list prices (Products › Pricing), rates printed on documents. How it works:
     `docs/how-it-works/money.md` Rule 3b. Leftovers: `docs/gaps.md`.
     Rulings made during the build:
     - A bank rate for a payment is the latest uncorrected USD bank row on the payment's business day,
       capped at now (a date-only input parses to UTC midnight, so the plain "today" window would miss
       an earlier rate).
     - A counter sale's gap covers only the lines priced from a USD list price at the bank rate
       (`InvoiceLine.bankPriced`, decided by the server); one formula, `counterBankRateDiffUsd` in
       `lib/measure.ts`, serves the sale, its credit notes, the cash-rate correction and reconcile.
     - A cash-rate correction recomputes a counter sale's `bankRateDiffUsd` (keeps reconcile true).
     - The counter and payment screens send the bank rate they showed; a transfer dated today is
       refused with `BANK_RATE_CHANGED` when the server would use another.
     - **USD suggested prices round to the cent, not to whole dollars.** Whole-dollar rounding turned
       $1.20 at 30% into $2 (67% margin). The user may want to revisit this and round dollars instead
       (`USD_PRICE_ROUNDING_DP` in `modules/products/pricing.ts`); it is easy to change.
   - 1d: expense payment rate column; reports in USD with a before/after report.
4. Then Phases 2–4 as in the spec.

## Working setup

- Tests use `makhzan_test` (serial). Copy `.env` and `.env.test` by hand; they are not in git.
- Staging rehearsals need Postgres 17 (Docker, `postgres:17-alpine`) and a production dump. Take a
  fresh dump from the VPS or R2; never commit it.
- How the user works: plain direct answers, don't overcomplicate, confirm before writing a spec,
  plan approved before code, nothing pushed, merged or deployed without being asked.

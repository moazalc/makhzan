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

These change the spec. Add them to it before planning the rest of Phase 1.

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

## Next steps, in order

1. Update the master spec with the decisions above (a "Two rates" section; mark the buffer deferred).
2. Small change to Phase 1a: the rate table gets a type column (existing rows = CASH), and
   measurement reads cash rates only. The backfill result should not change, since all stored rates
   are cash. Then merge into `master` (no deploy).
3. Write the plan for the rest of Phase 1, get the user's approval, then build:
   - 1b: product cost replayed in USD (`costPriceUsd`, per-line `unitCostUsd`, 10% review list).
   - 1c: USD list prices (Products › Pricing), USD credit sales, selling with the two rates
     (payment method picks the rate; documents store and print the rate type and rate).
   - 1d: expense payment rate column; reports in USD with a before/after report.
4. Then Phases 2–4 as in the spec.

## Working setup

- Tests use `makhzan_test` (serial). Copy `.env` and `.env.test` by hand; they are not in git.
- Staging rehearsals need Postgres 17 (Docker, `postgres:17-alpine`) and a production dump. Take a
  fresh dump from the VPS or R2; never commit it.
- How the user works: plain direct answers, don't overcomplicate, confirm before writing a spec,
  plan approved before code, nothing pushed, merged or deployed without being asked.

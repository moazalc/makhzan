# Handoff: the books (USD measurement and double entry), 2026-11-28

Read this first, then the master spec:
`docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`.

## Current status (2026-12-08, end of day): read this block first

- **Phases 0 to 3d are all on `origin/master`** (head `a95ac4d`). 3a and 3b came in through merge
  commits; 3c and 3d were fast-forwarded. The "not merged" or "not pushed" notes further down are
  older than this block.
- **Nothing after Phase 0 runs on production.** As of the last note, production is still `e10790e`
  on a detached HEAD (see below). Phases 1 to 3d go out together in one release when the client is
  ready. Run the runbook sections in order, §3.1 to §3.7 (Phase 1, the Phase 2 journal and shadow posting, then 3a to 3d).
  - Phase 3b's migration is `20261208100000_owner_money`; 3d's is
    `20261209100000_landed_cost_adjustment`; 3c has none.
  - Run `pnpm db:seed:rbac` once after the migrations. It adds `books:read`, `journal:manual` and
    `books:close`.
  - After release, the client enters today's USD cash and bank rates.
- **Last full check on master** (`a95ac4d`): 2,824 tests pass (6 skipped), tsc clean, lint 0 errors
  (11 warnings), build clean.
- **Open work**
  - **Phase 4 (reports and going live, spec "Phase 4").** No plan yet. It is the next step:
    brainstorm, then a plan, approved before any code.
  - **`hotfix/print-idle-close`** is pushed but not merged into master (one commit, `67c4e52`).
    Merging it is the user's call.
  - **Leftovers from each phase** are in `docs/gaps.md`, under "Books 3b", "Books 3c" and
    "Books 3d". For 3d these are:
    - the dinar cost does not move;
    - Sales & margin does not show the cost-of-goods-sold share yet;
    - pre-1b receipts use the invoice's current rates;
    - there is no delete button for landed costs;
    - returned goods still count as received;
    - there is no product row lock on `costPriceUsd`.
- **Picking up:** `git fetch && git checkout master`. Then copy `.env` and `.env.test` by hand,
  run `pnpm install`, `npx prisma generate` and `TZ=UTC pnpm test`. Never run migrations, seeds or
  psql against the database in `.env`: it is a production copy.

## Where things stand (updated 2026-12-08, 3b built)

- **Phases 0, 1a, 1b, 1c, 1d: merged and pushed** (`origin/master` has them; 1d merge `8bcfe7e`).
  **Production does NOT run them.** They were deployed on the morning of 2026-12-01 and **rolled
  back the same day** at the client's request: the client wants to evaluate Phase 1 on a separate
  staging copy first.
  - Production (hetzner VPS, `~/projects/makhzan`) runs `e10790e` on a **detached HEAD**. Do not
    `git pull` there: that would bring Phase 1 back. Its database was swapped back to the window
    backup taken just before the migrations (63 migrations, last `20261027120000_rates_intraday`).
    No client data was lost (nothing was written between release and rollback).
  - How the rollback was done: `deploy/restore.sh` (`pg_restore --clean --if-exists`) over a
    database with newer tables fails (27 errors), because tables with incoming foreign keys from
    the new tables cannot be dropped. Instead: restore the dump into a fresh database
    (`makhzan_drill`), compare counts, stop the app, `DROP DATABASE makhzan`,
    `ALTER DATABASE makhzan_drill RENAME TO makhzan`, start the app. Worth adding to the runbook.
  - Backups in `~/backups` on the VPS: `makhzan-predeploy-1d-20261201-075008.dump`,
    `makhzan-window-20261201-075441.dump` (the pre-release state production now matches) and
    `makhzan-before-rollback-20261201-094903.dump` (production with Phase 1 applied).
  - The release procedure itself worked (runbook §3.1: backup, five migrations, 1a and 1b
    backfills dry run then apply, `db:reconcile` six checks PASS, about 3–4 minutes down). Reuse it
    for the next attempt. After release the client must enter today's USD bank and cash rates
    (transfers are refused with `NO_BANK_RATE_TODAY` until a bank rate exists).
  - Gotcha: running a release script as `ssh host 'bash -s' <<EOF` breaks, because
    `docker compose exec -T` reads the rest of the script from stdin. Copy the script over and
    run it, or give each docker command `< /dev/null`.
- **On hold: a third copy for the client to evaluate Phase 1.** The existing staging
  (`~/projects/makhzan-staging`, port 3301) belongs to another potential client and must not be
  touched. Proposal: `~/projects/makhzan-preview`, compose project `-p makhzan-preview`,
  `.env.preview` with every `SMTP_*` unset, app on `127.0.0.1:3302`, studio on 5568, its own
  volume restored from a fresh production dump, then the Phase 1 release steps there. Needs a
  subdomain + DNS A record to `157.180.122.183`, and the user runs the nginx/certbot `sudo` steps.
  The server has room (about 3 GB RAM free; one copy uses about 0.5 GB).
- **Phase 2a built on branch `feat/books-phase-2a-journal`, not merged, not deployed:**
  `docs/superpowers/plans/2026-12-01-books-phase-2a-journal-foundation.md` (journal tables and
  database rules, chart of accounts, `postJournal`; no visible change). **Next is 2b**: sales and
  purchase posting rules, with goods in transit.
  Split for the rest of Phase 2: 2b sales and purchase rules (built), 2c money/salary/loan/bank
  rules, 2d shadow mode, history replay and nightly check.
- **Phase 2b built on branch `feat/books-phase-2b-posting-rules`, not merged, not deployed**
  (branched from 2a; plan `docs/superpowers/plans/2026-12-02-books-phase-2b-posting-rules.md`).
  Pure posting rules for sales, deliveries, payments, discounts, credit notes and refunds,
  vendor invoices, receipts with goods in transit, landed costs, and manual stock movements, plus
  the TRUNCATE guard, the two stored-cost fills (return movements, stock corrections) and three
  new accounts. **Nothing calls the rules yet.** **Next is 2c**: money, salary, loan and bank rules.
  What 2b leaves for 2c and 2d:
  - New migration `20261203100000_journal_truncate_guard`. The dev DB (`.env`, makhzan_prodcopy)
    needs `prisma migrate deploy` for it and for `20261202100000_journal`. The user runs that.
  - 2d builds the fact loaders. The column each rule reads is named in the JSDoc on its facts type,
    and the entry source/date table is in the plan's Decisions section.
  - Rules refuse rows with no USD figure or cost (`MISSING_USD`, `MISSING_COST`); 2d decides how
    replay treats old rows. Transfers post nothing. Other leftovers are in `docs/gaps.md`.
  Phase 2 cannot reach production until Phase 1 is back there.
- **Phase 2c built on branch `feat/books-phase-2c-money-rules`, not merged, not deployed**
  (branched from 2b; plan `docs/superpowers/plans/2026-12-05-books-phase-2c-money-rules.md`).
  Pure rules for expenses, salaries, advances, loans, transfers, hand-entered cash and party
  balances, four new accounts, an employee tag on journal lines, and `coverage.ts` (which entries
  book each kind of money row). **Nothing calls the rules yet.** **Next is 2d**: shadow mode, fact
  loaders, history replay and the nightly check.
  - New migration `20261205100000_journal_employee_tag`; the dev DB needs `prisma migrate deploy`
    for it too. The user runs that.
  - 2d's entry sources and dates are in the plan's Decisions section; leftovers are in `docs/gaps.md`.
- **Phase 2d built on branch `feat/books-phase-2d-shadow-replay`, not merged, not deployed**
  (branched from 2c; plan `docs/superpowers/plans/2026-12-05-books-phase-2d-shadow-replay.md`).
  Fact loaders (`lib/ledger/load/`), `postSource` with a savepoint (`lib/ledger/shadow.ts`),
  live posting in every banking, invoice, warehouse and import path, undo paths and rate
  corrections, the history replay (`pnpm db:replay:journal`), the nightly journal check
  (`pnpm db:reconcile --journal --record`) and an admin badge on the dashboard.
  - Journal mode starts **OFF**: deploying changes nothing until it is set to SHADOW (runbook §3.3).
  - New migration `20261206100000_journal_shadow`; the dev DB needs `prisma migrate deploy` for it.
    The user runs that.
  - `db:reconcile` now runs under `tsx --conditions=react-server` (the journal checks load posting code).
  - Before the first real replay, read on a production copy: the replay's failed list and its counts
    (`OLD_SALARY_CASH`, `OLD_EXPENSE_CREDIT`, `unpairedCrossed`). Leftovers are in `docs/gaps.md`.
  - **Next is Phase 3** (journal screen, trial balance, manual entries, month close, revaluation).
- **Phase 2 (2a to 2d) merged into `master` on 2026-12-07** (`1e8c13c`), not deployed. The
  "not merged" notes on the 2a to 2d bullets above are from before that.
- **Phase 3 split** (user, 2026-12-07): 3a reading the books, 3b manual entries and owner money,
  3c month close and revaluation, 3d late landed costs. The split, and the problems found for 3b to 3d,
  are at the top of the 3a plan.
- **Phase 3a built on branch `feat/books-phase-3a-reading`, not merged, not deployed**
  (plan `docs/superpowers/plans/2026-12-07-books-phase-3a-reading-the-books.md`). Read-only Books
  section: journal and entry pages, chart of accounts with per-account ledgers and running balances,
  trial balance by month (prints and exports), permission `books:read`. No migration; after deploy run
  `pnpm db:seed:rbac` (runbook §3.4). How it reads: `docs/how-it-works/books.md`, "Reading the books".
  **Pushed to `origin/feat/books-phase-3a-reading` on 2026-12-07** (last code commit `ae4f851`).
  Not merged into `master`: merging is the user's call. Final whole-branch review by a fresh reviewer,
  its five fixes in `ae4f851`; 2,701 tests pass, tsc, lint and build clean.
  - Calls made during the build (cheap to change): an expense payment links to its expense page;
    the ledger's opening balance is the first row of page 1; exports use signed numbers (debit
    positive); the trial balance print reads the organization row directly (no `organization:read`
    needed); income and expense accounts open at the fiscal year on the accounts page, the ledger
    and the trial balance; no search by a document's own number (in `docs/gaps.md`).
  - Left open (minor): month pickers keep the typed value after the server corrects the range;
    the "totals don't match" warning is a plain `<p>`, not the standard banner, and its Arabic
    wording is awkward; the trial balance's held column is signed, not amount + side; the books
    queries rely on the page and export guards, no `enforce` inside; no test shows a reversed entry
    next to its reversal in the journal list.
  - Outside 3a: every forbidden page returns HTTP 200 (with the forbidden page), not 403. Older
    than this branch.
  **Next:** the user decides whether to merge 3a into `master`; then write the 3b plan (manual
  entries, approval, owner capital and drawings). The things 3b to 3d must handle are listed at the
  top of the 3a plan ("Carried forward for 3b to 3d").
- **Phase 3b built on branch `feat/books-phase-3b-manual-entries`, not merged, not pushed, not
  deployed** (plan `docs/superpowers/plans/2026-12-08-books-phase-3b-manual-entries-owner-money.md`).
  User ledger accounts (code ranges per type, rename, no delete), manual journal entries in USD, LYD
  or AED with reversal, and owner deposit and withdrawal as bank transaction types `OWNER_IN` and
  `OWNER_OUT` (capital and drawings). New permission `journal:manual`. No approval step: entries
  post at once (gaps doc, "Manual entry approval (deferred)"). One migration,
  `20261208100000_owner_money`; after deploy run `pnpm db:seed:rbac` (runbook §3.5). How it reads:
  `docs/how-it-works/books.md`, "Manual entries and owner money". Full check on the branch: 2,733
  tests pass (6 skipped), tsc and build clean, lint 0 errors (11 warnings).
  **Next:** the user decides whether to merge 3b; then write the 3c plan (month close and
  revaluation).
- **Phase 3c built on branch `feat/books-phase-3c`, not merged, not pushed, not deployed.** Month
  close and revaluation: the `/books/periods` pages, close with an automatic checklist, reopen for
  the super admin only (latest closed month, with a reason), month-end revaluation reversed on the
  1st, undos, reposts and late discounts moving to the first open month, and readable closed-month
  refusals in every module. New permission `books:close`. No migration; after deploy run
  `pnpm db:seed:rbac` (runbook §3.6). How it reads: `docs/how-it-works/books.md`, "Closing a month
  and revaluation". Leftovers are in `docs/gaps.md` under "Books 3c".
  **Next:** the user decides whether to merge 3c; then 3d, late landed costs.
- **Phase 3d built on branch `feat/books-phase-3d`; merged into `master` (fast-forward) and pushed 2026-12-08, not deployed.** Late
  landed costs: the lock is gone, so a landed cost can be added, edited or deleted after goods are
  received (dated today, USD figures required, still no edit once paid). Each change is a signed
  difference shared across products, oldest sold first, split into stock, cost of goods sold and
  goods in transit; it books one "Landed cost adjustment" journal entry and leaves immutable
  adjustment rows shown on the landed cost page. Only the dollar cost moves. One migration,
  `20261209100000_landed_cost_adjustment`; no seed (runbook §3.7). How it reads:
  `docs/how-it-works/books.md`, "Late landed costs". Leftovers are in `docs/gaps.md` under "Books 3d".
  Full check on the branch: 2,823 tests pass (6 skipped; 229 files, 1 skipped), tsc clean, lint 0
  errors (11 warnings), build clean.
  Full suite on master after the review fixes: 2,824 pass (6 skipped). **Next:** Phase 4.
- **Phase 4:** no plan written yet.

Starting on another machine: `git fetch`, then `git checkout feat/books-phase-3b-manual-entries` (or
`master` once 3b is merged; this handoff is newest on the 3b branch until then). Copy `.env` and
`.env.test` by hand, `pnpm install`, `npx prisma generate`, then `TZ=UTC pnpm test` (it migrates
`makhzan_test`). Never run migrations, seeds or psql against the database in `.env`: it is a
production copy.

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
   **Done** (`ecf2903`, migration `20261128120000_rate_type`; runbook §3.1 updated). Merged, pushed
   and **deployed 2026-12-01**. Gap for 1c: `listExchangeRates` /
   `ExchangeRateRow` don't carry `type` yet, and there is no screen to enter bank rates.
3. Write the plan for the rest of Phase 1, get the user's approval, then build:
   - 1b: product cost replayed in USD (`costPriceUsd`, per-line `unitCostUsd`, 10% review list).
     **Built** on `feat/books-phase-1b-cost` (plan `docs/superpowers/plans/2026-11-28-books-phase-1b-cost-usd.md`),
     every task reviewed, final review clean, suite green. **Deployed 2026-12-01** with 1a in one
     window after a staging rehearsal (runbook §3.1); all six checks PASS on production.
   - 1c: **Built** on `feat/books-phase-1c-selling` (plan `docs/superpowers/plans/2026-11-29-books-phase-1c-selling.md`),
     every task reviewed, final review + fix wave clean. **Merged into `master` (`40f4fec`),
     pushed and deployed 2026-12-01.** Full suite green at merge:
     2,319 passed.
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
     - `BANK_RATE_CHANGED` is checked only for a transfer dated today (business timezone): the screens
       always show today's rate, so a backdated transfer could never pass a strict check.
     - Printed rates show 2 to 6 decimals (`rateLabel`), so amount × printed rate equals the amount.
     - "Today" for a typed rate is the business-timezone day (`writeRate`, and the rate form's default).
     - Migration `20261129110000_counter_rate_type` was edited in place during the fix wave (adds
       `InvoiceLine.bankPriced`). It was first deployed on 2026-12-01 in its final form. On the original dev PC `makhzan_test`
       got the column by hand (checksum differs, `migrate deploy` accepts it); a fresh DB is fine.
     Open items found in the last review (not done, judge whether 1c needs them before merge):
     - Check which day the payment forms default to. If it is the UTC day, a transfer entered between
       00:00 and 02:00 Tripoli counts as yesterday and skips the `BANK_RATE_CHANGED` check.
     - `shownRate` is optional in the service; all three screens send it.
     - Parked minors: backfill never fills a counter sale's gap when `totalUsd` was null (unreachable
       in practice); counter reprices lines to 0 when a bank account is picked with no bank rate today
       (submit is blocked); a USD-listed product with no USD cost links the dinar cost box to a USD
       price in the product form; a cash-rate correction moves a counter sale's gap but not its
       credit note's (in `docs/gaps.md`).
     1c is deployed (2026-12-01). Still to do: the client enters today's USD bank rate.
   - 1d: **Built** on `feat/books-phase-1d-reports`: reports in USD with a before/after report.
     (The expense payment rate column was already done in 1a.) Whole-branch review done and its
     fixes applied; merged (`8bcfe7e`), pushed and deployed 2026-12-01. Leftovers: `docs/gaps.md`.
4. Then Phases 2–4 as in the spec.

## Things that live only on the original PC (not in git)

Copy these by hand; a new machine will not have them otherwise.

- **`.env` and `.env.test`.** Required for the app and the tests.
- **Claude's memory notes**: 33 files in `~/.claude/projects/-home-moaz-projects-makhzan/memory/`,
  packed as `~/makhzan-claude-memory.tar.gz` on the original PC.
  - Unpack into `~/.claude/projects/<project-path-with-slashes-as-dashes>/memory/` on the new PC.
    The folder name follows where the repo is checked out.
  - They hold working knowledge not written anywhere else. The most important is the staging setup
    (`staging-demo.md`): prod and staging share the hetzner VPS; always use `deploy/staging/dc`;
    build images locally; never run `deploy/install-backup-watcher.sh` from staging; the nightly
    staging reset is disabled while a client evaluates.
  - The test harness, verifying without a dev server, and regenerating Prisma after migrations are
    covered there too.
- **`deploy/staging/` scripts.** Untracked on purpose (listed in `.git/info/exclude`); a backup is
  in `~/makhzan-staging-scripts-backup`. They also exist on the VPS checkout `~/projects/makhzan-staging`.
- **`graphify-out/`** (the knowledge graph CLAUDE.md asks for) is gitignored. Rebuild it on the new
  PC with `/graphify` (full build), then `graphify update .` after code changes.
- **`.claude/settings.local.json`** holds local permission settings. Optional.
- **SSH access to the VPS** (`ssh hetzner`) and to GitHub are per machine.
- **A stash** on `ui/page-templates` (`stash@{0}`) is old UI work, unrelated to the books.

## Working setup

- Tests use `makhzan_test` (serial). Copy `.env` and `.env.test` by hand; they are not in git.
- Staging rehearsals need Postgres 17 (Docker, `postgres:17-alpine`) and a production dump. Take a
  fresh dump from the VPS or R2; never commit it.
- How the user works: plain direct answers, don't overcomplicate, confirm before writing a spec,
  plan approved before code, nothing pushed, merged or deployed without being asked.

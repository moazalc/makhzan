# Remaining tasks

Handover for the next session. Written 2026-10-21, at the end of release v1.0.2.

## Where things stand

- All work is on branch `fix/tier0-bugs`, pushed to `origin`. It is **not merged** into `master` and **not deployed**.
- What shipped on this branch is listed in the What's New entry v1.0.2 (`lib/releases.ts`).
- Test baseline:
  - `npx vitest run`: everything passes (1987 tests, as of 2026-10-27). Needs `.env.test` pointing at a `makhzan_test` database.
  - `npx tsc --noEmit`: 0 errors.
- Commit `3c70084` is named "smthn". It is a work-in-progress save from before a PC crash. Its content is completed by `d1c99d2`.

## How the user wants to work

- Keep answers short, plain and intuitive. No walls of text or tables.
- **Do not touch the prod admin login** (`admin@makhzan.local` / `admin`). The user will change it themselves.
- Statement work goes at the very end (see below).
- For UI design choices, the user likes to see mockups as artifacts before deciding.

## Client decisions already made

- Profit is recognised when the invoice is **issued**, and returns reverse it.
- A payment received without an invoice is kept as **credit** on the party's account.
- Weeks start on a setting (`AppSettings.weekStartDay`), **Sunday** by default.
- Sales & margin opens by **invoice**. Returns are their own negative rows.
- "SWIFT" means the bank transfer reference, stored in `AccountTransaction.externalRef`.

## Done: #3, returns redesign

Built on 2026-10-21, on this branch. Spec: `docs/superpowers/specs/2026-10-21-returns-redesign-design.md`. Plan: `docs/superpowers/plans/2026-10-21-returns-redesign.md`.

- **One screen, no drafts.** "تأكيد المرتجع" posts the ledger entry, the stock and any cash in one transaction (`createReturn`). Old drafts can still be confirmed or discarded.
- **One name**: مرتجع / Return.
- **Goods back by default.** The warehouse is prefilled from the delivery (or the receipt, for a purchase).
- **Money section.** It shows what the party owes (all invoices), what comes off it, and what is left to pay back. The cash is capped at that leftover, can be partial, and takes a bank ref and slip.
- **Statuses** come from the new `Invoice.creditOpened`: Refunded / Partly refunded / Kept as credit / Taken off what they owe. The list filter uses them too.
- **Invoice page.** It has a Returns card, and you can refund from it.
- **Making a return** now needs both `invoices:create` and `invoices:validate`.
- **Bugs fixed:** the preview ignored the invoice discount, there was no date field, `refundAtCounterAction` was dead code, and the status comment was stale.

## Done: #2, print engine

Built on 2026-10-22, on this branch. Spec: `docs/superpowers/specs/2026-10-22-print-engine-design.md`.

- **Server-made PDFs.** `GET /api/print?u=<print route>` loads the print route in headless Chromium as the requesting user (their cookie is forwarded, so `guardPage` applies) and returns a PDF. Only the print routes listed in `lib/print/config.ts` are allowed.
- **Every print route is two things** (`components/print/print-route.tsx`): the print screen (options + the PDF as preview), and with `p_render=1` the bare document Chromium prints.
- **Options:** columns, A4/A5 (A4 landscape on the wide lists), Arabic/English, prices, notes, signature, terms, "Copy" stamp. Remembered per user per document type in `UserPreference.printOptions`.
- **Settings:** the old unused "document footer" fields are now the **terms**; a new **page footer** line (`AppSettings.documentFooterAr/En`) prints beside the page number. The old paper-size and tax-column settings set the first-print defaults.
- **Adding a document** (e.g. #17 transfers): one entry in `PRINT_DOCS` in `lib/print/config.ts`, a document component that takes `print`, and a page that wraps it in `PrintRoute`.
- **Dev:** set `CHROMIUM_PATH` in `.env` (e.g. `/snap/bin/chromium`).

## Done: #17, print transfers

Built on 2026-10-22, released as v1.0.3.

- **The transfer note** (إذن تحويل مخزني): `modules/warehouses/components/transfer-document.tsx`, printed at `/products/warehouses/transfers/[id]/print`. It shows both warehouses with their addresses, who made it, the lines with their markings, the total quantity, and signature lines for the person handing over and the person receiving.
- **Reached from** the transfer's number: in a warehouse's movements, the global movements list and a product's movements, the "T0001" links to it. A transfer still has no screen of its own.
- **Also fixed:** on Arabic documents, part numbers such as `4-02-DT-0062-N` were reordered by right-to-left text. They now stay left-to-right on every print.

## Done: #21, late discounts

Built on 2026-10-22, released as v1.0.3. Spec: `docs/superpowers/specs/2026-10-22-late-discounts-design.md`. Sales only; supplier discounts were left out on purpose.

- **Two ways in:** "The rest is a discount" when registering a payment, and "Give discount" on the invoice page (amount or % of the total). Needs the new permission `invoices:discount` (the migration grants it to the Administrator role).
- **Storage:** `InvoiceDiscount` rows, a `DISCOUNT` entry on the credit ledger, and `Invoice.lateDiscount`, which `invoiceRemaining` subtracts. The invoice's total and paper don't change; its reprint shows "Discount given later" and an honest balance due.
- **Status:** `settledStatus` (in `lib/invoice-remaining.ts`) reads Paid when payments, discounts and returns leave nothing open. Recomputed on payment, discount, undo and return.
- **Undo:** cancels the row and posts the reversing entry; refused once a later return has taken its share.
- **Returns after a discount** come back at what was charged (`discountShareOf`): 950 not 1000, 475 for half. The return stores its share in its own `lateDiscount`, out of its subtotal.
- **Profit:** Sales & margin scales each line by the document's late discount, dated by the invoice.
- **Bulk "collect payment"** has a per-invoice "rest is a discount" tick too (sales only).

## Done: statements (#4, #8, #9)

Built on 2026-10-25, on branch `feat/statements`, released as v1.0.4. Not merged or deployed yet.

- **One table per currency** (`AppSettings.statementLayout`, COMBINED by default). Both sides are interleaved by date, under Debit and Credit columns, with one signed balance (positive: they owe you; negative: you owe). It's display only: the ledger still keeps the two sides apart. The SPLIT setting brings back the old two tables. The party overview and the parties list show the same net figure.
- **#8 Show notes:** the View menu toggle (`notes=1`). A settled row shows the payment's note, other rows show the source document's note. It also prints. The export always has a Note column.
- **#9 Payment without an invoice:** the party "Receive / Pay" dialog now lets the amount go past what can be settled by hand, even beside open invoices, once the box is ticked. The excess is kept as credit on the other side, and the invoices stay unpaid.
- **#4:** the root causes are fixed. The client's old workaround entries were left alone on purpose; the user is cleaning them up.
- **Not done:** using a kept credit to pay an invoice. For now, a مقاصة settlement offsets it in the ledger, but the invoice stays open.

## Done: rates through the day, and rate corrections

Built on 2026-10-27, on branch `feat/rates-intraday`, released as v1.0.5. The rules are in `docs/how-it-works/money.md` (Rules 1, 1b and 2).

- **Several rates a day.** `ExchangeRate.effectiveFrom` is a moment now. A document dated today reads the rate in force now, a backdated one the last rate of its day (`rateMoment` in `lib/fx.ts`).
- **Every order and invoice stores `usdRate`**, LYD ones included, plus links to the rate rows it used (`rateId`, `usdRateId`). Old documents were backfilled with their day's USD rate and left unlinked.
- **Correct** on Settings › Exchange rates: a new row with `correctsId`, a reason, and the documents that used the wrong number moved where they still can (`correctExchangeRate` in `modules/money/service.ts`).

## Next: profit in dollars

Agreed with the user on 2026-10-25, not designed yet. The books are in LYD. Purchases are always in USD, and the dinar moves daily (the street rate), so dinar profit swells as the dinar drops. Plan: a Sales & margin view in USD that converts each sale at its own invoice rate and each cost at its purchase rate. Maybe also a one-a-day "today's rate".

## Other remaining tasks

### The user's own two

- **"How it works" docs**: the app is now too big to remember. The user wants an in-app or docs explanation of each flow. Started in `docs/how-it-works/`: chapter 1 is money and rates.
- **Simpler UX**: everything within 2 clicks, especially statements and warehouses. Do per-page UX passes.


## After deploying this branch

- Migrations run on deploy. New on `feat/rates-intraday`: `20261027120000_rates_intraday` (backfills `usdRate` on every order and invoice). New on `feat/statements`: `20261025120611_settings_statement_layout`. Already deployed earlier: `20261021092451_settings_week_start_day`, `20261021120521_invoice_credit_opened` (backfills existing returns) `20261022100000_print_engine` and `20261022131256_late_discounts`.
- The Docker image now installs Chromium for printing. The first build after pulling takes longer.
- Run `pnpm db:fix:product-names` once.
- The user changes the prod admin password themselves.
- Restart the dev server after pulling, because the Prisma client changed.

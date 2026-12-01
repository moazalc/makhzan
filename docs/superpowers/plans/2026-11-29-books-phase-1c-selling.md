# Books Phase 1c: Selling with Two Rates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bank rates can be entered (and are asked for every morning), products get USD list prices, named customers buy in USD, and every sale paid in dinars uses the rate for how the customer pays, with the bank rate difference stored on its own.

**Architecture:** The rate type already exists on `ExchangeRate` (1a). This phase lets people enter bank rates, reads them only on the two places a customer pays dinars (a payment against a USD debt, and the counter), and records the gap between the bank and cash rates in a new `bankRateDiffUsd` column. Measurement stays cash-only: every `usdRate` keeps coming from cash rates. Products › Pricing switches from LYD cost to the 1b USD cost.

**Tech Stack:** Next.js 16, Prisma 7 (generated client in `lib/generated/prisma`, committed), PostgreSQL, Vitest against `makhzan_test` (serial), Zod, next-intl-style dictionaries in `lib/i18n/dictionaries/{ar,en}.ts`.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md` (Phase 1 "Selling", "Two rates", D2, D3, D5, D12). Decisions from the user on 2026-11-28/29 are in `docs/superpowers/handoff-2026-11-28-books.md` items 7–13.

## Decisions

These settle what the spec leaves open. Items marked *(user)* came from the user; the rest are rulings in this plan, each open to change at review.

1. *(user)* A counter sale paid by transfer is counted at its USD price; the extra dinars from the bank rate go to bank rate difference, not to sales.
2. *(user)* A USD price change affects new documents only. Issued invoices keep their prices (they already do: lines are frozen).
3. *(user)* The app asks for today's USD cash and bank rates on the first page of the day. Only users with `settings:manage` see it. It can be closed but comes back on every page until both are entered. Users without the permission see nothing.
4. *(user)* A transfer payment is refused when no USD bank rate has been entered today (business timezone). A cash payment keeps today's behaviour: the latest cash rate on file.
5. **How the customer pays is picked on the payment**, as "Cash" or "Transfer (مصرف)", defaulted from the account: a `CASH` account (drawer) defaults to Cash, `CURRENT`/`SAVINGS` to Transfer. Asked only when the two rates matter: a USD debt paid from an LYD account, and the counter.
6. **That rate is not typed.** When a payment method is asked, the server reads today's rate of that type from the table and ignores any typed `rate`. Every other cross-currency payment (purchases, AED, a USD account) keeps the typed rate field.
7. **Counter sales stay LYD documents** (spec: "Counter (walk-in): LYD"). The invoice stores the rate type and rate its prices were converted at (`priceRateType`, `priceRate`) and its own `bankRateDiffUsd = totalUsd − round(totalBase ÷ priceRate, 2)`. Its `usdRate` stays the cash rate, so measurement is unchanged. A USD counter document was considered and rejected: refunds require the drawer's currency to match the note's, so a USD counter sale could not be refunded from the LYD drawer.
8. **On a payment**, `bankRateDiffUsd` on the allocation is the part of the USD gain that comes from the bank rate: `round((cash − round(amount × cashRate, 2)) ÷ usdRate, 2)` where `cashRate` is the USD cash rate the payment's `usdRate` came from. `fxGainLossUsd` drops by the same figure, and `fxGainLossBase` drops by the base gap `cash − round(amount × cashRate, 2)`. For a USD debt that leaves realised FX at 0, which is right: a dollar debt paid at the dollar's own cash rate has no FX gain in dollars.
9. **Named customers buy in USD**, enforced on the screens and the server actions (`createOrderAction`, `updateOrderAction` for `SALE`): a new sale order must be USD; an existing non-USD draft may keep its currency. The service layer stays general, so old LYD invoices keep working (payments, returns) and the 100+ tests that build LYD sales keep running. The counter action enforces LYD the same way.
10. **Products › Pricing prices in USD.** The suggestion is `costPriceUsd × (1 + margin)`, rounded with `roundPrice`. Applying writes USD prices and sets `Product.currency = USD`. LYD-listed products not yet repriced keep selling as today (the builders convert). `NO_COST` now means `costPriceUsd` is null; the `FOREIGN_CURRENCY` skip goes away.
11. **Documents.** A sale invoice prints, under the totals, one line per payment received in dinars: "Paid 750.00 LYD · Bank (مصرف) 7.50". An unpaid one prints none (it already prints only its own currency). A counter receipt prints its rate type and rate once. The payment voucher prints the rate type and rate when its allocations have one. Never both rates.
12. **No backfill.** Every payment and counter sale before 1c has `rateType`/`priceRateType` null, meaning cash. `bankRateDiffUsd` null counts as 0 in the checks.

## Global Constraints

- Measurement reads **cash rates only**: no `usdRate`, `*Usd` measurement or `documentRates`/`rateOn` call may read a `BANK` row. Only the payment and counter paths named here read bank rates.
- **Only USD has a bank rate.** Recording a `BANK` rate for any other currency fails with `MoneyError("BANK_RATE_USD_ONLY")`.
- "Today" means the business timezone (`AppSettings.timezone`, default `Africa/Tripoli`), never the server's.
- Labels: Arabic "كاش" / "مصرف", English "Cash" / "Bank (مصرف)"; payment method choices Arabic "كاش" / "تحويل مصرفي", English "Cash" / "Transfer". Add every string to both dictionaries.
- Money columns: rates `Decimal(18,6)`, USD differences `Decimal(18,2)`, matching the 1a columns.
- Error codes are short SCREAMING_SNAKE codes mapped in the dictionaries (`invoices.errors`, `money.errors`), like every existing error.
- After a schema change run `npx prisma generate` and commit the generated client. After code changes run `graphify update .`.
- TDD: each test is seen failing before the code exists. Run single files with `pnpm vitest run <file>`; the full suite with `pnpm test` before each commit that touches a service.
- Nothing is pushed, merged or deployed by the executor.

## Review Focus

1. A transfer payment entered just after midnight, when yesterday's bank rate is the latest: it must be refused with `NO_BANK_RATE_TODAY`, not settled at yesterday's rate. (Task 3 test "yesterday's bank rate is not today's".)
2. A cash payment of a USD debt from an LYD account after a bank rate was entered later the same day: it must still use the cash rate, and its `usdRate` must be the cash rate. (Task 3 test "a later bank rate does not touch a cash payment".)
3. A multi-invoice payment against two USD invoices by transfer: each allocation gets its own `bankRateDiffUsd`, and they add up to the payment's whole gap. (Task 3 test "bulk transfer splits the gap per invoice".)
4. A counter sale by transfer that is then refunded in full: the credit note reverses at the sale's frozen figures and carries the same `priceRateType`, `priceRate` and its own `bankRateDiffUsd`, so the two cancel. (Task 4 test "a full counter refund cancels the bank rate difference".)
5. The daily prompt for a user who closes it, then opens another page: it shows again; after both rates are entered it never shows again that day. (Task 2 tests on `missingDailyRates` plus the dialog's pathname reset.)

---

### Task 1: Entering bank rates

**Files:**
- Modify: `modules/money/schema.ts` (input gains `type`), `modules/money/service.ts` (`recordExchangeRate`, `listExchangeRates`, `getLatestRates`, `ExchangeRateRow`, `LatestRate`), `modules/money/columns.tsx`, `modules/money/components/exchange-rate-form.tsx`, `app/(app)/settings/exchange-rates/page.tsx`, `lib/fx.ts`, dictionaries
- Test: `tests/money/rate-types.test.ts` (new)

**Interfaces:**
- Produces: `exchangeRateInputSchema` field `type: "CASH" | "BANK"` (default `"CASH"`); `ExchangeRateRow.type`; `LatestRate = { currency; rate: ExchangeRateRow | null; bank: ExchangeRateRow | null }` (`bank` always null for non-USD); `todaysBankRate(db = prisma, now = new Date()): Promise<Prisma.Decimal | null>` in `lib/fx.ts`, the latest uncorrected USD `BANK` row with `effectiveFrom` between the start of today (business timezone) and `now`; `businessDayStart(now: Date, timezone: string): Date` exported from `lib/reports/period.ts` (built on its private `startOfDay`).

- [ ] **Step 1: Write the failing tests** in `tests/money/rate-types.test.ts`:
  - `"records a bank rate for USD"`: `recordExchangeRate({ currency: "USD", type: "BANK", rateToBase: "7.5" })` → row `type === "BANK"`; `rateRowOn("USD", new Date())` still returns the cash row.
  - `"refuses a bank rate for AED"`: rejects with `MoneyError` code `BANK_RATE_USD_ONLY`.
  - `"latest rates show cash and bank side by side"`: after a cash 7 and a bank 7.5, `getLatestRates()` USD entry has `rate.rateToBase === "7"`, `bank.rateToBase === "7.5"`; AED entry `bank === null`.
  - `"history rows carry their type"`: `listExchangeRates()` rows include `type`.
  - `"today's bank rate"`: none → `todaysBankRate()` is null; a bank row effective 1 hour ago (same business day) → its rate; a bank row effective at yesterday's start-of-day + 1h, with `now` = today's start + 1 min → null.
  - `"businessDayStart uses the business timezone"`: `businessDayStart(new Date("2026-11-28T23:30:00Z"), "Africa/Tripoli")` equals `new Date("2026-11-28T22:00:00Z")` (Tripoli is UTC+2).
- [ ] **Step 2: Run** `pnpm vitest run tests/money/rate-types.test.ts`. Expected: FAIL (no `type` on input, no `todaysBankRate`).
- [ ] **Step 3: Implement.** Schema field `type: z.enum(["CASH","BANK"]).default("CASH")`, read from FormData key `type`. The record command writes `type` and adds it to the audit `after`. `getLatestRates` runs the existing cash query and, for USD only, the same query with `type: "BANK"`. Form: a "Rate type" select, shown only when currency is USD (otherwise submits CASH). Page: today's-rate cards show "Cash" and, for USD, "Bank (مصرف)"; the history table gets a type column.
- [ ] **Step 4: Run** the new file and `tests/money` → PASS.
- [ ] **Step 5: Commit** `feat(money): enter bank rates alongside cash rates`.

### Task 2: The daily rate prompt

**Files:**
- Create: `modules/money/daily.ts` (service), `modules/money/components/daily-rate-prompt.tsx` (client dialog)
- Modify: `modules/money/actions.ts` (`recordDailyRatesAction`), `modules/money/schema.ts` (`dailyRatesSchema`), `app/(app)/layout.tsx`, dictionaries
- Test: `tests/money/daily-rates.test.ts` (new)

**Interfaces:**
- Consumes: `businessDayStart` (Task 1), `getSettings().timezone`, `can(user, "settings:manage")`.
- Produces: `missingDailyRates(now = new Date()): Promise<{ cash: boolean; bank: boolean }>`, true where no uncorrected USD row of that type has `effectiveFrom` in [start of today, now]. `recordDailyRates(input: { cash: string; bank: string })`: one command (`permission: "settings:manage"`, audit action `exchange-rate.daily`) writing a USD CASH and a USD BANK row effective now in one transaction; either value may be omitted when that rate is already entered today, but at least one is required.

- [ ] **Step 1: Write the failing tests:**
  - `"both missing on a fresh day"` → `{ cash: true, bank: true }`.
  - `"yesterday's rates do not count"`: rows effective yesterday → both true.
  - `"entering both clears the prompt"`: `recordDailyRates({ cash: "7", bank: "7.5" })` → `{ cash: false, bank: false }`, and two rows exist with types CASH and BANK.
  - `"a corrected rate still counts as entered"`: correct today's cash row → `cash` stays false (the correction is itself a row today).
  - `"only settings:manage may record"`: as a user without it, `recordDailyRates` rejects with `ForbiddenError`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The layout calls `missingDailyRates()` only when `can(user, "settings:manage")` and passes `{ cash, bank }` to `<DailyRatePrompt>`, rendered only if either is true. The dialog has a `RateField` per missing rate, a Save that calls `recordDailyRatesAction` (which `revalidatePath("/", "layout")`), and a close button. Closing sets local `dismissed` state that resets whenever `usePathname()` changes, so it returns on the next page. Title "أسعار اليوم" / "Today's rates".
- [ ] **Step 4: Run** the new file → PASS; `pnpm build` type-checks the layout.
- [ ] **Step 5: Commit** `feat(money): ask for today's cash and bank rates`.

### Task 3: Paying a USD debt in dinars, cash or transfer

**Files:**
- Create: `prisma/migrations/20261129100000_payment_rate_type/migration.sql`
- Modify: `prisma/schema/invoices.prisma` (`PaymentAllocation.rateType RateType?`, `PaymentAllocation.bankRateDiffUsd Decimal? @db.Decimal(18, 2)`), `modules/invoices/schema.ts` (`paymentInputSchema.rateType`), `modules/invoices/service/shared.ts` (`paymentRates`, `paymentFx`), `modules/invoices/service/sales.ts` (`registerPaymentTx`), `modules/invoices/actions.ts` (`registerPaymentAction`, `registerBulkPaymentAction`), `modules/invoices/components/payment-dialog.tsx`, `modules/invoices/components/bulk-payment-form.tsx`, `lib/reconcile/checks.ts`, `lib/backfill/usd.ts`, dictionaries
- Test: `tests/money/payment-rate-type.test.ts` (new), `tests/reconcile/usd-checks.test.ts` (one case)

**Interfaces:**
- Consumes: `todaysBankRate` (Task 1), `rateRowOn(currency, date, db, type)`.
- Produces: `paymentInputSchema.rateType?: "CASH" | "BANK"`; `paymentRatesNeedMethod(invoiceCurrency, accountCurrency): boolean` (true only for USD → LYD); `paymentFx(...)` gains `cashInvoiceToAccount: Prisma.Decimal | null` (the cash rate for the same pair; null when no method applies) and returns `bankRateDiffBase` and `bankRateDiffUsd` (both null when no method applies or the method is CASH); `InvoiceError("PAYMENT_METHOD_REQUIRED")`, `InvoiceError("NO_BANK_RATE_TODAY")`.

- [ ] **Step 1: Write the failing tests** (cash 7, bank 7.5 on file today; a $1,000 USD invoice; an LYD account):
  - `"transfer pays at the bank rate and books the gap on its own"`: `registerPayment({ ..., rateType: "BANK", allocations: [{ amount: "1000" }] })` → the LYD account moves +7,500.00; the allocation has `rateType "BANK"`, `usdRate 7`, `amountUsd 1071.43`, `bankRateDiffUsd 71.43`, `fxGainLossUsd 0.00`, `fxGainLossBase 0.00`.
  - `"cash pays at the cash rate"`: `rateType: "CASH"` → +7,000.00, `bankRateDiffUsd` null, `fxGainLossUsd 0.00`.
  - `"a typed rate is ignored when the method decides"`: `rate: "9"` with `rateType: "CASH"` → +7,000.00.
  - `"yesterday's bank rate is not today's"`: only a bank row effective yesterday → rejects `NO_BANK_RATE_TODAY`.
  - `"a later bank rate does not touch a cash payment"`: bank rate entered after the cash one → a CASH payment still moves +7,000.00 and its allocation `usdRate` is 7.
  - `"bulk transfer splits the gap per invoice"`: invoices of $600 and $400 paid in one payment by transfer → `bankRateDiffUsd` 42.86 and 28.57; account +7,500.00.
  - `"no method needed for an LYD invoice"`: an LYD invoice paid from an LYD account without `rateType` → succeeds, `rateType` null.
  - `"the method is required for a USD debt paid in dinars"`: no `rateType` → rejects `PAYMENT_METHOD_REQUIRED`.
  - In `tests/reconcile/usd-checks.test.ts`: `"a transfer payment passes the USD checks"`, plus a drift case where `bankRateDiffUsd` + 0.01 fails `usd-measure` on column `fxGainLossUsd` or `bankRateDiffUsd`.
- [ ] **Step 2: Run** both files → FAIL.
- [ ] **Step 3: Migration and generate.** Add the two nullable columns; `npx prisma generate`.
- [ ] **Step 4: Implement.** `paymentRates` takes `rateType`. When `paymentRatesNeedMethod` is true it requires `rateType`, sets `invoiceToAccount` from the table (CASH: `rateOn("USD", on, tx)`; BANK: `todaysBankRate(tx, on)` or `NO_BANK_RATE_TODAY`) and returns `cashInvoiceToAccount` = the cash rate. `paymentFx` computes the gap per Decision 8 and subtracts it from both FX figures. `registerPaymentTx` writes `rateType` and `bankRateDiffUsd` on each allocation. The reconcile FX formula becomes `sign × (amountUsd − booked) − COALESCE(bankRateDiffUsd, 0)`, and a new part checks `bankRateDiffUsd` is null unless `rateType = 'BANK'`. The 1a backfill's `fxGainLossUsd` subtracts `bankRateDiffUsd` the same way. UI: when the invoice is USD and the chosen account is LYD, both payment forms replace the rate field with a Cash/Transfer choice (default per Decision 5) and show the LYD amount at that type's daily rate; the bank choice is disabled with a hint when no bank rate is entered today. `dailyRates` callers that need the bank rate get it from a new `dailyBankRate` key on the page props.
- [ ] **Step 5: Run** both files, `tests/reconcile`, `tests/backfill`, then `pnpm test` → PASS.
- [ ] **Step 6: Commit** `feat(invoices): pay a USD debt in dinars at the cash or bank rate`.

### Task 4: The counter with two rates

**Files:**
- Create: `prisma/migrations/20261129110000_counter_rate_type/migration.sql`
- Modify: `prisma/schema/invoices.prisma` (`Invoice.priceRateType RateType?`, `Invoice.priceRate Decimal? @db.Decimal(18, 6)`, `Invoice.bankRateDiffUsd Decimal? @db.Decimal(18, 2)`), `modules/invoices/schema.ts` (`counterSaleSchema.rateType`, required), `modules/invoices/service/sales.ts` (`sellAtCounter`), `modules/invoices/service/returns.ts` (credit note copies the three), `modules/invoices/actions.ts` (`sellAtCounterAction`: currency must be LYD), `modules/invoices/components/counter-sale-builder.tsx`, `app/(app)/invoices/counter/page.tsx`, `lib/reconcile/checks.ts`, dictionaries
- Test: `tests/money/counter-rate-type.test.ts` (new)

**Interfaces:**
- Consumes: `todaysBankRate` (Task 1), `NO_BANK_RATE_TODAY` (Task 3).
- Produces: `counterBankRateDiffUsd(totalBase, usdRate, priceRate): Prisma.Decimal | null` in `modules/invoices/service/shared.ts` (Decision 7; null when `usdRate` is null), used by the sale and by credit notes.

- [ ] **Step 1: Write the failing tests** (cash 7, bank 7.5; a product listed at $100; an LYD drawer):
  - `"a transfer counter sale is priced at the bank rate"`: `sellAtCounter({ currency: "LYD", rateType: "BANK", lines: [{ unitPrice: "750", ... }] })` → invoice `priceRateType "BANK"`, `priceRate 7.5`, `usdRate 7`, `totalUsd 107.14`, `bankRateDiffUsd 7.14`; the drawer +750.00.
  - `"a cash counter sale has no gap"`: `rateType: "CASH"` → `priceRate 7`, `bankRateDiffUsd` null.
  - `"no bank rate today refuses a transfer sale"` → rejects `NO_BANK_RATE_TODAY` and writes nothing.
  - `"a full counter refund cancels the bank rate difference"`: `refundAtCounter` for all lines → the credit note has `priceRateType "BANK"`, `priceRate 7.5`, `bankRateDiffUsd 7.14`.
  - `"the counter action refuses a non-LYD sale"`: `sellAtCounterAction` with `currency: "USD"` → error `COUNTER_MUST_BE_LYD`.
  - A reconcile case: `"a counter gap that does not follow fails"`: `bankRateDiffUsd` + 0.01 → `usd-measure` names `Invoice.bankRateDiffUsd`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Migration and generate.**
- [ ] **Step 4: Implement.** `sellAtCounter` resolves the price rate (CASH: `rateOn("USD", date)`; BANK: `todaysBankRate` or refuse) before the transaction and stores the three columns. Line prices stay as the client sends them. The builder fixes the document currency to LYD, adds the Cash/Transfer choice (default from the drawer per Decision 5), converts USD list prices at that type's rate, and shows the rate used beside the total. The reconcile part: for invoices with `priceRateType = 'BANK'`, `bankRateDiffUsd = "totalUsd" − ROUND("totalBase" / "priceRate", 2)`; otherwise null.
- [ ] **Step 5: Run** the new file, `tests/invoices`, `tests/reconcile`, then `pnpm test` → PASS.
- [ ] **Step 6: Commit** `feat(invoices): counter sales priced at the cash or bank rate`.

### Task 5: Named customers buy in USD

**Files:**
- Modify: `modules/invoices/actions.ts` (`createOrderAction`, `updateOrderAction`), `modules/invoices/components/order-builder.tsx`, `app/(app)/invoices/orders/new/page.tsx`, dictionaries
- Test: `tests/invoices/sale-currency.test.ts` (new)

**Interfaces:**
- Produces: `InvoiceError("SALE_MUST_BE_USD")`; `saleCurrencyAllowed(next: Currency, current: Currency | null): boolean` in `modules/invoices/service/orders.ts`, true when `next` is USD or equals `current` (an existing draft's currency).

- [ ] **Step 1: Write the failing tests:**
  - `"a new sale order must be USD"`: `createOrderAction` with an LYD sale order → `SALE_MUST_BE_USD`; with USD → created.
  - `"an existing LYD draft may keep its currency"`: `updateOrderAction` on an LYD draft, still LYD → saved.
  - `"an existing draft cannot move to another non-USD currency"`: LYD draft updated to AED → `SALE_MUST_BE_USD`.
  - `"purchase orders are unaffected"`: an LYD purchase order is created.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The guard sits in the two actions, for `direction: "SALE"` only. The sale order builder opens in USD and hides the currency picker for new sale orders; editing a non-USD draft shows its currency read-only.
- [ ] **Step 4: Run** the new file and `tests/invoices` → PASS.
- [ ] **Step 5: Commit** `feat(invoices): sale orders for named customers are in USD`.

### Task 6: USD list prices on Products › Pricing

**Files:**
- Modify: `modules/products/pricing.ts` (`isRepriceable`), `modules/products/reprice.ts` (`toRow`, `getShipmentPricing`, `getRepriceCandidates`, `countPriceDrift`, the apply command), `modules/products/components/reprice-table.tsx`, `app/(app)/products/pricing/page.tsx`, the product form's margin boxes (`modules/products/components/`), dictionaries
- Test: `tests/products/reprice.test.ts` (update existing cases), `tests/products/pricing.test.ts` (update)

**Interfaces:**
- Produces: `isRepriceable({ costPriceUsd }): boolean` (cost present and > 0); `RepriceRow.costPriceUsd: string | null` replacing `costPriceBase` as the price basis; `RepriceRow.purchaseUnitCostUsd` (the shipment's `ReceiptLine.unitCostUsd`) replacing `purchaseUnitCostBase`; `SkipReason = "NO_COST" | "LOCKED"`.

- [ ] **Step 1: Write the failing tests:**
  - `"suggests USD prices from USD cost"`: product `costPriceUsd 10`, retail margin 30 → suggested retail 13 (USD).
  - `"applying switches the product to USD"`: an LYD-listed product with `costPriceUsd 10` → after apply, `currency "USD"`, `retailPrice 13`.
  - `"no USD cost is skipped"`: `costPriceUsd` null → skip `NO_COST`.
  - `"a locked price is skipped"` (unchanged behaviour).
  - `"drift compares USD prices with USD cost"`: a USD product priced 12 at cost 10 and 30% → counted by `countPriceDrift`.
  - `"the product form's margin reads USD cost for a USD product"`: `marginFromPrice(costPriceUsd, price)` is what the form shows (component-level test only if the form already has one; otherwise covered by the service tests).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Every margin computation reads `costPriceUsd`; the table's cost column shows USD; applying writes `currency: "USD"`. Remove the `FOREIGN_CURRENCY` reason and its dictionary entries.
- [ ] **Step 4: Run** `tests/products`, then `pnpm test` → PASS.
- [ ] **Step 5: Commit** `feat(products): price in USD from the USD cost`.

### Task 7: Documents show the rate used

**Files:**
- Modify: `modules/invoices/components/invoice-document.tsx` (payments in dinars, counter rate), `modules/invoices/service/invoice-reads.ts` (load allocations' `rateType`, `exchangeRate`, cash amount; the invoice's `priceRateType`, `priceRate`), `app/(print)/banking/transactions/[id]/voucher/page.tsx` and its data read, `modules/invoices/components/voucher-summary.tsx`, `app/(app)/invoices/[id]/page.tsx` (payments list shows the rate type), dictionaries
- Test: `tests/invoices/document-rates.test.ts` (new, against the read functions)

**Interfaces:**
- Produces: `rateLabel(type: RateType | null, rate: string, dict): string` in `modules/money/rate-label.ts` → "Cash 7.00" / "Bank (مصرف) 7.50" (null type reads as Cash), the one formatter every document uses.

- [ ] **Step 1: Write the failing tests:**
  - `"an unpaid USD invoice has no dinar payments to print"`: the invoice read returns `dinarPayments: []`.
  - `"a paid USD invoice lists each dinar payment with its rate type"`: after a transfer payment → `dinarPayments: [{ amount: "7500.00", currency: "LYD", rateType: "BANK", rate: "7.5" }]`.
  - `"a counter sale carries its price rate"`: the read returns `priceRateType "BANK"`, `priceRate "7.5"`.
  - `"rateLabel"`: `rateLabel("BANK", "7.5", en)` is `"Bank (مصرف) 7.50"`; `rateLabel(null, "7", en)` is `"Cash 7.00"`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The invoice document adds the lines from Decision 11 below the totals block; the counter receipt adds its rate line once; the voucher adds the rate line when any allocation has a `rateType`. Neither prints the other rate.
- [ ] **Step 4: Run** the new file, `pnpm build` → PASS.
- [ ] **Step 5: Commit** `feat(documents): print the rate a payment used`.

### Task 8: Docs and release notes

**Files:**
- Modify: `docs/how-it-works/money.md` (bank rates, the daily prompt, payment method, bank rate difference on allocations and counter invoices), `docs/runbook.md` §3.1 (two migrations, no backfill, enter today's bank rate right after release), `docs/gaps.md` (refunds of a USD invoice paid by transfer return at the refund's own typed rate; a corrected bank rate does not restate past payments), `docs/superpowers/handoff-2026-11-28-books.md` (1c built), `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md` ("Two rates": the daily prompt, the counter gap on the invoice)
- Test: none (docs only); run `pnpm test` once more and record the count in the handoff.

- [ ] **Step 1: Write the docs.**
- [ ] **Step 2: Run** `pnpm test` and `npx tsc --noEmit` → PASS; `graphify update .`.
- [ ] **Step 3: Commit** `docs: phase 1c selling with two rates`.

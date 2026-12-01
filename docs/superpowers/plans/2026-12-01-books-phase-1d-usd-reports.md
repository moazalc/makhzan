# Books Phase 1d: Reports in USD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every report and summary that measures the business (sales and margin, the dashboard's sales and margin tiles, a party's yearly history, expenses, stock value) shows US dollars instead of dinars, and a one-off before/after page shows the client what changed.

**Architecture:** Phases 1a–1c already store a USD twin beside every measured LYD figure (`Invoice.usdRate`, `DeliveryLine.unitCostUsd`, `InvoiceLine.expectedUnitCostUsd`, `Expense.amountUsd`, `Product.costPriceUsd`, `bankRateDiffUsd`). This phase changes only reads. Each report query computes its USD figures **beside** the LYD ones in the same statement (`revenueUsd` next to `revenueBase`), the screens switch to the USD fields, and the before/after page reads both from the same run, so the two columns can never come from different queries. No migration, no backfill.

**Tech Stack:** Next.js 16, Prisma 7 (raw SQL report queries), PostgreSQL, Vitest against `makhzan_test` (serial), dictionaries in `lib/i18n/dictionaries/{ar,en}.ts`.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md` (Phase 1 "Reports switch to USD, with a before/after report"; D1; D12; Release safety 4). Two-rate decisions: `docs/superpowers/handoff-2026-11-28-books.md` items 5, 7, 10.

## Decisions

Items marked *(user)* came from the user (2026-12-01). The rest are rulings in this plan, each open to change at review.

1. *(user)* **1d is reports only.** The expense payment rate column the spec lists under Phase 1 already shipped in 1a (`AccountTransaction.settledAmount` / `settledRate`, filled by `lib/backfill/usd.ts` from the description). Nothing to build. The handoff is corrected in Task 6.
2. *(user)* **USD only on screen.** Measured figures show in USD. The LYD figures stay stored and stay in the query results (the before/after page needs them), but no screen except the before/after page shows them.
3. *(user)* **The before/after report is a printable page**, `/reports/before-after`, plus its print route.
4. **What switches:** Sales & margin (both directions, every dimension, chart, KPI cards, export, print), the dashboard Sales and Margin tiles, the party page's 12-month history, the expense summary card (and "gross margin less recorded expenses"), the Inventory valuation report, the stock-levels cost/value columns and each warehouse's stock value. **What stays per currency:** anything that is a holding (D1): cash, account balances, cash flow tile, receivables aging, statements, invoice and payment documents, the invoice page's base-view toggle.
5. **USD revenue per line** = `lineSubtotal × exchangeRate ÷ R × lateDiscountRatio`, where `R` = `Invoice.priceRate` when the line is `bankPriced` and `priceRate` is set, else `Invoice.usdRate`. That is how a counter sale paid by transfer counts at its USD price, with the extra dinars left out of sales (handoff item 10). The late-discount ratio is the one the query already uses (currency-free).
6. **USD cost per line** follows the LYD rule (R3/R4) with the USD columns: `DeliveryLine.unitCostUsd` for what was delivered, `InvoiceLine.expectedUnitCostUsd` for the rest. A delivery line with a null `unitCostBase` but a known `unitCostUsd` is costed in USD (1b plan item 5): USD margin can be known where LYD margin was not.
7. **A document with no dollar rate is unmeasured, never zero.** An invoice whose `usdRate` is null (no USD rate existed on its date) adds to the LYD figures as today but is left out of every USD figure. Its count goes in `meta.unmeasured` and a note on the screen and the print sheet says so ("3 documents have no dollar rate and are left out"). Expenses the same, via a null `amountUsd`. Products with a null `costPriceUsd` already make a stock value unknown (existing rule: one unknown makes the total unknown).
8. **Bank rate difference gets its own card** on Sales & margin (sale side only), beside the expense card: Σ `Invoice.bankRateDiffUsd` over sale invoices and credit notes dated in the period (credit notes subtract), plus Σ `PaymentAllocation.bankRateDiffUsd` over allocations of sale payments whose cash moved in the period. It is not added to margin or to "margin less expenses" (spec: its own P&L line in Phase 4). Without the card those dollars appear nowhere.
9. **Margin %** in USD is `marginUsd ÷ costedRevenueUsd`, the same rule as LYD.
10. **Field names:** every row type keeps its `*Base` fields and gains `*Usd` twins (`revenueUsd`, `cogsUsd`, `marginUsd`, `marginPctUsd`, `costedRevenueUsd`, `valueUsd`, `amountUsd`, `totalUsd`). Report settings gain `measureCurrency` (= `MEASURE_CURRENCY` from `lib/measure.ts`), and column builders take it instead of `baseCurrency`.
11. **Rounding:** each USD figure is summed unrounded in SQL and rounded to the cent once per row, like the LYD figures. A row's USD revenue may therefore differ from Σ `Invoice.totalUsd` by a cent or so; this is expected and is not checked.

## Global Constraints

- Measurement reads **cash rates only**. A USD figure divides by `usdRate` (cash). The single exception is Decision 5's `priceRate` on bank-priced counter lines, which is how the bank part is taken *out* of sales.
- **Never coerce an unknown to zero.** A null USD value is left out and counted (Decision 7), or makes the total unknown where the LYD rule already does.
- Holdings stay in their own currency (Decision 4). Do not touch aging, statements, cash, documents.
- Every new string goes in both dictionaries. Arabic for dollar: "دولار"; currency code shown via `formatMoney(value, "USD", locale)`.
- One query per report: the screen, export, print and before/after page call the same runner. No second query shaped like the first.
- TDD: each test seen failing first. Single file: `pnpm vitest run <file>`. Full suite `pnpm test` before each commit that touches a runner. `pnpm tsc --noEmit` and `pnpm build` clean before the final commit.
- After code changes run `graphify update .` (if `graphify-out/` exists).
- Nothing is pushed, merged or deployed by the executor.

## Review Focus

1. A period that mixes invoices with and without a dollar rate: USD totals cover only the measured ones, and the note shows the count; LYD totals are unchanged. (Task 1 test "an invoice with no dollar rate is left out and counted".)
2. A bank-priced counter sale refunded in full: its credit note reverses USD revenue at the same `priceRate`, so sales net to 0, and the bank rate difference card nets to 0. (Task 1 test "a refunded transfer counter sale nets to zero"; Task 2 test "a full refund cancels the card".)
3. A late discount on a USD invoice: `revenueUsd` = `subtotalUsd − lateDiscountUsd` to the cent. (Task 1 test "a late discount reduces USD revenue".)
4. The search box narrowing a report: the recomputed footer (`modules/reports/summaries.ts`, `sales-margin-summary.ts`) must sum the USD fields, or the footer silently shows LYD-shaped USD. (Task 1 and Task 4 summarize tests.)
5. A product with a dinar cost but no dollar cost: its stock value is unknown in USD (and the total is unknown), even though the old LYD value was known. (Task 4 test "no USD cost means unknown value".)

---

### Task 1: Sales & margin in USD (report, dashboard tiles, party history)

**Files:**
- Modify: `modules/invoices/reports.ts` (`RawRow`, SQL, `toRow`, `totalsOf`, `sortRows`, `SalesMarginRow`, `meta`), `modules/invoices/sales-margin-summary.ts`, `modules/invoices/sales-margin-columns.tsx`, `modules/reports/catalogue.ts` (sales-margin entry: kpis, kpiNote, chartSeries, columns), `modules/reports/types.ts` (`ReportMeta.unmeasured`, `ReportParams.measureCurrency`), `modules/reports/engine.ts` and `modules/reports/resolve.ts` (fill `measureCurrency`), `modules/invoices/sales-pulse.ts` (`figures`, `getSalesPulse`, `getPartyHistory`), `components/reports/report-cards.tsx` (margin card reads `marginUsd`), `app/(app)/reports/[key]/page.tsx` and `components/reports/report-document.tsx` (currency = `measureCurrency`, render the unmeasured note), dictionaries
- Create: `components/reports/unmeasured-note.tsx`
- Test: `tests/reports/sales-margin.test.ts` (extend), `tests/reports/sales-margin-summary.test.ts` (new if none covers `summarizeSalesMargin`), `tests/invoices/sales-pulse.test.ts` (extend if it exists, else new)

**Interfaces:**
- Produces: `SalesMarginRow` gains `revenueUsd: string; cogsUsd: string | null; marginUsd: string | null; marginPctUsd: string | null; costedRevenueUsd: string`. `ReportMeta.unmeasured?: number` (documents with no dollar rate in the window). `ReportParams.measureCurrency: string` and `ReportSettings.measureCurrency`. `UnmeasuredNote({ unmeasured, locale })` renders nothing for 0/undefined. `getSalesPulse().currency` and `getPartyHistory().currency` become `"USD"` and their figures read the USD fields.

- [ ] **Step 1: Write the failing tests** in `tests/reports/sales-margin.test.ts` (USD cash rate 10 unless stated; reuse the file's existing builders):
  - `"measures revenue and margin in dollars"`: an LYD invoice, subtotal 1,000, `usdRate` 10, delivered with `unitCostBase` 600 / `unitCostUsd` 60 for qty 1 → row `revenueBase "1000"`, `revenueUsd "100"`, `cogsUsd "60"`, `marginUsd "40"`, `marginPctUsd "40"`.
  - `"a USD invoice measures to its own amount"`: USD invoice subtotal 250 (`exchangeRate` = `usdRate` = 7) → `revenueUsd "250"`.
  - `"an undelivered line uses its expected USD cost"`: no delivery, `expectedUnitCostUsd` 45 → `cogsUsd "45"`.
  - `"a delivery with no LYD cost can still be costed in USD"`: `unitCostBase` null, `unitCostUsd` 50 → `cogsBase` null, `cogsUsd "50"`.
  - `"an invoice with no dollar rate is left out and counted"`: one invoice at `usdRate` 10 (1,000) and one with `usdRate` null (500) → totals `revenueBase "1500"`, `revenueUsd "100"`, `meta.unmeasured === 1`.
  - `"a late discount reduces USD revenue"`: USD invoice subtotal 200, late discount 20 → `revenueUsd "180"`.
  - `"a transfer counter sale counts at its USD price"`: counter sale, line `bankPriced` true, `lineSubtotal` 750 LYD, `priceRate` 7.5, `usdRate` 7 → `revenueUsd "100"` (not 107.14).
  - `"a refunded transfer counter sale nets to zero"`: the same sale plus a full credit note → total `revenueUsd "0"`.
  - `"purchases are measured in dollars"`: purchase invoice LYD 2,000 at `usdRate` 10, direction purchase → `revenueUsd "200"`.
  - `"summarize sums the dollar fields"`: `summarizeSalesMargin` over two rows with `revenueUsd` "100.10"/"0.20", `costedRevenueUsd` same, `cogsUsd` "50"/null → `revenueUsd "100.3"`, `cogsUsd "50"`, `marginUsd "50.1"` (match the file's existing string style).
  - In the pulse test: `"the dashboard tiles read dollars"`: one invoice this month as in the first test → `getSalesPulse(now).currency === "USD"`, `month.revenue === "100"`.
- [ ] **Step 2: Run** `pnpm vitest run tests/reports/sales-margin.test.ts` (and the pulse file). Expected: FAIL (`revenueUsd` undefined).
- [ ] **Step 3: Implement the query.** In `line_costs`/`line_cost` add the USD twins (`cost_total_usd`, `unknown_usd`, `cost_usd`) using `unitCostUsd` / `expectedUnitCostUsd` with the same CASE rules. In `base` add `revenue_usd_gross` per Decision 5: NULL when `i."usdRate" IS NULL`. In `priced` add `revenue_usd` and `cogs_usd` (credit-note branches mirror `cogs` using `oc.cost_usd`). Final SELECT adds `revenue_usd`, `cogs_usd`, `costed_revenue_usd` (`FILTER (WHERE cogs_usd IS NOT NULL AND revenue_usd IS NOT NULL)`), and `unmeasured_documents` = `COUNT(DISTINCT invoice_id) FILTER (WHERE revenue_usd IS NULL)`. Sum `unmeasured_documents` across rows into `meta.unmeasured` (count distinct across the window: if one invoice spans rows, e.g. by product, compute it with a separate `COUNT(DISTINCT)` over `base` in the same statement as a window total, not a sum of per-row counts). `toRow`, `totalsOf` and `summarizeSalesMargin` compute the USD fields with the same rules as the LYD ones. `sortRows` ranks by `revenueUsd`.
- [ ] **Step 4: Switch the screens.** Catalogue sales-margin: kpis `["revenueUsd", ...]`, kpiNote on `marginUsd` reading `marginPctUsd`, chart series on the USD fields (NaN for a null margin, as today), `columns: (params) => salesMarginColumns(params, params.measureCurrency)` with column accessors on the USD fields. Engine/resolve fill `measureCurrency: MEASURE_CURRENCY`. Report page and print sheet format with `measureCurrency` and render `<UnmeasuredNote>` beside `<CoverageNote>`. `report-cards.tsx` margin reads `marginUsd`. `sales-pulse.ts`: `figures()` reads `revenueUsd`/`marginUsd`/`marginPctUsd`; `currency: MEASURE_CURRENCY`; `getPartyHistory` sums `revenueUsd`. Dictionary: `reports.unmeasured`: en "{n} document(s) have no dollar rate and are left out of the dollar figures.", ar "{n} مستند/مستندات بلا سعر دولار، ولم تُحسب في أرقام الدولار.".
- [ ] **Step 5: Run** the two test files, then `pnpm vitest run tests/reports tests/invoices` → PASS. Fix any existing assertion that read `currency` from the pulse/history by updating it to `"USD"` only where the test is about display currency.
- [ ] **Step 6: Commit** `feat(reports): sales and margin measured in dollars`.

### Task 2: Bank rate difference card

**Files:**
- Create: `modules/invoices/bank-rate-report.ts`
- Modify: `components/reports/report-cards.tsx`, `app/(app)/reports/[key]/page.tsx` (fetch it beside the expense summary, sale direction only, behind `reports:sales`), print sheet if it renders the expense card, dictionaries
- Test: `tests/reports/bank-rate-difference.test.ts` (new)

**Interfaces:**
- Consumes: `ResolvedPeriod` from `lib/reports/period.ts`.
- Produces: `runBankRateDifference(period: ResolvedPeriod): Promise<{ totalUsd: string; counterUsd: string; paymentsUsd: string }>` (strings, 2 dp, `"0"` when none).

- [ ] **Step 1: Write the failing tests:**
  - `"sums counter sales and transfer payments in the period"`: the Task 1 counter sale (gap 7.14) and a transfer payment whose allocation has `bankRateDiffUsd` 3.50, both in the period → `{ counterUsd: "7.14", paymentsUsd: "3.5", totalUsd: "10.64" }`.
  - `"a full refund cancels the card"`: the counter sale plus its full credit note → `counterUsd "0"`.
  - `"outside the period is not counted"`: same rows dated before `period.from` → all `"0"`.
  - `"purchases never count"`: a purchase-side allocation with a non-null `bankRateDiffUsd` set by hand → not counted.
- [ ] **Step 2: Run** → FAIL (module missing).
- [ ] **Step 3: Implement** one raw query: invoices `direction = 'SALE'`, status VALIDATED/PARTIALLY_PAID/PAID, `date` in period, Σ sign × `bankRateDiffUsd` (credit note sign −1, unless the stored credit-note value already carries its sign; the refund test decides which, so check how 1c stores it in `modules/invoices/service/returns.ts` `bankRateDiffOf`); allocations joined to sale invoices, dated by their cash movement's value date in period, Σ `bankRateDiffUsd`. Nulls count as 0. Enforce `reports:sales`. Card: label en "Bank rate difference", ar "فرق سعر المصرف"; value `formatMoney(totalUsd, "USD", locale)`; a one-line hint en "Extra dinars from transfers at the bank rate. Not part of margin.", ar "دنانير إضافية من التحويلات بسعر المصرف، لا تدخل في الربح.".
- [ ] **Step 4: Run** the file and `tests/reports` → PASS.
- [ ] **Step 5: Commit** `feat(reports): bank rate difference card`.

### Task 3: Expense summary in USD

**Files:**
- Modify: `modules/banking/reports.ts`, `components/reports/report-cards.tsx`, dictionaries if the card's labels name the currency
- Test: `tests/reports/expense-summary.test.ts` (extend)

**Interfaces:**
- Produces: `ExpenseSummaryRow.amountUsd: string`; `ExpenseSummary` gains `totalUsd: string`, `unmeasured: number`, `measureCurrency: string`, and `marginLessExpensesUsd(marginUsd: string | null): string | null`. `marginLessExpenses` (base) stays for the before/after page.

- [ ] **Step 1: Write the failing tests:**
  - `"expenses are summed in dollars"`: two expenses, `amountBase` 700 / `amountUsd` 100 and `amountBase` 140 / `amountUsd` 20, same category → row `amountUsd "120"`, `totalUsd "120"`.
  - `"an expense with no dollar value is left out and counted"`: add one with `amountUsd` null → `totalUsd "120"`, `unmeasured 1`, `totalBase` still includes it.
  - `"margin less expenses in dollars"`: `marginLessExpensesUsd("400")` → `"280"`; `marginLessExpensesUsd(null)` → null.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Add `SUM(e."amountUsd")` and `COUNT(*) FILTER (WHERE e."amountUsd" IS NULL)` to the query; order rows by the USD sum. Card shows `totalUsd` and `marginLessExpensesUsd(totals.marginUsd)` in USD, plus the unmeasured note when `unmeasured > 0`.
- [ ] **Step 4: Run** the file and `tests/reports` → PASS.
- [ ] **Step 5: Commit** `feat(reports): expense summary in dollars`.

### Task 4: Stock value in USD

**Files:**
- Modify: `modules/warehouses/reports.ts` (`InventoryRow.valueUsd`, query on `p."costPriceUsd"`, sort and totals), `modules/reports/summaries.ts` (`summarizeInventory`), `modules/warehouses/inventory-columns.tsx`, catalogue inventory entry (columns with `measureCurrency`, chart on `valueUsd`), `modules/warehouses/service.ts` (`getWarehouseFigures` value on `costPriceUsd`; the stock-levels rows select `costPriceUsd`), `modules/warehouses/stock-columns.tsx` (cost and value columns in USD; option renamed `measureCurrency`), `lib/export/registry.ts` (`stock-levels` passes `measureCurrency: MEASURE_CURRENCY`), the warehouse list page that formats the value
- Test: `tests/reports/inventory.test.ts` (extend), the warehouses service test that covers `getWarehouseFigures` (extend)

**Interfaces:**
- Produces: `InventoryRow.valueUsd: string | null` (`valueBase` kept); `WarehouseFigures.value` is now USD (`uncosted` counts null `costPriceUsd`); `stockColumns({ ..., measureCurrency })`.

- [ ] **Step 1: Write the failing tests:**
  - `"stock is valued at USD cost"`: product qty 10, `costPriceBase` 70, `costPriceUsd` 10 → row `valueBase "700"`, `valueUsd "100"`.
  - `"no USD cost means unknown value"`: second product with `costPriceBase` 50, `costPriceUsd` null → its `valueUsd` null, totals `valueUsd` null, `valueBase` known.
  - `"summarize uses dollar values"`: `summarizeInventory` over rows "100"/"20.5" → `valueUsd "120.5"`; with one null → null.
  - `"warehouse value is in dollars"`: `getWarehouseFigures([id])` for the first product → value `"100"`, `uncosted 0`; with the second product → `uncosted 1`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** per the files above; sort by `valueUsd` with nulls last as today.
- [ ] **Step 4: Run** `pnpm vitest run tests/reports tests/warehouses` → PASS.
- [ ] **Step 5: Commit** `feat(stock): stock value measured in dollars`.

### Task 5: Before/after page

**Files:**
- Create: `modules/reports/before-after.ts`, `app/(app)/reports/before-after/page.tsx`, `app/(print)/reports/before-after/print/page.tsx`, `components/reports/before-after-view.tsx` (shared by page and print)
- Modify: `app/(app)/reports/page.tsx` (a link card, shown with `reports:sales`), dictionaries
- Test: `tests/reports/before-after.test.ts` (new)

**Interfaces:**
- Consumes: `runSalesMargin` (Task 1, `by=month`, direction sale), `runExpenseSummary` (Task 3), `runInventory` (Task 4), `rateOn("USD", now)` from `lib/fx.ts` for today's cash rate.
- Produces: `getBeforeAfter(period: ResolvedPeriod, now?: Date): Promise<BeforeAfter>` where
  ```ts
  type Side = { revenue: string; margin: string | null; marginPct: string | null };
  type BeforeAfter = {
    months: { month: string; lyd: Side; usd: Side }[];
    total: { lyd: Side; usd: Side };
    expenses: { lyd: string; usd: string; marginLessLyd: string | null; marginLessUsd: string | null } | null; // null without expenses:manage
    stock: { lyd: string | null; usd: string | null; usdInLydToday: string | null; cashRateToday: string | null } | null; // null without stock:read
    unmeasured: { documents: number; expenses: number };
    uncosted: { lyd: number; usd: number };
  };
  ```

- [ ] **Step 1: Write the failing tests:**
  - `"puts the old and new figures side by side"`: the Task 1 first-test invoice in one month → that month `lyd.revenue "1000"`, `usd.revenue "100"`, `lyd.margin "400"`, `usd.margin "40"`; `total` equals it.
  - `"comes from the same runs as the reports"`: for a seeded period, `total.usd.revenue` equals `runSalesMargin` totals `revenueUsd` and `total.lyd.revenue` equals `revenueBase`.
  - `"stock today in both measures"`: Task 4's first product, today's cash rate 7.2 → `stock { lyd: "700", usd: "100", usdInLydToday: "720", cashRateToday: "7.2" }`.
  - `"sections follow permissions"`: as a user without `expenses:manage` → `expenses === null`.
  - `"needs reports:sales"`: without it → rejects with `ForbiddenError`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `getBeforeAfter` by calling the runners; build `ReportParams` the way `sales-pulse.ts` `windowParams` does (reuse it if exported, else export it). The page: `guardPage("reports:sales")`, a period picker using the reports' presets (default last 12 months), and `<BeforeAfterView>`: a short fixed explanation, the monthly table (Month · Sales LYD · Sales USD · Margin LYD · Margin % · Margin USD · Margin %), the totals row, the expenses block, the stock block, and the unmeasured/uncosted notes. Print route renders the same view on the document sheet with a print button link from the page. Explanation copy, en: "Before: profit was counted in dinars, with stock costed in the dinars it was bought with. After: everything is counted in dollars at the cash rate of the day it happened, so a falling dinar no longer looks like profit." ar: "قبل: كان الربح يُحسب بالدينار، وتكلفة البضاعة بالدينار الذي اشتُريت به. بعد: كل شيء يُحسب بالدولار بسعر الكاش في يومه، فلم يعد هبوط الدينار يظهر كأنه ربح." Hub card title en "Dollar switch: before and after", ar "التحول إلى الدولار: قبل وبعد".
- [ ] **Step 4: Run** the file, then `pnpm test`, `pnpm tsc --noEmit`, `pnpm build` → all clean.
- [ ] **Step 5: Commit** `feat(reports): before/after page for the switch to dollars`.

### Task 6: Docs and release notes

**Files:**
- Modify: `docs/how-it-works/money.md` (Known gaps 1 and 2 closed; a "Reports in dollars" section: what switched, what stays per currency, unmeasured documents, the bank rate difference card; remove "Nothing on screen reads these figures yet"), `docs/runbook.md` §3.1 (1d needs no migration or backfill; after the rehearsal restore, open `/reports/before-after` on staging and print it for the client before go-live), `docs/gaps.md` (anything parked during the build), `docs/superpowers/handoff-2026-11-28-books.md` (1c merged into `master` locally on 2026-12-01 with the rate-tie test fix `2d6df8b`; the expense payment rate column was already done in 1a; 1d status)

- [ ] **Step 1:** Write the doc changes above, in the same plain style as the existing chapters.
- [ ] **Step 2:** Run `graphify update .` if `graphify-out/` exists.
- [ ] **Step 3: Commit** `docs: reports in dollars, before/after release step`.

At the end: a whole-branch review, its fixes, full suite green. Then stop; merging and deploying are the user's call.

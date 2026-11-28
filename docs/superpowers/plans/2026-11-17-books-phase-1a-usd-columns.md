# Books Phase 1a: USD measurement columns — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every money row that freezes a `*Base` (LYD) value also freezes its USD value and the USD rate it used, for new rows from deploy and for all history through a gated backfill. Nothing the business sees changes.

**Architecture:** One rule, applied at every write and replayed by the backfill: `usd = round(base ÷ usdRate, 2)`, where `usdRate` is the row's own `exchangeRate` when the row is in USD and otherwise the table USD rate at the row's moment. The pure rule lives in `lib/measure.ts` (importable from scripts); `lib/fx.ts` adds the DB lookup. Two new reconciliation checks prove every row obeys the rule, and the backfill runs those checks inside its own transaction and rolls back unless they pass.

**Tech Stack:** Next.js 16, Prisma 7 (`@prisma/adapter-pg`, client at `lib/generated/prisma`), PostgreSQL 17 in production, Vitest integration tests against `makhzan_test` (serial), tsx for CLI scripts.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md` (Phase 1, and "Release safety").

## Phase 1 is four plans

Phase 1 ships too much for one plan and mixes invisible and visible changes. It is split so each plan ends in a deployable, checkable state:

| Plan | Ships | Visible? |
|---|---|---|
| **1a (this plan)** | `usdRate` + `*Usd` siblings on every non-cost `*Base` column, forward writes, backfill, expense payment rate columns, USD checks | No |
| 1b | Product cost replay: `costPriceUsd`, `unitCostUsd` on delivery/receipt lines and stock movements, `expectedUnitCostUsd`, receiving keeps both averages, the 10% review list | No |
| 1c | USD list prices and Products › Pricing suggestion; named-customer sales in USD; counter at USD price × charged rate; sale-rate buffer | Yes |
| 1d | Reports in USD, before/after report, `money.md` rewritten | Yes |

## Decisions this plan makes

Each is a ruling against the spec's text; the cost if wrong is stated.

1. **No `AppSettings.measureCurrency` column.** The existing constant `MEASURE_CURRENCY = "USD"` (`lib/fx.ts:74`) is the setting. Changing it would invalidate every stored `*Usd` value exactly as changing `baseCurrency` would, and a settings row invites someone to try. Cost if wrong: one column and a read later.
2. **Cost columns move to 1b.** The spec says product cost is replayed, not converted, so `costPriceUsd`, `expectedUnitCostUsd`, `DeliveryLine/ReceiptLine/StockMovement.unitCostUsd` are not touched here.
3. **One formula everywhere: `round(base ÷ usdRate, 2)`.** A USD row stores its own `exchangeRate` as `usdRate`, so its base was `round(amount × rate, 2)` and dividing back lands on `amount` exactly for any rate above 1 (error ≤ 0.005 ÷ rate < 0.005). USD↔LYD rates are always above 1. Task 1 pins this with a property test.
4. **Reversals are measured at their own moment**, the way their base value already is (manual and transfer reversals read the day's rate). No special case.
5. **Expense payments get `AccountTransaction.settledAmount` and `settledRate`.** The spec asks for the rate in a column; the settled amount (in the expense's currency) goes with it because Phase 2 needs it and `cash ÷ rate` loses cents. Set on every `payExpense` row, rate 1 when the currencies match.
6. **`updateExpense` re-freezes its rate and base.** Today it changes amount, currency and date and leaves `exchangeRate`/`amountBase` stale, which the new check would flag. Production has 0 expenses, so no stored value changes.
7. **Backfill moment = `rateMoment(recordDate, createdAt)`.** That is the exact moment the write-time lookup used (`rateMoment(date, now)` with `now` = when it was written), so history gets the rate it would have got had the column existed.
8. **Invoice `paidAmountUsd`, `refundedAmountUsd`, `lateDiscountUsd` default 0** like their base twins; `subtotalUsd`, `taxTotalUsd`, `totalUsd` are nullable with no default. A null `totalUsd` is how the backfill (and the check) recognise an invoice written before deploy.
9. **The dry run is a full run in a rolled-back transaction**, checks included, so the report you read before `--apply` is the result `--apply` will commit.

## Global Constraints

- Add, never overwrite: no existing column or value is rewritten; every new column is nullable or defaulted (spec, Release safety 1).
- Every backfill runs first on a staging restore of production, and its check report must pass before it runs on the real server (Release safety 2).
- Fresh backup immediately before the release, with a written rollback step (Release safety 3).
- No visible number changes in this plan (Release safety 4: visible changes are Phase 1 and 4, and here they are deferred to 1c/1d).
- Money is `Prisma.Decimal` end to end; no `Number` arithmetic on amounts or rates. Amounts are `Decimal(16, 2)`, rates `Decimal(18, 6)`.
- `NO_RATE` stays a refusal for base values; a missing USD rate leaves USD columns null and never blocks a write (same contract as `documentRates`, `modules/invoices/service/shared.ts:136-142`).
- `tsc` and the whole suite (`pnpm test`) stay green at the end of every task.
- Scripts never import `lib/fx.ts` (it imports `server-only`); pure code they need lives in `lib/measure.ts`.

## Review Focus

1. **A `*Base` write the plan does not name.** Expected: every write of a `*Base` column also writes its `*Usd` sibling. Task 7 Step 6 greps the tree for every `*Base:` write and checks each against the list.
2. **A rate entered later with an earlier `effectiveFrom` (backdated).** Expected: the backfill uses the rate in force at the record's moment as the table stands today; forward rows keep what they froze. Pinned by `backfill uses a rate backdated before the record` (Task 8).
3. **Corrected rate rows.** Expected: lookups skip a corrected row, in both the DB lookup and the backfill's in-memory one. Pinned by `usdRateAt skips corrected rows and matches rateRowOn` (Task 1).
4. **Rates near 1 and very large amounts.** Expected: a USD row measures to its own amount exactly; `16,2` base ÷ rate fits `16,2`. Pinned by `USD rows round-trip exactly for rates from 1.000001 to 1000` (Task 1).
5. **Users writing while the backfill runs.** Expected: the backfill touches only rows whose USD columns are still unset, so a concurrent forward write is never overwritten; run it in a quiet hour anyway (Task 9 runbook step). Not unit-tested.

---

## Column map

Every task below works from this table. "Currency" is what decides whether the row is a USD row; "moment" is the date its base rate was read at, and is what the backfill replays.

| Table | New columns | Currency of the row | Moment / rate source |
|---|---|---|---|
| `AccountTransaction` | `usdRate`, `amountDeltaUsd`, `settledAmount`, `settledRate` | its account's | `valueDate` |
| `CreditEntry` | `usdRate`, `amountDeltaUsd` | `currency` | `valueDate` |
| `PaymentAllocation` | `usdRate`, `amountUsd`, `fxGainLossUsd` | — | `usdRate` = its cash transaction's `usdRate` |
| `Invoice` | `subtotalUsd`, `taxTotalUsd`, `totalUsd` (nullable); `paidAmountUsd`, `refundedAmountUsd`, `lateDiscountUsd` (nullable, default 0) | — | existing `usdRate` |
| `InvoiceDiscount` | `usdRate`, `amountUsd` | — | `usdRate` = its invoice's |
| `LandedCostLine` | `usdRate`, `amountUsd` | `currency` | its landed cost's `date` |
| `LandedCostPayment` | `usdRate`, `amountUsd` | `lineCurrency` (null = base) | USD line: line's `exchangeRate`; else its cash transaction's (or credit entry's) `usdRate` |
| `PartySettlement` | `usdRate`, `fxDifferenceUsd` | — | `valueDate`; `fxDifferenceUsd` = Σ `positionEffect(direction, amountDeltaUsd)` of its `SETTLEMENT` credit entries |
| `Expense` | `usdRate`, `amountUsd` | `currency` | `date` |
| `SalaryAdvance`, `AdvanceRepayment`, `SalaryPayment` | `usdRate`, `amountUsd` | `currency` | `date` |
| `Payslip` | `usdRate`, `grossSalaryUsd` | `currency` | `createdAt` |
| `Loan` | `usdRate`, `principalUsd` | `currency` | `date` |

Invoice USD fields other than `paidAmountUsd` are each `toUsd(ownBase, invoice.usdRate)`, recomputed whenever their base changes, with `totalUsd = subtotalUsd + taxTotalUsd` (the same sum rule `baseTotals` uses). `paidAmountUsd` is the sum of its allocations' `amountUsd`, mirroring `paidAmountBase`, which equals the sum of `amountBase` on every production invoice today.

---

### Task 1: The measurement rule

**Files:**
- Create: `lib/measure.ts`
- Modify: `lib/fx.ts` (move `rateMoment` and `MEASURE_CURRENCY` out, re-export them; add `usdRateFor`)
- Test: `tests/money/measure.test.ts` (pure), `tests/money/usd-rate-for.test.ts` (DB)

**Interfaces:**
- Produces, in `lib/measure.ts` (no `server-only`, no `react`, no `@/lib/prisma`):
  - `MEASURE_CURRENCY: Currency` (= `"USD"`), `rateMoment(date: Date, now?: Date): Date` (moved verbatim)
  - `toUsd(amountBase: Prisma.Decimal, usdRate: Prisma.Decimal | null): Prisma.Decimal | null` — `null` when `usdRate` is null, else `round(base ÷ usdRate, 2)`
  - `plusUsd(a: Prisma.Decimal | null, b: Prisma.Decimal | null): Prisma.Decimal | null` — null if either is null
  - `measureRate(currency: Currency, exchangeRate: Prisma.Decimal, tableUsdRate: Prisma.Decimal | null): Prisma.Decimal | null` — `exchangeRate` for a USD row, else `tableUsdRate`
  - `type UsdRateRow = { effectiveFrom: Date; createdAt: Date; rateToBase: Prisma.Decimal }`
  - `usdRateAt(rows: UsdRateRow[], moment: Date): Prisma.Decimal | null` — latest `effectiveFrom ≤ moment`, ties broken by latest `createdAt`; callers pass rows with corrected ones already removed
- Produces, in `lib/fx.ts`: `usdRateFor(currency: Currency, exchangeRate: Prisma.Decimal, date: Date, db?: Db): Promise<Prisma.Decimal | null>` — `measureRate(currency, exchangeRate, (await rateRowOn(MEASURE_CURRENCY, date, db))?.rate ?? null)`, skipping the lookup for a USD row.

- [ ] **Step 1: Write the failing pure tests** in `tests/money/measure.test.ts`:
  - `toUsd divides base by the rate and rounds to cents`: `toUsd(1000, 12) = 83.33`; `toUsd(1000, 11) = 90.91`; `toUsd(-1000, 8) = -125.00`; `toUsd(1000, null) = null`.
  - `plusUsd propagates null`: `plusUsd(1, 2) = 3`; `plusUsd(null, 2) = null`; `plusUsd(1, null) = null`.
  - `measureRate uses the row's own rate for USD`: `measureRate("USD", 11.5, 10) = 11.5`; `measureRate("LYD", 1, 10) = 10`; `measureRate("AED", 3.2, null) = null`.
  - `USD rows round-trip exactly for rates from 1.000001 to 1000`: for amounts `[0.01, 0.05, 1, 99.99, 1234.56, 99999999999999.99]` and rates `[1.000001, 1.36, 4.999999, 5, 11.123457, 15, 999.999999, 1000]`, `toUsd(toBase(a, r), r)` equals `a` (import `toBase` logic as `a.mul(r).toDecimalPlaces(2)` locally; do not import `lib/fx.ts`).
  - `usdRateAt picks the latest rate at or before the moment`: rows at 2026-08-20T00:00Z (9.5), 2026-10-28T07:58Z (12), 2026-10-28T08:00Z (8); moment 2026-10-28T07:59Z → 12; moment 2026-10-28T08:00Z → 8; moment 2026-08-19T23:59Z → null.
  - `usdRateAt breaks a tie on effectiveFrom by the later createdAt`: two rows at the same `effectiveFrom`, created 1s apart, rates 10 and 11 → 11.
  - `rateMoment is unchanged`: copy the existing `rateMoment` cases from `tests/money/fx.test.ts` against the import from `@/lib/measure`.

- [ ] **Step 2: Run** `pnpm test tests/money/measure.test.ts` — Expected: FAIL, cannot resolve `@/lib/measure`.

- [ ] **Step 3: Implement `lib/measure.ts`**, then in `lib/fx.ts` delete the moved definitions and `export { MEASURE_CURRENCY, rateMoment } from "@/lib/measure"` so every existing import keeps working.

- [ ] **Step 4: Run** `pnpm test tests/money/measure.test.ts tests/money/fx.test.ts` — Expected: PASS.

- [ ] **Step 5: Write the failing DB test** `tests/money/usd-rate-for.test.ts` (`resetDb` seeds USD 5 at the epoch):
  - `usdRateFor returns the row's own rate for USD and the table rate otherwise`: add USD 10 effective one hour ago; `usdRateFor("USD", 11.5, now) = 11.5`; `usdRateFor("LYD", 1, now) = 10`; `usdRateFor("AED", 3, now) = 10`.
  - `usdRateFor is null with no USD rate on file`: delete all `ExchangeRate` rows; `usdRateFor("LYD", 1, now) = null`.
  - `usdRateAt skips corrected rows and matches rateRowOn`: rows USD 9.5 (2026-08-20), 12 (2026-10-28T07:58Z) corrected by 12.5 (same moment), 8 (2026-10-28T08:00Z). Load uncorrected USD rows the way the backfill will (`where: { currency: "USD", correctedBy: { is: null } }`), and for moments `[2026-08-21, 2026-10-28T07:59Z, 2026-10-28T08:00Z, 2026-11-01]` assert `usdRateAt(rows, rateMoment(m, m))` equals `(await rateRowOn("USD", m))?.rate`.

- [ ] **Step 6: Run** it — Expected: FAIL, `usdRateFor` is not exported. **Implement** `usdRateFor`; run again — Expected: PASS.

- [ ] **Step 7: Run** `pnpm exec tsc --noEmit` and `pnpm test` — Expected: clean, all pass. **Commit:** `feat(money): the USD measurement rule (toUsd, measureRate, usdRateAt)`.

---

### Task 2: Schema

**Files:**
- Modify: `prisma/schema/banking.prisma`, `prisma/schema/invoices.prisma`
- Create: `prisma/migrations/<timestamp>_usd_measure/migration.sql` (generated)

**Interfaces:**
- Produces: the columns in the Column map. Every `usdRate` is `Decimal? @db.Decimal(18, 6)`; every `*Usd` is `Decimal? @db.Decimal(16, 2)`, except Invoice `paidAmountUsd`, `refundedAmountUsd`, `lateDiscountUsd`: `Decimal? @default(0) @db.Decimal(16, 2)`. `settledAmount Decimal? @db.Decimal(16, 2)`, `settledRate Decimal? @db.Decimal(18, 6)`.

- [ ] **Step 1: Add the fields.** Put each beside the `*Base` it measures, with one comment per model in the file's existing style that says: the USD value of the row's base figure at `usdRate`, the row's own rate when it is in USD (`lib/measure.ts`). On `AccountTransaction.settledAmount/settledRate`: the amount in the settled document's currency and the rate from it into the account's, written by `payExpense`.

- [ ] **Step 2: Generate** `pnpm exec prisma migrate dev --name usd_measure --create-only`, read the SQL — Expected: only `ALTER TABLE … ADD COLUMN` statements, no `DROP`, no `ALTER COLUMN`, no `UPDATE`. Apply it: `pnpm exec prisma migrate dev`.

- [ ] **Step 3: Run** `pnpm exec tsc --noEmit` and `pnpm test` — Expected: clean, all pass (nothing reads or writes the columns yet).

- [ ] **Step 4: Commit:** `feat(schema): USD measurement columns beside every non-cost base column`.

---

### Task 3: The two ledger chokepoints and settlements

**Files:**
- Modify: `modules/banking/service.ts` (`postTransaction` ~L153, `postCreditEntry` ~L355, `writeCreditRow` ~L285), `modules/banking/settlements.ts` (`createPartySettlement` ~L180)
- Test: `tests/banking/usd-ledgers.test.ts`

**Interfaces:**
- Consumes: `usdRateFor`, `toUsd`, `MEASURE_CURRENCY` (Task 1).
- Produces: `PostTxnArgs` gains `settledAmount?: Prisma.Decimal | null; settledRate?: Prisma.Decimal | null` (written as given, null by default). Every `AccountTransaction` and `CreditEntry` row carries `usdRate` and `amountDeltaUsd`. `PartySettlement` carries `usdRate` and `fxDifferenceUsd`.

- [ ] **Step 1: Write the failing tests** in `tests/banking/usd-ledgers.test.ts` (add a USD rate of 10 effective one hour ago in `beforeEach`, after `resetDb`):
  - `an LYD cash movement measures at the table USD rate`: LYD account with opening balance 1000 → the OPENING row has `usdRate = 10`, `amountDeltaUsd = 100.00`.
  - `a USD cash movement measures to its own amount even at a negotiated rate`: `createTransfer` 1,150 LYD → 100 USD at a manual rate; the USD-side row has `usdRate` equal to its own `exchangeRate` and `amountDeltaUsd = 100.00` exactly.
  - `a credit entry measures like a cash movement`: `postPartyOpeningBalance` of 1000 LYD receivable → entry `usdRate = 10`, `amountDeltaUsd = 100.00`; a 100 USD one → `amountDeltaUsd = 100.00`, `usdRate = 10`.
  - `a crossing credit movement measures both rows`: receivable 300 LYD, a CROSS settlement of −800 LYD → both rows carry `usdRate = 10`; their `amountDeltaUsd` are `-30.00` and `50.00`.
  - `a reversal is measured at its own moment`: post a manual LYD receipt of 1200, add USD 12 effective now, reverse it → original `amountDeltaUsd = 120.00`, reversal `amountDeltaUsd = -100.00`.
  - `with no USD rate on file, LYD money still moves and USD stays empty`: delete all rates, opening balance 500 LYD → row exists, `usdRate` and `amountDeltaUsd` null.
  - `a cross-currency settlement records its USD difference`: follow the shape of the cross-currency case in `tests/banking/settlements.test.ts`; assert `fxDifferenceUsd` equals the sum of `positionEffect(direction, amountDeltaUsd)` over the settlement's two `SETTLEMENT` credit entries, and `usdRate = 10`.

- [ ] **Step 2: Run** `pnpm test tests/banking/usd-ledgers.test.ts` — Expected: FAIL, columns are null.

- [ ] **Step 3: Implement.** `postTransaction`: after `exchangeRate` is known, `usdRate = await usdRateFor(account.currency, exchangeRate, valueDate, tx)`; write `usdRate`, `amountDeltaUsd: toUsd(toBase(amountDelta, exchangeRate), usdRate)`, `settledAmount`, `settledRate`. `postCreditEntry`: compute `usdRate` once beside `exchangeRate` and pass it to `writeCreditRow` as a new parameter after `exchangeRate`. `createPartySettlement`: compute `fromUsdRate = usdRateFor(fromCurrency, fromRate, valueDate, tx)` and `toUsdRate` likewise; `fxDifferenceUsd = plusUsd(positionEffect(fromDirection, toUsd(toBase(fromDelta, fromRate), fromUsdRate)), positionEffect(toDirection, toUsd(toBase(toDelta, toRate), toUsdRate)))` (a null side makes it null, so guard `positionEffect` against null); store the table USD rate at `valueDate` as the settlement's `usdRate`. The legs' credit entries compute the same values through `postCreditEntry`, which is what the Task 7 check compares.

- [ ] **Step 4: Run** the file — Expected: PASS. Run `pnpm test tests/banking` — Expected: PASS.

- [ ] **Step 5: Commit:** `feat(banking): cash and credit ledgers freeze their USD value`.

---

### Task 4: Banking documents

**Files:**
- Modify: `modules/banking/service.ts` (`createExpense` ~L1153, `updateExpense` ~L1197, `payExpense` ~L1233, `createAdvance` ~L1499, `createAdvanceRepayment` ~L1552, `createPayslip` ~L1673, `paySalary` ~L1709, `createLoan` ~L1850)
- Test: `tests/banking/usd-documents.test.ts`

**Interfaces:**
- Consumes: `usdRateFor`, `toUsd` (Task 1); `PostTxnArgs.settledAmount/settledRate` (Task 3).

- [ ] **Step 1: Write the failing tests** (USD 10 effective one hour ago):
  - `an expense freezes its USD value`: 500 LYD expense → `usdRate = 10`, `amountUsd = 50.00`.
  - `editing an expense re-freezes its rate, base and USD value`: create 500 LYD from an LYD account; add USD 12.5 effective now; `updateExpense` to 1000 from a USD account dated today → `currency = USD`, `exchangeRate = 12.5`, `amountBase = 12500.00`, `usdRate = 12.5`, `amountUsd = 1000.00`.
  - `paying an expense in its own currency records the settled amount at rate 1`: pay 200 of a 500 LYD expense from LYD → cash row `settledAmount = 200`, `settledRate = 1`.
  - `paying an expense across currencies records the settled amount and rate`: 100 USD expense paid from an LYD account at rate 11 → cash row `amountDelta = -1100`, `settledAmount = 100`, `settledRate = 11`, `description = "100 USD @ 11"` (unchanged behaviour).
  - `payroll and loans freeze their USD value`: for an LYD employee, `createAdvance` 300, `createAdvanceRepayment` 100, `createPayslip` gross 2000, `paySalary` 1500, and `createLoan` 1000 LYD → `amountUsd` 30.00 / 10.00, `grossSalaryUsd` 200.00, `amountUsd` 150.00, `principalUsd` 100.00, each with `usdRate = 10`.

- [ ] **Step 2: Run** `pnpm test tests/banking/usd-documents.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement.** At each site, beside the existing `rateOn` call, `usdRate = await usdRateFor(currency, rate, sameDate, tx)` and write `usdRate` plus the `*Usd` of the `*Base` it writes. `updateExpense` reads `date` with its row and re-freezes `exchangeRate`, `amountBase`, `usdRate`, `amountUsd` on `input.date ?? existing.date`. `payExpense` passes `settledAmount: amount, settledRate: rate` to `postTransaction`.

- [ ] **Step 4: Run** the file, then `pnpm test tests/banking` — Expected: PASS.

- [ ] **Step 5: Commit:** `feat(banking): expenses, payroll and loans freeze USD; expense payments keep their rate`.

---

### Task 5: Invoices, payments, discounts and refunds

**Files:**
- Modify: `modules/invoices/service/shared.ts` (`baseTotals` ~L218, `paymentRates` ~L153, `paymentFx` ~L193), `modules/invoices/service/sales.ts` (every `baseTotals` call; `registerPayment` allocation ~L784 and `paidAmountBase` ~L812; `giveDiscountTx` ~L928–947; `undoDiscount` ~L1021), `modules/invoices/service/purchases.ts` (every `baseTotals` call; `payVendor` ~L688–714), `modules/invoices/service/returns.ts` (`baseTotals` calls ~L381, ~L624; `lateDiscountBase` ~L626; `refundedAmountBase` ~L1042)
- Test: `tests/invoices/usd-measure.test.ts`

**Interfaces:**
- Consumes: `toUsd`, `plusUsd`, `usdRateFor` (Task 1); cash rows carry `usdRate` (Task 3).
- Produces:
  - `baseTotals(subtotal, taxTotal, rate, usdRate: Prisma.Decimal | null)` also returns `subtotalUsd`, `taxTotalUsd`, `totalUsd` (`totalUsd = plusUsd(subtotalUsd, taxTotalUsd)`).
  - `paymentRates(...)` also returns `usdRate: Prisma.Decimal | null` = `usdRateFor(accountCurrency, accountToBase, on, tx)`.
  - `paymentFx` takes `usdRate: Prisma.Decimal | null` and `invoiceUsdRate: Prisma.Decimal | null` and also returns `amountUsd = toUsd(amountBase, usdRate)` and `fxGainLossUsd = ± (amountUsd − toUsd(bookedBase, invoiceUsdRate))` (same sign rule as `fxGainLossBase`; null when either side is null).

- [ ] **Step 1: Write the failing tests** (USD 10 effective one hour ago unless the test says otherwise):
  - `an LYD invoice measures its totals`: validated sale 1000 LYD with 10% tax on one line → `subtotalUsd = 100.00`, `taxTotalUsd = 10.00`, `totalUsd = 110.00`, `paidAmountUsd = 0`.
  - `a USD invoice measures to its own totals`: 100 USD invoice → `totalUsd = 100.00`.
  - `an LYD credit sale paid after the dinar fell shows the USD loss`: 1000 LYD invoice at 10 (`totalUsd = 100.00`); add USD 12.5 effective now; `registerPayment` 1000 LYD → allocation `usdRate = 12.5`, `amountUsd = 80.00`, `fxGainLossUsd = -20.00`, `fxGainLossBase = 0`; invoice `paidAmountUsd = 80.00`.
  - `a USD invoice paid in dinars above market shows the USD gain`: 100 USD invoice; pay from an LYD account with `rate: "12"` while the table says 10 → allocation `amountBase = 1200.00`, `usdRate = 10`, `amountUsd = 120.00`, `fxGainLossUsd = 20.00`, `fxGainLossBase = 200.00`; allocation `usdRate` equals its cash transaction's `usdRate`.
  - `a vendor payment signs the USD difference like the base one`: 100 USD vendor bill at 10, paid from LYD at 12 → `fxGainLossUsd = -20.00`.
  - `a late discount and its undo move lateDiscountUsd`: 1000 LYD invoice, `giveDiscount` 50 → discount row `usdRate = 10`, `amountUsd = 5.00`, invoice `lateDiscountUsd = 5.00`; `undoDiscount` → `lateDiscountUsd = 0.00`.
  - `a credit note and its refund measure at the note's rate`: return the whole 1000 LYD invoice (`createReturn`), then `refundCreditNote` 400 LYD after USD moves to 12.5 → note `totalUsd = 100.00`, `refundedAmountUsd = 40.00` (the note's rate, not the day's).
  - `a counter sale measures everything it writes`: `sellAtCounter` 500 LYD → invoice `totalUsd = 50.00`, `paidAmountUsd = 50.00`, its allocation and cash row `amountUsd = 50.00`.

- [ ] **Step 2: Run** `pnpm test tests/invoices/usd-measure.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement.** Change the three `shared.ts` signatures; `tsc` then lists every caller. Callers that read the invoice or order row add `usdRate` to its `select`. Allocation creates write `usdRate`, `amountUsd`, `fxGainLossUsd`; the invoice update writes `paidAmountUsd: plusUsd(invoice.paidAmountUsd, settled.amountUsd)`. Discounts write `usdRate: invoice.usdRate`, `amountUsd: toUsd(amountBase, invoice.usdRate)`. Wherever `lateDiscountBase` or `refundedAmountBase` is written, write `lateDiscountUsd`/`refundedAmountUsd` as `toUsd(<the new base value>, invoice.usdRate)`.

- [ ] **Step 4: Run** the file, then `pnpm test tests/invoices tests/money` — Expected: PASS.

- [ ] **Step 5: Commit:** `feat(invoices): documents, payments, discounts and refunds freeze USD`.

---

### Task 6: Landed costs

**Files:**
- Modify: `modules/invoices/service/landed-costs.ts` (`convertLandedLines` ~L113, `createLandedCost` ~L127, `updateLandedCost` ~L161, `payLandedCost` ~L257)
- Test: `tests/invoices/usd-landed-costs.test.ts`

**Interfaces:**
- Consumes: `measureRate`, `toUsd`, `MEASURE_CURRENCY`, `rateRowOn` (Task 1, `lib/fx.ts`).
- Produces: `convertLandedLines(input, base, tableUsdRate: Prisma.Decimal | null)`; lines and payments carry `usdRate` and `amountUsd` per the Column map.

- [ ] **Step 1: Write the failing tests** (USD 10 effective one hour ago; a validated purchase invoice):
  - `landed cost lines measure at their own rate or the table's`: lines 1,500 LYD customs and 200 USD freight at rate 11 → customs `usdRate = 10`, `amountUsd = 150.00`; freight `usdRate = 11`, `amountUsd = 200.00`.
  - `editing a landed cost re-measures its lines`: `updateLandedCost` the customs to 3,000 → `amountUsd = 300.00`.
  - `paying a landed cost measures the payment`: pay the customs line 1,500 from an LYD account after USD moves to 12 → payment `usdRate` equals its cash transaction's `usdRate` (12), `amountUsd = 125.00`; pay the freight line from an LYD account → payment `usdRate = 11`, `amountUsd = 200.00`.

- [ ] **Step 2: Run** the file — Expected: FAIL.

- [ ] **Step 3: Implement.** `createLandedCost` / `updateLandedCost` read the table USD rate once at the document's date (`input.date`, else the existing `date` on update, else now) and pass it in. `payLandedCost` writes `usdRate: lineCurrency === MEASURE_CURRENCY ? line.exchangeRate : <its cash transaction's or credit entry's usdRate>` and `amountUsd: toUsd(amountBase, usdRate)`.

- [ ] **Step 4: Run** the file, then `pnpm test tests/invoices` — Expected: PASS.

- [ ] **Step 5: Commit:** `feat(invoices): landed cost lines and payments freeze USD`.

---

### Task 7: USD checks in the harness

**Files:**
- Modify: `lib/reconcile/types.ts`, `lib/reconcile/run.ts`, `lib/reconcile/checks.ts`, `tests/reconcile/checks.test.ts` (the key list in "empty database passes every check")
- Test: `tests/reconcile/usd-checks.test.ts`

**Interfaces:**
- Produces:
  - `type ReconcileDb = Pick<PrismaClient, "$queryRaw" | "$queryRawUnsafe">` in `types.ts`; `Check.run(db: ReconcileDb)` and `runChecks(db: ReconcileDb, checks?)`, so a transaction client can run them (Task 8).
  - `export const USD_CHECKS: Check[]` and `CHECKS = [bankBalance, creditBalance, stockLevel, ...USD_CHECKS]`.
  - Check `usd-measure`, title "USD values follow their base and rate". Failure row: `{ table, id, column, stored, expected }`, all text. Fails when, for any row in the Column map:
    - `usdRate` is not null and a `*Usd` column differs from `round(base / usdRate, 2)` (Invoice `totalUsd`: differs from `subtotalUsd + taxTotalUsd`; Invoice `paidAmountUsd`: differs from the sum of its allocations' `amountUsd`; `PartySettlement.fxDifferenceUsd`: differs from its legs' sum);
    - `usdRate` is null and a `*Usd` column is non-null and non-zero;
    - a row in USD has `usdRate` different from its own `exchangeRate` (tables with a currency and `exchangeRate`);
    - a `PaymentAllocation`'s or a non-USD `LandedCostPayment`'s `usdRate` differs from its cash transaction's (or credit entry's);
    - an `InvoiceDiscount`'s `usdRate` differs from its invoice's;
    - `PaymentAllocation.fxGainLossUsd` differs from `± (amountUsd − round(round(amount × invoice.exchangeRate, 2) / invoice.usdRate, 2))`, `+` for SALE and `−` for PURCHASE.
  - Check `usd-rate-missing`, title "USD rate recorded wherever one was in force". Failure row `{ table, id, createdAt }`: a row (or an Invoice whose `usdRate` is set) with `usdRate` null (Invoice: `totalUsd` null) while an uncorrected USD `ExchangeRate` with `effectiveFrom ≤ createdAt` exists.
  - The SQL is built from one constant list of table specs in `checks.ts`; identifiers come only from that list, never from input, which is what makes `$queryRawUnsafe` acceptable here — say so in a comment.

- [ ] **Step 1: Write the failing tests** in `tests/reconcile/usd-checks.test.ts`, reusing a flow that touches every table: the `fullFlow` from `tests/reconcile/checks.test.ts` (move it to `tests/helpers/reconcile-flow.ts` and import it in both files), plus a discount, a credit note refund, a landed cost and its payment, an expense paid across currencies, a payslip and payment, and a cross-currency party settlement.
  - `a flow touching every USD column passes both checks`.
  - `a one-cent drift fails usd-measure only`: after the flow, `UPDATE "AccountTransaction" SET "amountDeltaUsd" = "amountDeltaUsd" + 0.01` on one row → only `usd-measure` fails, with exactly that `{ table: "AccountTransaction", id, column: "amountDeltaUsd" }`.
  - One drift case each for: Invoice `totalUsd`, Invoice `paidAmountUsd`, `PaymentAllocation.fxGainLossUsd`, a USD row whose `usdRate` ≠ `exchangeRate`, an allocation whose `usdRate` ≠ its cash row's. Each expects only `usd-measure`, naming that table and column.
  - `a missing USD rate fails usd-rate-missing`: set one `CreditEntry`'s `usdRate` and `amountDeltaUsd` to null → only `usd-rate-missing` fails, naming it.
  - `rows written with no USD rate on file pass`: delete all rates, run a LYD sale and payment → both checks pass.

- [ ] **Step 2: Run** `pnpm test tests/reconcile` — Expected: the new file FAILS (unknown check keys); `checks.test.ts` fails on its key list.

- [ ] **Step 3: Implement** the type change, both checks and the key list (`["bank-balance", "credit-balance", "stock-level", "usd-measure", "usd-rate-missing"]`).

- [ ] **Step 4: Run** `pnpm test tests/reconcile` — Expected: PASS.

- [ ] **Step 5: Run the full suite** `pnpm test` and `pnpm exec tsc --noEmit` — Expected: green.

- [ ] **Step 6: Coverage of write sites.** Run
  `git grep -nE "\b(amountDeltaBase|amountBase|subtotalBase|taxTotalBase|totalBase|paidAmountBase|refundedAmountBase|lateDiscountBase|fxGainLossBase|fxDifferenceBase|grossSalaryBase|principalBase)\b\s*:" -- modules lib ':!lib/generated'`
  and, for each hit that is a write (in a `data:` object or a value object fed to one), confirm its `*Usd` sibling is written in the same object. Expected: none missing. Hits that are `select` keys, serializers or reads are not writes. List any write found missing as a defect and fix it in this task with a test in the owning task's file.

- [ ] **Step 7: Commit:** `feat(reconcile): USD measurement checks`.

---

### Task 8: The backfill

**Files:**
- Create: `lib/backfill/usd.ts`, `prisma/backfill-usd.ts`
- Modify: `package.json` (`"db:backfill:usd": "tsx prisma/backfill-usd.ts"`)
- Test: `tests/backfill/usd.test.ts`

**Interfaces:**
- Consumes: `toUsd`, `plusUsd`, `measureRate`, `usdRateAt`, `rateMoment`, `MEASURE_CURRENCY` (Task 1, from `lib/measure.ts` only); `USD_CHECKS`, `runChecks`, `ReconcileDb` (Task 7).
- Produces:
  ```ts
  export type TableReport = { table: string; candidates: number; filled: number; noRate: number };
  export type UsdBackfillReport = {
    applied: boolean;
    tables: TableReport[];
    expenseRatesUnparsed: { id: string; description: string | null }[];
    checks: CheckResult[];
  };
  export async function backfillUsd(db: PrismaClient, opts: { apply: boolean }): Promise<UsdBackfillReport>;
  ```
- Behaviour:
  - One `db.$transaction(…, { timeout: 600_000 })`. Inside it: fill, then `runChecks(tx, USD_CHECKS)`. If `!opts.apply` or any check fails, throw an internal rollback sentinel, catch it outside, and return the report with `applied: false`. Otherwise commit and return `applied: true`.
  - Loads uncorrected USD rates once (`currency: "USD", correctedBy: { is: null }`).
  - Touches only rows whose USD columns are unset: `usdRate IS NULL` on tables that have it; `totalUsd IS NULL` on Invoice; `sourceType = 'EXPENSE' AND settledRate IS NULL` for the settled columns. `candidates` counts those, `filled` counts the ones given a value, and `noRate` counts the ones left null because no USD rate was in force.
  - Order: AccountTransaction → CreditEntry → PaymentAllocation → Invoice → InvoiceDiscount → LandedCostLine → LandedCostPayment → PartySettlement → Expense → SalaryAdvance → AdvanceRepayment → Payslip → SalaryPayment → Loan → expense settled columns.
  - Each row's rate: `measureRate(currency, exchangeRate, usdRateAt(rates, rateMoment(<moment from the Column map>, createdAt)))`, or the inherited rate the Column map names. Invoice: the six USD fields per the Column map, with `paidAmountUsd` the `plusUsd` fold of its allocations' `amountUsd` (0 when none).
  - Expense settled columns: if the account's currency equals the expense's, `settledAmount = -amountDelta` and `settledRate = 1`. Otherwise parse `description` with `/^(\d+(?:\.\d+)?) (LYD|USD|AED) @ (\d+(?:\.\d+)?)$/`. Accept only when the currency equals the expense's and `round(amount × rate, 2) = -amountDelta`. Anything else goes to `expenseRatesUnparsed` and stays null.
- `prisma/backfill-usd.ts`: builds its own client from `DATABASE_URL` like `prisma/reconcile.ts`, runs with `apply` only when `--apply` is passed, prints the target database name, a table of `tables`, the unparsed list, and `PASS`/`FAIL` per check (failing rows via `console.table`, up to 20), then `applied` or `ROLLED BACK (dry run)` / `ROLLED BACK (checks failed)`. Exit code 0 when the checks pass, 1 when they fail, 2 on error.

- [ ] **Step 1: Write the failing tests.** Helper `wipeUsd()`: raw SQL that sets every new column back to null (the three defaulted Invoice columns to 0, and Invoice totals to null), which is what production looks like just after the migration.
  - `the backfill reproduces what the forward writes froze`: run the every-table flow from `tests/helpers/reconcile-flow.ts`, snapshot every new column, `wipeUsd()`, `backfillUsd(prisma, { apply: true })` → `applied = true`, the snapshot matches exactly, and both USD checks pass.
  - `a dry run changes nothing and reports what apply would do`: flow, `wipeUsd()`, `backfillUsd(prisma, { apply: false })` → `applied = false`, the columns are still null, `filled > 0` for AccountTransaction, and `checks` all ok.
  - `running it twice is the same as once`: apply twice; the second report has `candidates = 0` on every table except rows with `noRate`.
  - `it never overwrites a value already written`: flow, `wipeUsd()` on one AccountTransaction only, set another's `amountDeltaUsd` to a deliberately wrong value, apply → the wiped row is refilled. The deliberately wrong row is untouched, so `checks` fail and `applied = false`; the wiped row is null again after the rollback.
  - `backfill uses a rate backdated before the record`: an LYD opening balance written at USD 10. Then insert USD 12 with `effectiveFrom` one minute before the transaction's `createdAt` and a later `createdAt`; `wipeUsd()`, apply → the row's `usdRate = 12`, `amountDeltaUsd` = base ÷ 12.
  - `expense payment rates are read back from the description`: one cross-currency expense payment (`"100 USD @ 11"`) and one whose user note replaced the description; `wipeUsd()`, apply → the first gets `settledAmount = 100`, `settledRate = 11`; the second is listed in `expenseRatesUnparsed` and left null.
  - `rows from before any USD rate are counted, not guessed`: delete all rates, write an LYD opening balance, apply → AccountTransaction `noRate = 1`, the row stays null, and the checks pass.

- [ ] **Step 2: Run** `pnpm test tests/backfill/usd.test.ts` — Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `lib/backfill/usd.ts`, the CLI, and the package script.

- [ ] **Step 4: Run** the file, then `pnpm test` and `pnpm exec tsc --noEmit` — Expected: green.

- [ ] **Step 5: Commit:** `feat(backfill): USD measurement backfill, gated on its own checks`.

---

### Task 9: Staging rehearsal, runbook and docs

**Files:**
- Modify: `docs/runbook.md` (new §3.1), `docs/how-it-works/money.md` (one short section)

- [ ] **Step 1: Rehearse on staging.** `./deploy/staging-restore.sh --file "c:/Users/Moaz/Downloads/makhzan-20261117-020001.dump" --confirm` (applies this branch's migrations). Then with `DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging`:
  - `pnpm db:reconcile` — Expected: `bank-balance`, `credit-balance`, `stock-level` PASS; `usd-measure` and/or `usd-rate-missing` FAIL (history not yet filled). This proves the gate is shut.
  - `pnpm db:backfill:usd` — Expected: `ROLLED BACK (dry run)`, every check PASS. Candidates match the row counts recorded in Phase 0: 121 account transactions, 146 credit entries, 52 allocations, 69 invoices, 2 discounts, 18 landed cost lines, 18 landed cost payments. `noRate = 0` everywhere, because production has a USD rate from 1970.
  - `pnpm db:backfill:usd --apply` — Expected: `applied`.
  - `pnpm db:reconcile` — Expected: all five PASS.
  - Run the app on staging (runbook §2.3), make a counter sale and a credit payment, then `pnpm db:reconcile` again — Expected: all PASS.
  - Record the dry-run table, the final reconcile output, and a few sample rows (an LYD invoice, a USD invoice, one allocation) in the ledger.
- [ ] **Step 2: Runbook §3.1 "Releasing USD measurement (books Phase 1a)".** Write it in the file's style, in order:
  1. Rehearse on a staging restore of last night's dump (§2.3) and get a passing report.
  2. Take a backup by hand (§1.3).
  3. Deploy; the `migrate` service adds the columns.
  4. Check the scripts can run: `docker compose --env-file .env.production run --rm migrate pnpm exec tsx --version`.
  5. Dry run: `docker compose --env-file .env.production run --rm migrate pnpm db:backfill:usd`. Read the report.
  6. In a quiet hour, apply: `… pnpm db:backfill:usd --apply`.
  7. Confirm: `… pnpm db:reconcile`, all PASS.

  **Rollback:** nothing reads the new columns yet. Redeploying the previous revision is a complete rollback, and the columns can stay. A backfill that fails its checks has already rolled itself back.
- [ ] **Step 3: `money.md`.** Add a short section, "Also measured in dollars". Say that every money row now also records its USD value and the USD rate used. Say that USD rows measure to their own amount. Say that nothing on screen reads these yet; reports switch in Phase 1d. Point to `lib/measure.ts`.
- [ ] **Step 4: Run** `pnpm test` — Expected: green. **Commit:** `docs: release steps and money chapter for USD measurement`.

---

## Done when

- `pnpm test` and `pnpm exec tsc --noEmit` are green.
- The staging restore of the production dump shows the USD checks failing before the backfill and all five checks passing after it.
- After a counter sale and a credit payment on staging, `pnpm db:reconcile` still passes.
- No screen, report or print shows a different number than before. The only reads of the new columns are in tests, `lib/reconcile` and `lib/backfill`. To confirm, run `git grep -nE "Usd\b|usdRate" -- app components modules/*/columns.tsx` and compare it with the same grep on `master`: no new hits.

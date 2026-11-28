# Books Phase 1b: product cost in USD — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every product carries a USD moving-average cost (`costPriceUsd`) beside its LYD one. Every receipt, delivery, sale invoice line and stock movement freezes its USD unit cost. History is rebuilt by replaying the stock ledger, not by converting LYD costs. Nothing the business sees changes.

**Architecture:** A small set of pure rules in `lib/cost-usd.ts` defines the receipt's USD unit cost, the USD landed-cost rate and the next USD average. Receiving calls these rules live. A replay (`replayCostUsd`) runs the same rules over the whole history, product by product, in time order. The new `usd-cost` reconcile check runs the replay and compares it with what is stored, so live writes and history can't drift apart. The backfill fills empty columns from the replay inside one transaction and commits only if the checks pass, the same pattern as 1a.

**Tech Stack:** Next.js 16, Prisma 7 (client at `lib/generated/prisma`), PostgreSQL 17, Vitest against `makhzan_test` (serial), tsx scripts.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`, Phase 1, the "Product cost is replayed, not converted" bullet and the Checks bullet. Also read "Two rates": every USD figure here uses the **cash** rate.

**Depends on 1a being released.** The replay reads 1a's columns (`Invoice.usdRate`, `Invoice.subtotalUsd`, `LandedCostLine.amountUsd`). 1a is merged into `master` but not deployed.

## Decisions this plan makes

1. **USD costs are stored at 6 decimals** (`Decimal(18, 6)`) on every new cost column. A $0.30 part at 2 decimals loses too much once it's averaged. Prices are rounded to cents later, in 1c. Cost if wrong: a column type change.
2. **One formula for the receipt's USD unit cost:**
   `unitCostUsd = round6(netUnit × invoice.exchangeRate ÷ invoice.usdRate × landedRateUsd)`.
   - `netUnit` is the PO's net unit price in the invoice currency, from `receivableOf`.
   - For a USD invoice, `usdRate = exchangeRate` (1a decision 3), so the conversion factor is exactly 1.
   - `landedRateUsd = round6((invoice.subtotalUsd + Σ LandedCostLine.amountUsd) ÷ invoice.subtotalUsd)`: each landed-cost line at its own rate, as the spec says. It is 1 when there are no landed costs.
   - Any input that is null gives a null result: unknown, never zero.
3. **The USD average follows the LYD rule exactly:** if stock on hand is ≤ 0 or the old cost is unknown, take the receipt's cost; otherwise take the weighted average, rounded to 6 decimals. A receipt with an unknown unit cost makes the average unknown. Only receipts change the average.
4. **Costs typed in by hand become recorded events.** The product form, product edit and import can set `costPriceBase` directly, and nothing records when that happened, so the replay could never see it.
   - New append-only table `ProductCostChange`. Whenever a typed cost changes a product's `costPriceBase`, write a row: the cost, the cash rate now, `round6(cost ÷ rate)`, and the source. Then set `costPriceUsd` to that value.
   - The replay treats each row as an event that sets the average.
   - Typed costs from before this deploy are lost. A product whose replay ends with no cost but which has a `costPriceBase` gets one `BACKFILL` row, converted at the cash rate when the backfill runs.
   - Cost if wrong: one table, and a typed cost converted at today's rate rather than the rate on the day it was typed.
5. **Old delivery lines get a USD cost even when their `unitCostBase` is null.** That column was left empty on purpose because the information wasn't stored. The movement ledger is complete, though, so the USD replay is exact. The 1d reports will show USD margins on deliveries that have no LYD margin. Update the comment on `DeliveryLine.unitCostBase` to say so.
6. **Events, not ids, decide order.**
   - All of one document's movements for one product count as one event, grouped by `(sourceType, sourceId, productId)` and timed at the group's earliest `createdAt`.
   - Other event types: each `ProductCostChange` row (timed at its `createdAt`) and each sale invoice's validation (timed at `validatedAt`).
   - Ties are broken by kind, in this order: hand change, receipt, validation, other movements.
7. **The 10% review list is information only.** It lists products where `|costPriceUsd × today's cash rate − costPriceBase| ÷ costPriceBase > 10%`, printed by the backfill. It never blocks the backfill.
8. **The backfill refuses to run if the 1a USD checks fail**, because the replay reads 1a's columns.
9. **Moving pure helpers.** `lineAmounts` and `receivableOf` move to `lib/purchase-cost.ts`, which has no `server-only` import, so scripts can use them. Their old homes re-export them, so no caller changes.

## Global Constraints

- Add, never overwrite. Every new column is nullable. The backfill fills only nulls (spec, Release safety 1).
- Rehearse on a staging restore of a **fresh** production dump before production (Release safety 2). The local `makhzan_prodcopy` is older than 1a: don't plan from its counts.
- A fresh backup right before the release, and a written rollback (Release safety 3).
- No visible number changes (they come in 1c and 1d).
- Money is `Prisma.Decimal` throughout. No `Number` maths on amounts, rates or costs.
- Measurement uses **cash** rates only (`rateRowOn` default, `type: "CASH"` in raw reads).
- `tsc` and `pnpm test` are green at the end of every task. After any schema change, run `npx prisma generate` explicitly.
- Scripts never import `lib/fx.ts` or anything `server-only`.

## Review Focus

1. **Two receipts close together, then a counter sale.** Expected: the sale's USD cost is the average after both receipts. Pinned by `replays two receipts and a counter sale in event order` (Task 1).
2. **A typed cost on a product that already holds stock, then a receipt.** Expected: the receipt blends against the typed cost converted at the cash rate. Pinned by `a hand-typed cost seeds the average the next receipt blends with` (Task 4).
3. **A purchase invoice with no USD rate (an LYD invoice with no cash rate on file).** Expected: the receipt's USD cost and the product's USD average are null, the receipt still saves, and the next receipt with stock ≤ 0 starts again. Pinned by `an unknown unit cost leaves the average unknown and never blocks receiving` (Task 2).
4. **A receipt written after deploy but before the backfill.** Expected: the `usd-cost` check names it, and the backfill refuses to apply. The runbook says to run the backfill straight after the deploy with the app stopped. Pinned by `a live write that disagrees with the replay fails usd-cost` (Task 5).
5. **A bank rate on file.** Expected: never used. A typed cost converts at the cash rate even when a newer bank rate exists. Pinned by `a typed cost converts at the cash rate, not a bank rate` (Task 4).

---

### Task 1: Pure rules and the replay

**Files:**
- Create: `lib/purchase-cost.ts` (move `lineAmounts` from `modules/invoices/service/shared.ts:294`, and `receivableOf` with its `Receivable` type from `modules/invoices/service/purchases.ts:288-337`; re-export both from their old modules)
- Create: `lib/cost-usd.ts`
- Test: `tests/money/cost-usd.test.ts` (pure, no DB)

**Interfaces (produces):**
```ts
type D = Prisma.Decimal;
export function receiptUnitUsd(netUnit: D, exchangeRate: D, usdRate: D | null, landedRateUsd: D | null): D | null;
export function landedRateUsd(subtotalUsd: D | null, landedLineUsd: (D | null)[]): D | null; // [] → 1
export function nextAverageUsd(onHand: D, oldUsd: D | null, recvQty: D, unitUsd: D | null): D | null;
export function handCostUsd(costBase: D | null, cashRate: D | null): D | null;

export type CostEvent =
  | { kind: "hand"; at: Date; id: string; costUsd: D | null }
  | { kind: "receipt"; at: Date; receiptId: string; qty: D; unitUsd: D | null; movementIds: string[] }
  | { kind: "validation"; at: Date; invoiceLineIds: string[] }
  | { kind: "movement"; at: Date; sourceType: string | null; sourceId: string | null; qty: D;
      manualUnitUsd?: D | null; movementIds: string[]; deliveryLineIds: string[] };
export type CostReplay = {
  costPriceUsd: D | null;
  movementUsd: Map<string, D | null>;     // StockMovement.id → unitCostUsd
  receiptUsd: Map<string, D | null>;      // receiptId → unitCostUsd for this product's lines
  deliveryLineUsd: Map<string, D | null>; // DeliveryLine.id → unitCostUsd
  invoiceLineUsd: Map<string, D | null>;  // InvoiceLine.id → expectedUnitCostUsd
};
export function replayCostUsd(events: CostEvent[]): CostReplay; // one product; sorts by (at, kind order of Decision 6)
```
- A receipt event's `movementIds` get its `unitUsd`.
- A `movement` event with `manualUnitUsd` set (a manual `PURCHASE_IN` or `INITIAL` that carried a typed `unitCost`) stores that value and leaves the average alone.
- A `SALE_OUT` from a `DELIVERY` stores the current average.
- Other movements store null.

- [ ] **Step 1: Write failing tests**
  - `receiptUnitUsd: a USD invoice's factor is exactly 1`: `receiptUnitUsd(d("10.00"), d("7"), d("7"), d("1.2"))` equals `12`.
  - `receiptUnitUsd: an LYD invoice converts at its cash rate`: `(d("70.00"), d("1"), d("7"), d("1"))` equals `10`.
  - `receiptUnitUsd and landedRateUsd: null in, null out`: also `landedRateUsd(d("1000"), [])` equals `1`, and `landedRateUsd(d("1000"), [d("150"), d("50")])` equals `1.2`.
  - `nextAverageUsd follows the LYD rule`: onHand 0 → unit; old null → unit; `(10, 5, 10, 7)` → `6`; unit null → null; rounding to 6 decimals.
  - `replays two receipts and a counter sale in event order`: receipt 10 @ $5, receipt 10 @ $7 one millisecond later, validation and delivery of 4 after that. Expect `invoiceLineUsd = 6`, `deliveryLineUsd = 6`, the `SALE_OUT` movement `= 6` and `costPriceUsd = 6`.
  - `a hand event sets the average; a manual stock-in does not`.
  - `equal timestamps break ties by kind`: a hand event and a receipt at the same instant; the hand event goes first.
- [ ] **Step 2:** Run `pnpm test tests/money/cost-usd.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Move `lineAmounts` and `receivableOf` (pure move, with re-exports). Implement `lib/cost-usd.ts`. All rounding is `toDecimalPlaces(6)`.
- [ ] **Step 4:** Run `pnpm test` and `npx tsc --noEmit`. Expected: all green, including `tests/invoices/service-surface.test.ts`.
- [ ] **Step 5:** Commit: `feat(cost-usd): pure USD cost rules and replay`.

### Task 2: Columns, and receiving writes the USD cost

**Files:**
- Modify: `prisma/schema/products.prisma` (`Product.costPriceUsd Decimal? @db.Decimal(18, 6)`)
- Modify: `prisma/schema/invoices.prisma`:
  - `InvoiceLine.expectedUnitCostUsd`, `DeliveryLine.unitCostUsd`, `ReceiptLine.unitCostUsd`, all `Decimal? @db.Decimal(18, 6)`
  - `Receipt.usdRate Decimal? @db.Decimal(18, 6)` and `Receipt.landedRateUsd Decimal? @db.Decimal(18, 6)`, so a receipt explains its own USD figure
  - Update the `DeliveryLine.unitCostBase` comment per Decision 5
- Modify: `prisma/schema/warehouses.prisma` (`StockMovement.unitCostUsd Decimal? @db.Decimal(18, 6)`)
- Create: `prisma/migrations/20261128130000_cost_usd/migration.sql` (also creates `ProductCostChange`, used in Task 4; define it now so there is one migration):
  ```prisma
  enum CostChangeSource { FORM IMPORT BACKFILL }
  model ProductCostChange {
    id        String   @id @default(cuid())
    productId String
    product   Product  @relation(fields: [productId], references: [id], onDelete: Cascade)
    costBase  Decimal? @db.Decimal(14, 2)
    usdRate   Decimal? @db.Decimal(18, 6)
    costUsd   Decimal? @db.Decimal(18, 6)
    source    CostChangeSource
    userId    String?
    createdAt DateTime @default(now())
    @@index([productId, createdAt])
  }
  ```
- Modify: `modules/invoices/service/purchases.ts` `receivePurchaseOrder` (around lines 403–550), and `modules/warehouses/service.ts` `applyMovement` / `MovementArgs` (add `unitCostUsd?: Prisma.Decimal | null`)
- Test: `tests/money/cost-usd-receiving.test.ts`

**Interfaces:** consumes the Task 1 rules. Produces the columns above and `MovementArgs.unitCostUsd`.

- [ ] **Step 1: Write failing tests**, using the existing purchase helpers (see `tests/money/costing.test.ts`):
  - `a USD receipt freezes its USD unit cost and average`: a USD PO with a $10 net unit, a validated invoice and a 20% landed cost in USD. Expect `ReceiptLine.unitCostUsd = 12`, `Receipt.landedRateUsd = 1.2`, `Receipt.usdRate` equal to the invoice's, `PURCHASE_IN unitCostUsd = 12` and `Product.costPriceUsd = 12`.
  - `a second receipt blends the USD average`: 10 on hand @ $12, then receive 10 @ $8. Expect `costPriceUsd = 10`.
  - `an unknown unit cost leaves the average unknown and never blocks receiving`: an LYD invoice written with no cash rate on file (`usdRate` null). The receipt saves, every USD column is null, and the LYD columns are unchanged.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Schema, migration, then `npx prisma generate`. Apply to the test DB: `set -a; . ./.env.test; set +a; npx prisma migrate deploy`.
- [ ] **Step 4:** In `receivePurchaseOrder`:
  - Read `invoice.usdRate`, `invoice.subtotalUsd` and the invoice's `LandedCostLine.amountUsd` values (across its `LandedCost`s).
  - Compute `landedRateUsd`, then each product's `receiptUnitUsd`, from `outstanding.get(id).unitCost`.
  - Write `unitCostUsd` on each receipt line and movement, `usdRate`/`landedRateUsd` on the receipt, and `nextAverageUsd(onHand, product.costPriceUsd, recvQty, unitUsd)` on the product. `onHand` is the same figure the LYD average uses.
- [ ] **Step 5:** Run `pnpm test` and `tsc`. Green.
- [ ] **Step 6:** Commit: `feat(cost-usd): receiving freezes USD unit cost and average`.

### Task 3: The sale side and manual stock-in

**Files:**
- Modify: `modules/invoices/service/sales.ts:330-343` (validation): also select `costPriceUsd` and write `expectedUnitCostUsd`.
- Modify: `modules/invoices/service/sales.ts:455-495` (delivery): `unitCostUsd` on each `DeliveryLine` and `SALE_OUT` movement, read in the same query as `costPriceBase`.
- Modify: `modules/warehouses/service.ts` `receiveStock`: when `unitCost` is given, `unitCostUsd = toUsd`-style `round6(unitCost ÷ cash rate at now)` via `rateRowOn("USD", new Date(), tx)`. Null when there is no rate.
- Test: `tests/money/cost-usd-sales.test.ts`

- [ ] **Step 1: Write failing tests:**
  - `validation freezes the USD cost of each sale line`: a product with `costPriceUsd = 12` after a receipt. Validate a sale and expect `expectedUnitCostUsd = 12`.
  - `delivery freezes the USD cost on the line and the movement`: expect `DeliveryLine.unitCostUsd` and `SALE_OUT.unitCostUsd` both `= 12`.
  - `a counter sale freezes both in one go`.
  - `a manual stock-in with a cost measures it at the cash rate`: cash rate 7, plus a newer BANK rate 7.5. `receiveStock` with unitCost 70 gives `unitCostUsd = 10`, and `costPriceUsd` is unchanged.
- [ ] **Step 2:** Run them. FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `pnpm test` and `tsc`. Green.
- [ ] **Step 5:** Commit: `feat(cost-usd): sales and manual stock-in freeze USD cost`.

### Task 4: Costs typed in by hand

**Files:**
- Modify: `modules/products/service.ts` (create and update paths that call `toData`, around line 292); `modules/products/import.ts` (the write that applies `costPriceBase`)
- Create: `modules/products/cost-change.ts` exporting `recordHandCost(tx, productId: string, costBase: Prisma.Decimal | null, source: "FORM" | "IMPORT", userId: string | null): Promise<void>`. It writes the `ProductCostChange` row and sets `Product.costPriceUsd`, using `handCostUsd(costBase, (await rateRowOn("USD", new Date(), tx))?.rate ?? null)`.
- Test: `tests/products/hand-cost.test.ts`

- [ ] **Step 1: Write failing tests:**
  - `creating a product with a cost records it in USD`: cash rate 7, cost 70. Expect one `FORM` row with `costUsd = 10`, and `costPriceUsd = 10`.
  - `editing without changing the cost records nothing`.
  - `clearing the cost clears the USD cost`: a row with nulls, and `costPriceUsd` null.
  - `an import that sets a cost records an IMPORT row`.
  - `a typed cost converts at the cash rate, not a bank rate`.
  - `a hand-typed cost seeds the average the next receipt blends with`: create with cost 70 (= $10), add stock 10 manually, then receive 10 @ $14. Expect `costPriceUsd = 12`.
- [ ] **Step 2:** Run them. FAIL.
- [ ] **Step 3:** Call `recordHandCost` only when the new `costPriceBase` differs from the stored one (a create with a non-null cost counts as a change). Do it in the same transaction as the product write.
- [ ] **Step 4:** Run `pnpm test` and `tsc`. Green.
- [ ] **Step 5:** Commit: `feat(cost-usd): typed costs are recorded and converted at the cash rate`.

### Task 5: The `usd-cost` check

**Files:**
- Create: `lib/reconcile/cost-usd.ts`:
  - `loadCostEvents(db: ReconcileDb): Promise<Map<string, CostEvent[]>>`: raw SQL, keyed by productId.
  - `costUsdFailures(db: ReconcileDb): Promise<CheckFailure[]>`.
- Modify: `lib/reconcile/checks.ts`: add `usdCost` (key `usd-cost`) to `CHECKS`, after `USD_CHECKS`. Export `COST_CHECKS = [usdCost]`.
- Test: `tests/reconcile/cost-usd-check.test.ts`

The loader builds:
- **Receipt events** from `ReceiptLine` + `Receipt` + `Order` lines (`receivableOf` gives `netUnit`) + `Invoice` (`exchangeRate`, `usdRate`, `subtotalUsd`) + `LandedCostLine.amountUsd`. Each event is timed at the earliest `createdAt` of its `PURCHASE_IN` movements.
- **Movement events** from `StockMovement`, grouped by `(sourceType, sourceId, productId)`. A manual stock-in's `manualUnitUsd` uses the cash rate at its `createdAt` (`usdRateAt` over the `type = 'CASH'`, uncorrected rows).
- **Validation events** from sale `InvoiceLine`s whose invoice has `validatedAt`.
- **Hand events** from `ProductCostChange`.

A failure is `{ table, id, column, stored, expected }`:
- a stored non-null value that differs from the replay;
- a stored null where the replay knows the value.

Columns covered: `Product.costPriceUsd`, `ReceiptLine.unitCostUsd`, `StockMovement.unitCostUsd`, `DeliveryLine.unitCostUsd`, `InvoiceLine.expectedUnitCostUsd`.

- [ ] **Step 1: Write failing tests:**
  - `a flow through receipt, typed cost, sale and delivery passes`.
  - `a one-unit drift on a delivery line fails usd-cost and names it`.
  - `a live write that disagrees with the replay fails usd-cost`: set `costPriceUsd` to null, receive with stock on hand (the live code adopts the unit cost), and expect a failure on `Product.costPriceUsd`.
  - `a bank rate never feeds a manual stock-in's expected value`.
- [ ] **Step 2:** Run them. FAIL.
- [ ] **Step 3:** Implement. Reuse the Task 1 `replayCostUsd`; the check must not re-implement any rule.
- [ ] **Step 4:** Run `pnpm test` and `tsc`. Green. (Existing tests that assert the exact list of check keys need `usd-cost` added.)
- [ ] **Step 5:** Commit: `feat(reconcile): usd-cost check replays the stock ledger`.

### Task 6: Backfill, review list, runbook, docs

**Files:**
- Create: `lib/backfill/cost-usd.ts`, exporting `backfillCostUsd(db: PrismaClient, opts: { apply: boolean }): Promise<CostBackfillReport>`. The report includes `applied`, `refused` (the 1a checks failed), per-column `{ candidates, filled }`, `backfillHandRows`, `checks` and `review: { productId, label, costPriceBase, costPriceUsd, cashRate, asLyd, diffPct }[]`. It runs in one transaction:
  1. run `USD_CHECKS`; any failure → roll back and set `refused`;
  2. load events and replay;
  3. fill only null columns;
  4. write the `BACKFILL` hand rows from Decision 4 and set `costPriceUsd`;
  5. run `COST_CHECKS`, and commit only on `apply` with every check passing;
  6. compute the review list (never gating).
- Create: `prisma/backfill-cost-usd.ts`, a copy of the `prisma/backfill-usd.ts` CLI shape that also prints the review list. Add a `package.json` script, `"db:backfill:cost-usd": "tsx prisma/backfill-cost-usd.ts"`.
- Modify: `docs/runbook.md` §3.1. Add 1b to the same quiet window: stop the app → 1a backfill `--apply` → 1b dry run → 1b `--apply` → reconcile (all checks) → start the app. Say that `usd-cost` shows red between the deploy and the 1b backfill, and that a receipt written in that gap blocks the apply. Rollback: redeploy the previous revision; the columns can stay.
- Modify: `docs/how-it-works/money.md`: a short "USD cost" paragraph covering what is replayed, typed costs, and that unknown is never zero.
- Test: `tests/backfill/cost-usd.test.ts`

- [ ] **Step 1: Write failing tests:**
  - `reproduces what the live writes froze`: run a full flow, wipe every USD cost column and every `ProductCostChange` row, backfill, and compare with a snapshot from before the wipe. Exception: the hand rows, which become a `BACKFILL` row only for products with no receipt.
  - `a dry run changes nothing and reports what apply would do`.
  - `running it twice is the same as once`.
  - `refuses when the 1a USD checks fail`.
  - `lists products more than 10% apart, without blocking`: give a product a `costPriceBase` 20% off its replayed cost. Expect it in `review`, and expect `applied` to be true.
- [ ] **Step 2:** Run them. FAIL.
- [ ] **Step 3:** Implement the backfill, the CLI and the docs.
- [ ] **Step 4:** Run `pnpm test`, `tsc`, and `npx eslint` on the changed files. Green.
- [ ] **Step 5:** Rehearse on a staging restore of a fresh dump (runbook §2.3): 1a backfill, then 1b dry run, then `--apply`, then reconcile. Every check must pass, and a re-run must find nothing to fill. Record the counts and the review list in the PR description.
- [ ] **Step 6:** Commit: `feat(backfill): USD product cost replay, gated on the 1a and cost checks`. Then run `graphify update .`.

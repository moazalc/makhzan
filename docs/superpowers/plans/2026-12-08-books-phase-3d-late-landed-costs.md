# Books Phase 3d: Late landed costs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Landed costs can be added, edited and deleted at any time (unless paid), including after the goods are received. A change made after the first receipt is split by where the shipment's goods are on that day: still in transit stays in goods in transit, received and on hand goes to stock and raises `costPriceUsd`, received and sold goes to cost of goods sold.

**Architecture:** The `LANDED_COST` entry is unchanged (Dr goods in transit, Cr landed costs to pay). Edits still repost it and deletes still reverse it, and both touch only transit and the amount owed. On top of that, every change made once the order has a receipt writes a `LandedCostAdjustment` row (with per-product lines) and posts a new source `LANDED_COST_ADJUSTMENT`, dated today. That entry moves the received share out of transit into stock and cost of goods sold. The nightly checks, the completing receipt's "left in transit", and the 1b USD cost replay each learn about adjustments.

**Tech Stack:** Next.js App Router, Prisma 7, PostgreSQL 17, `Prisma.Decimal`, Vitest against `makhzan_test` (`TZ=UTC pnpm test`).

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`, "Phase 3: Running the books", the **Late landed costs** bullet, and "Changes to earlier decisions" ("Landed costs lock at the first receipt: removed in Phase 3"). The 3a plan's "Carried forward" list says 3d touches the 1b cost replay, `costPriceUsd`, `journal-stock` and `journal-transit`.

## Decisions

Items marked *(user)* were answered by the user on 2026-12-08. Everything else is a ruling made in this plan, open to change at review.

1. ***(user)* On hand versus sold: oldest sold first.** For each product on the order, `R` is the quantity received so far (all VALIDATED receipts on the order). `S` is the product's stock today (Σ `StockLevel.quantity`, all warehouses). On hand `H = min(R, max(S, 0))`, and sold is `R − H`.
2. ***(user)* A cost entered once goods are received is dated today.** On create, when the order has a receipt, the server sets `LandedCost.date = new Date()` and ignores `input.date`; the form shows the date read-only. An edit after a receipt keeps the document's existing date (an `input.date` that differs is ignored). The adjustment entry is always dated `new Date()`.
3. ***(user)* Edit and delete stay allowed after receipt, and the lock goes completely.** `landedCostsLocked`, `InvoiceError("LANDED_COST_LOCKED")`, its dictionary strings and every `locked` flag in the read shapes and pages are removed. `LANDED_COST_PAID` (no edit or delete once any payment exists) and `OVER_PAYMENT` stay as they are. This applies to costs entered before the receipt too.
4. ***(user)* Only the USD cost moves.** `Product.costPriceBase` (dinar), `StockMovement.unitCost`, receipts, past invoices and their margins are not touched. This goes in gaps (Task 6).
5. **Every change after a receipt is a signed delta.** If the order has at least one VALIDATED receipt when the change runs:
   - create: `deltaUsd` = Σ new lines' `amountUsd`;
   - edit: `deltaUsd` = Σ new lines' `amountUsd` − Σ old lines' `amountUsd`;
   - delete: `deltaUsd` = −Σ old lines' `amountUsd`.

   A delta of 0.00 writes nothing. With no receipt, nothing changes from today's behaviour.
6. **The split of a delta** (pure function, Task 1). Inputs: `deltaUsd`, the invoice's `subtotalUsd`, and per product: `R`, `S`, net unit price USD `n` (the PO line's net unit, as `receiptUnitUsd` takes it, at `landedRateUsd = 1`) and current `costPriceUsd`. Then:
   - product share = `cents(R × n × deltaUsd ÷ subtotalUsd)`;
   - stock share = `cents(share × H ÷ R)`; cost of goods sold = share − stock share;
   - the stock share goes to stock only when `H > 0` and `costPriceUsd` is not null; otherwise all of the share goes to cost of goods sold;
   - for a negative stock share, the stock share is capped so the new average is not below 0 (`|stock share| ≤ cents(S × costPriceUsd)`), and the excess goes to cost of goods sold;
   - new average `costPriceUsd` = `round6(old + stock share ÷ S)`.

   **Order fully received** (every product line has `R ≥` ordered qty): the whole delta leaves transit. The remainder `delta − Σ product shares` (free-text lines' share plus rounding) goes to `rounding` when `|remainder| ≤ 1.00` USD (`TRANSIT_ROUNDING_LIMIT_USD`), and to `stockDifferences` when it is larger, as `receiveGoods` does. Otherwise the remainder stays in transit, and later receipts pick it up through the multiplier.
7. **A change after receipt needs USD figures.** If the invoice's `subtotalUsd` is null, or any new or old line's `amountUsd` is null, the change is refused with `InvoiceError("LANDED_COST_NO_USD")`. Before any receipt, nothing changes: a cost with no USD rate is still accepted.
8. **Data model** (one migration, `20261209100000_landed_cost_adjustment`):
   - `LandedCostAdjustment`: `id`, `invoiceId` (FK Restrict), `landedCostId String?` (FK SetNull, so it survives a delete), `kind` (`CREATE | EDIT | DELETE`), `deltaUsd Decimal(16,2)`, `transitUsd Decimal(16,2)` (what left transit: Σ stock + cost of goods sold + remainder posted out), `remainderUsd Decimal(16,2)`, `date DateTime`, `userId String?`, `createdAt`.
   - `LandedCostAdjustmentLine`: `adjustmentId` (FK Cascade), `productId` (FK Restrict), `receivedQty`, `onHandQty` (H), `productOnHand` (S), all `Decimal(14,3)`; `shareUsd`, `stockUsd` and `cogsUsd`, all `Decimal(16,2)`; `avgBeforeUsd` and `avgAfterUsd`, both `Decimal(18,6)?`.
   - Indexes on `invoiceId`, `landedCostId` and line `productId`.

   The rows are immutable: never updated or deleted.
9. **Journal.** Source `LANDED_COST_ADJUSTMENT`, id = `LandedCostAdjustment.id`, kind as the other document entries. Rule `adjustLandedCost(f)`, for a positive delta:
   - Dr `stock` per product (tag `productId`) for `stockUsd`;
   - Dr `cogs` per product for `cogsUsd`;
   - Dr/Cr `rounding` or `stockDifferences` for the remainder when the order is fully received;
   - Cr `goodsInTransit` for `transitUsd`.

   A negative delta flips every side. USD only, no held currency (`usdHeld`). Zero lines are dropped, as other rules do.
10. **Not in coverage's cash map.** The adjustment has no cash row. It does get a replay `listSources` entry dated `adjustment.date`, and the journal screen links it to its landed cost, or to the purchase invoice when the landed cost was deleted. Label: "Landed cost adjustment" / "تسوية تكلفة شحن".
11. **Closed months.** The adjustment is dated today, so it posts like any new document. The repost and reversal of `LANDED_COST` already move to the first open month (3c, `firstOpenDate`).

## Global Constraints

- Never run migrations, seeds or psql against the DB in `.env` (a production copy). Tests: `TZ=UTC pnpm test` (migrates `makhzan_test`). After the schema change, run `npx prisma generate` explicitly.
- Every service write runs inside the existing `prisma.$transaction` and posts through `postSource` (`lib/ledger/shadow.ts`).
- Money: USD to cents with `cents()`, averages to 6 dp (`round6` in `lib/cost-usd.ts`). Never `Number` for money.
- Bilingual strings go in `lib/i18n/dictionaries/ar.ts` and `en.ts`, in plain words (older users).
- Never commit `graphify-out/`. Run `graphify update .` after code changes. Nothing is pushed or merged unless the user asks.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A receipt that completes the order after a late cost:** its "left in transit" must count only landed costs as they stood before that receipt, less earlier adjustments' `transitUsd`, both live and in replay. Expect `journal-transit` to stay at 0 for done orders. Test in Task 4.
2. **Product sold out (S = 0) or with stock from a later shipment (S > R):** with S = 0, all of the share goes to cost of goods sold; with S > R, H = R and the average rises over all S units. Test in Task 1.
3. **Delete after the goods have since sold:** the negative delta is split by today's stock, not by the original split, and the average never goes below 0. Test in Task 1 (cap) and Task 2 (service).
4. **A partly received order:** a late cost leaves transit only for the received share; the next receipt uses the new multiplier, and then `journal-stock`, `journal-transit` and `usd-cost` all pass. Test in Task 4.
5. **A paid landed cost** stays uneditable and undeletable after receipt (`LANDED_COST_PAID`), and the new-cost button shows on a received order. Test in Task 2 and check in Task 5.

---

### Task 1: The split and the rule (pure)

**Files:**
- Create: `lib/landed-late.ts`
- Modify: `lib/ledger/rules/purchases.ts` (add `AdjustLandedCostFacts`, `adjustLandedCost`)
- Test: `tests/ledger/rules/landed-late.test.ts`, `tests/ledger/rules/purchases.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type LateProduct = { productId: string; received: D; stock: D; netUnitUsd: D; costPriceUsd: D | null };
  export type LateSplitLine = { productId: string; receivedQty: D; onHandQty: D; productOnHand: D; shareUsd: D; stockUsd: D; cogsUsd: D; avgBeforeUsd: D | null; avgAfterUsd: D | null };
  export type LateSplit = { lines: LateSplitLine[]; remainderUsd: D; transitUsd: D; fullyReceived: boolean };
  export function splitLateLanded(a: { deltaUsd: D; subtotalUsd: D; products: LateProduct[]; fullyReceived: boolean }): LateSplit;
  // rules/purchases.ts
  export type AdjustLandedCostFacts = { adjustmentId: string; date: Date; lines: { productId: string; stockUsd: D; cogsUsd: D }[]; remainderUsd: D; fullyReceived: boolean; transitUsd: D };
  export function adjustLandedCost(f: AdjustLandedCostFacts): RuleEntry;
  ```
  When `fullyReceived` is false, `transitUsd` = Σ (stock + cost of goods sold) and the remainder is not posted. When it is true, `transitUsd` = `deltaUsd`.

- [ ] **Step 1: Write the failing tests** in `landed-late.test.ts`. Example: delta 100, subtotal 1000, product A with R=10 and n=50 (share 50), S=4, avg 60.
  - `splits on hand and sold oldest first`: stock 20.00, cost of goods sold 30.00, avgAfter 65.000000.
  - `all to cogs when sold out`: S=0 gives stock 0.00 and cost of goods sold 50.00.
  - `later stock spreads the share`: S=25 gives H=10 and stock 50.00; avgAfter = round6(60 + 50/25) = 62.
  - `null average sends the share to cogs`.
  - `negative delta is capped at zero average`: S=1, avg 5, delta −100 gives stock −5.00, cost of goods sold −45.00, avgAfter 0.
  - `remainder only when fully received`: with free-text value, the remainder = delta − Σ shares; `transitUsd` = delta when fully received, else Σ shares.

  In `purchases.test.ts`, add `adjustLandedCost books stock, cogs, remainder against transit and balances`, which covers the positive and negative cases and the remainder > 1.00 going to `stockDifferences`.
- [ ] **Step 2: Run them to make sure they fail.** Run `TZ=UTC pnpm vitest run tests/ledger/rules/landed-late.test.ts tests/ledger/rules/purchases.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `splitLateLanded` exactly as Decision 6 says. Then implement `adjustLandedCost` with the existing `debit`/`credit`/`usdHeld` helpers and the 1.00 rounding constant that `receiveGoods` uses (export it if it is file-local).
- [ ] **Step 4: Run them to make sure they pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit** with `feat(books): 3d late landed cost split and rule`.

### Task 2: Schema, service and the lock removed

**Files:**
- Modify: `prisma/schema/invoices.prisma` (two models, Decision 8; rewrite the "editable only until the first receipt" comments on `LandedCost`)
- Create: `prisma/migrations/20261209100000_landed_cost_adjustment/migration.sql`
- Modify: `modules/invoices/service/landed-costs.ts`, `modules/invoices/service/shared.ts` (error codes), `modules/invoices/service/purchases.ts` (the comments at lines ~320–346 and ~360–372 that describe the lock)
- Test: `tests/invoices/late-landed-costs.test.ts`

**Interfaces:**
- Consumes: `splitLateLanded` (Task 1).
- Produces: `async function applyLateLanded(tx, a: { invoiceId: string; landedCostId: string | null; kind: "CREATE" | "EDIT" | "DELETE"; deltaUsd: D; userId: string | null }): Promise<string | null>` in `landed-costs.ts`. It returns the adjustment id, or null when there is no receipt or the delta is 0. It writes the rows, updates `Product.costPriceUsd` to `avgAfterUsd` for each line with `stockUsd ≠ 0`, and calls `postSource(tx, "LANDED_COST_ADJUSTMENT", id, …)`. The loader comes in Task 3. Until then `postSource` records a `JournalFailure` in SHADOW mode, so the service tests here use journal mode OFF or assert only the documents.
- Produces: `InvoiceError("LANDED_COST_NO_USD")`. `"LANDED_COST_LOCKED"` is removed.
- `listLandedCostsForInvoice` and `getLandedCost` drop `locked` and gain `received: boolean` (the order has a VALIDATED receipt). `getLandedCost` also gains `adjustments: { id, kind, date, deltaUsd, lines: { productId, productName, receivedQty, onHandQty, stockUsd, cogsUsd }[] }[]`, newest first.

- [ ] **Step 1: Schema and migration.** Add the models, write the SQL by hand following the format of the earlier migrations, then run `npx prisma generate`.
- [ ] **Step 2: Write the failing tests** with the existing invoice test helpers (see `tests/invoices/` for building a validated purchase invoice, a PO and a receipt):
  - `create after a full receipt splits on hand and sold`: receive 10, sell 6, add $100 freight. Expect an adjustment line with H=4, a raised `costPriceUsd`, and `LandedCost.date` set to today even when another date was sent.
  - `create before any receipt writes no adjustment` (today's behaviour).
  - `edit after receipt writes only the difference` and keeps the document date.
  - `delete after receipt writes a negative adjustment and keeps the row` (`landedCostId` null afterwards, `invoiceId` still set).
  - `paid cost cannot be edited or deleted after receipt` (`LANDED_COST_PAID`).
  - `no usd figure after receipt is refused` (`LANDED_COST_NO_USD`).
  - `partly received order splits only the received share`.
- [ ] **Step 3: Run them to make sure they fail.** Run `TZ=UTC pnpm vitest run tests/invoices/late-landed-costs.test.ts`.
- [ ] **Step 4: Implement.**
  - Delete `landedCostsLocked` and its call in `assertLandedCostWritable`.
  - In `createLandedCost`, `updateLandedCost` and `deleteLandedCost`, after the existing writes and `postSource`/`repostSource`/`unpostSource`, compute `deltaUsd` (Decision 5), check Decision 7, and call `applyLateLanded`.
  - `R` comes from the order's VALIDATED receipt lines per product. `n` is `receiptUnitUsd(unitCost, invoice.exchangeRate, invoice.usdRate, ONE)`, with `unitCost` from `receivableOf`'s per-unit net (export it from `purchases.ts` if needed). `S` comes from a `stockLevel.groupBy`, as in `receivePurchaseOrder`.
  - Fix up the comments that described the lock.
- [ ] **Step 5: Run the file and the existing landed-cost and purchase tests.** Run `TZ=UTC pnpm vitest run tests/invoices`. Expected: PASS. Update any old test that asserted `LANDED_COST_LOCKED`, so it asserts the new behaviour instead.
- [ ] **Step 6: Commit** with `feat(books): 3d landed costs editable after receipt with adjustments`.

### Task 3: Ledger plumbing for the new source

**Files:**
- Modify: `lib/ledger/source.ts`, `lib/ledger/load/buying.ts` (loader `loadLandedCostAdjustment`), `lib/ledger/replay.ts` (source list and `listSources`), `modules/books/source-labels.ts`, `modules/books/sources.ts`
- Test: `tests/ledger/load/buying.test.ts`, `tests/ledger/live/invoices.test.ts`, `tests/books/` (the sources resolver test)

**Interfaces:**
- Consumes: `adjustLandedCost` (Task 1), the `LandedCostAdjustment` rows (Task 2).
- Produces: `"LANDED_COST_ADJUSTMENT"` in the source type union, registered in the loaders map next to `LANDED_COST`.

- [ ] **Step 1: Write the failing tests.**
  - The loader returns the rule's entry from stored rows.
  - Live: with SHADOW on, a late cost posts an `LANDED_COST_ADJUSTMENT` entry that debits `stock`/`cogs` and credits `goodsInTransit` by the stored figures.
  - Replay lists the adjustment at its date, after the receipt.
  - Resolver: links to `/invoices/purchases/landed-costs/{id}`, or to `/invoices/purchases/{invoiceId}` when `landedCostId` is null.
- [ ] **Step 2: Run them to make sure they fail.** Run `TZ=UTC pnpm vitest run tests/ledger tests/books`.
- [ ] **Step 3: Implement.** The loader reads the stored split and does no recomputing. In `listSources`, add `add("LANDED_COST_ADJUSTMENT", rows.map(r => ({ id: r.id, date: r.date, createdAt: r.createdAt })))` after `RECEIPT` in the type order.
- [ ] **Step 4: Run them to make sure they pass.** Same command, plus `npx tsc --noEmit` (coverage's build-time check must stay green).
- [ ] **Step 5: Commit** with `feat(books): 3d post landed cost adjustments`.

### Task 4: Checks and the completing receipt

**Files:**
- Modify: `lib/ledger/load/buying.ts` (`transitLeftUsd`), `lib/reconcile/journal.ts` (`journalStock`, `journalTransit`), `lib/cost-usd.ts` (`CostEvent` gains `{ kind: "landed"; at; adjustmentLineId; stockUsd: D }`, and the replay and `avgUsdBefore` apply it), `lib/reconcile/cost-usd.ts` (load the events)
- Test: `tests/reconcile/journal.test.ts`, `tests/reconcile/cost-usd.test.ts`, `tests/ledger/load/buying.test.ts`

**Interfaces:**
- Consumes: the stored `LandedCostAdjustment` and line rows.

- [ ] **Step 1: Write the failing tests.**
  - `journal-stock passes after a late cost on stock on hand`, then again after a sale at the raised average.
  - `journal-transit passes on a partly received order with a late cost, and after it completes`.
  - `completing receipt after a late cost leaves transit at zero`, live and on replay (`pnpm db:replay:journal` path through `replay.ts` in the test DB).
  - `usd-cost replay matches costPriceUsd after a late cost`, including a delete.
- [ ] **Step 2: Run them to make sure they fail.** Run `TZ=UTC pnpm vitest run tests/reconcile tests/ledger/load`.
- [ ] **Step 3: Implement.**
  - `transitLeftUsd` for receipt `r`: landed total as it stood before `r` = Σ current landed `amountUsd` − Σ `deltaUsd` of adjustments with `createdAt > r.createdAt`. Then subtract `transitUsd` of adjustments with `createdAt < r.createdAt` for that invoice.
  - `journalTransit` (open orders): subtract Σ `transitUsd` of the invoice's adjustments. Done orders stay skipped.
  - `journalStock`: add a `UNION ALL` of `LandedCostAdjustmentLine.stockUsd` per product to `expected`.
  - Cost replay: a `landed` event sorts after receipts at the same instant (`KIND_ORDER` = 3, movement becomes 4). It applies `avg = round6(avg + stockUsd ÷ onHand)` when `onHand > 0` and avg is not null, and does nothing otherwise, matching Decision 6.
  - Check that the receipt part of the usd-cost check reads the stored `Receipt.landedRateUsd`, not the invoice's current lines. Where it falls back to `receiptRatesFor` (receipts with no stored rate), leave it and note it in gaps.
- [ ] **Step 4: Run them to make sure they pass.** Run `TZ=UTC pnpm vitest run tests/reconcile tests/ledger`.
- [ ] **Step 5: Commit** with `feat(books): 3d checks and transit know about late landed costs`.

### Task 5: Screens

**Files:**
- Modify: `app/(app)/invoices/purchases/[id]/page.tsx`, `app/(app)/invoices/purchases/landed-costs/[id]/page.tsx`, `app/(app)/invoices/purchases/[id]/landed-costs/new/page.tsx`, `app/(app)/invoices/purchases/[id]/landed-costs/[costId]/edit/page.tsx`, `app/(app)/invoices/purchases/orders/[id]/receive/page.tsx`, the landed-cost form component they render, `lib/i18n/dictionaries/ar.ts`, `en.ts`
- Test: the existing page and form tests under `tests/invoices/` that reference `locked`; add one render test for the adjustments table.

- [ ] **Step 1: Write the failing tests.**
  - The adjustments table on the landed-cost page lists product, received, on hand, to stock and to cost of goods sold.
  - The form shows the date read-only when `received` is true.
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Implement.**
  - Remove every `locked` gate, badge and banner.
  - When `received` is true, show one info `Banner`. en: "The goods are already received. A change here is split by where the goods are today: on hand goes into the product cost, sold goes to cost of goods sold." ar: "البضاعة مستلمة. أي تغيير هنا يُوزَّع حسب مكان البضاعة اليوم: الموجود في المخزون يُضاف إلى تكلفة الصنف، والمباع يُحمَّل على تكلفة البضاعة المباعة."
  - Show the adjustments `StaticTable` on the landed-cost page.
  - The receive page's warning reads `rows.length === 0` alone.
  - Map `LANDED_COST_NO_USD` to a form error. en: "A USD rate is needed for this cost and the invoice before it can be added after the goods arrived." ar: "يلزم سعر دولار لهذه التكلفة وللفاتورة قبل إضافتها بعد استلام البضاعة."
  - Remove the `locked*` strings.
- [ ] **Step 4: Run** `TZ=UTC pnpm vitest run tests/invoices`, `npx tsc --noEmit` and `pnpm lint`. Expected: green, 0 errors.
- [ ] **Step 5: Commit** with `feat(books): 3d landed cost screens without the lock`.

### Task 6: Docs and full check

**Files:**
- Modify: `docs/how-it-works/books.md` (a "Late landed costs" section in plain words: the three places, oldest sold first, today's date, edits as differences), `docs/gaps.md` (entries: "Books 3d: the dinar cost does not move with a late landed cost"; "Books 3d: Sales & margin does not show the cost-of-goods-sold share until the Phase 4 P&L"; any receipt fallback from Task 4), `docs/superpowers/handoff-2026-11-28-books.md` (3d bullet), `docs/runbook.md` (a §3.7: one migration, no seed)

- [ ] **Step 1: Write the docs.**
- [ ] **Step 2: Full check.** Run `TZ=UTC pnpm test`, `npx tsc --noEmit`, `pnpm lint` and `pnpm build`. Expected: all pass; record the counts in the handoff.
- [ ] **Step 3: Run** `graphify update .`, but don't commit `graphify-out/`.
- [ ] **Step 4: Commit** with `docs(books): 3d late landed costs`.

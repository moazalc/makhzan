# Product detail — Invoices, Warehouses and Movement tabs, and a guarded stock adjustment

**Date:** 2026-08-26
**Status:** Implemented on `feat/party-vouchers` — tabs, and the adjustment guard with D32 revised (see D38)
**Modules:** `products`, `warehouses`, `invoices`, `rbac`
**Follows:** `2026-08-26-party-vouchers-design.md` (decision numbering continues from D20)

---

## 1. Why

The product detail page (`app/(app)/products/[id]/page.tsx`) answers *what this
part is*. It does not answer any of the three questions someone standing in front
of the part actually asks:

- **"What did we buy and sell it at, and to whom?"** — nowhere in the app. The
  price history exists (`InvoiceLine`), it is indexed by product, and no screen
  reads it from the product's side.
- **"Where is it, and what is that stock worth?"** — partially. The Details tab
  has a stock aside card listing quantity per warehouse, and nothing else. No
  valuation, no retail or bulk figure, no total.
- **"How did it get to this number?"** — nowhere. `StockMovement` is a complete,
  append-only ledger of every count change since day one. It is readable per
  *warehouse* (`/products/warehouses/[id]?tab=movements`) and globally
  (`/products/warehouses/movements`), but never per *product*, which is the axis
  a person investigating a discrepancy works along.

All three are read-side assembly over data that already exists. The fourth part
of this work is not: the **Adjust** action the Warehouses tab exposes is, as it
stands today, the least guarded write in the application.

### 1.1 The adjustment hole

`adjustStock` (`modules/warehouses/service.ts:472`) writes an `ADJUSTMENT`
`StockMovement` with a signed delta. Three facts about it:

- **The reason is optional.** `modules/warehouses/schema.ts:77` —
  `reason: text.optional()`. A stock count can be changed by any amount with a
  blank explanation, and no report would notice.
- **The only guard is the negative-balance check** in `applyMovement`
  (`service.ts:418`), and that check is globally switched off when
  `allowNegativeStock` is enabled in `/settings/preferences`. It also does not
  constrain adjustments *upward* at all — inventing stock is unguarded in every
  configuration.
- **`stock:adjust` is one undifferentiated permission** covering both "receive
  goods that arrived" and "assert a count with no document behind it".

The codebase has already diagnosed and solved this exact problem on the money
side. `lib/rbac/permissions.ts:41`:

> *"Manual ledger entry, split in two so the everyday one can be delegated and
> the dangerous one cannot. Starting balances and hand-typed receipts/payments
> record money that really moved; an adjustment asserts a number with no document
> behind it and is excluded from reporting (spec §4.6)."*

That is `banking:manual-entry` vs `banking:adjust`. Stock has the identical split
— receiving records goods that really arrived, adjusting asserts a number — and
has never been given it. This spec applies the existing precedent rather than
inventing a new policy.

---

## 2. Decisions taken

| # | Decision |
|---|---|
| D21 | The product detail page grows to five tabs: **Details, Invoices, Warehouses, Movement, Documents**. Tab resolution becomes a permission-filtered whitelist, not a ternary. |
| D22 | The Details tab keeps its stock aside card unchanged. The Warehouses tab is richer, but the aside answers "where is it" without a tab switch, and that is worth the duplication. |
| D23 | The Invoices tab lists **`Invoice` rows only** — both directions, both types (`INVOICE`, `CREDIT_NOTE`), **every status including `DRAFT`**. Orders, purchase orders, receipts and delivery notes are excluded: they are movements, and the Movement tab is where movements live. |
| D24 | The Invoices tab shows **one row per `InvoiceLine`**, not per invoice. The same product may appear twice on one invoice at two prices; collapsing them would make the price column false. |
| D25 | Credit-note quantities and amounts render **signed negative**. Stored values stay positive (per the deliberate design at `prisma/schema/invoices.prisma:117`) — the sign is a presentation concern, so the column reads as a history and sums honestly. |
| D26 | ~~Base currency is primary on every money column, with the document's own currency as a muted secondary on the Invoices tab.~~ **Superseded by D36.** |
| D27 | "Average cost" is **`Product.costPriceBase`** — one company-wide cost, repeated on every warehouse row. No per-warehouse costing is introduced. Only the *totals* differ per row. |
| D28 | Warehouse-tab **retail and bulk prices convert to base at the current rate** (`lib/fx`), not a frozen one. A price is live policy, not a document figure. Bulk = `Product.sellPrice` (the field carrying `bulkMarginPct`). |
| D29 | Zero-quantity rows are kept in the Warehouses tab. "We have none in Branch A" is information. |
| D30 | **New permission `stock:adjust-count`** gates the Adjust action. `stock:adjust` keeps meaning "receive stock". This is D18's split, applied to stock. |
| D31 | The adjustment **reason becomes mandatory**, as a fixed `StockAdjustReason` code **plus** a required free-text note. New nullable `StockMovement.reasonCode` column. |
| D32 | ~~The Adjust dialog becomes count-based, with an `expectedQuantity` concurrency check.~~ **Superseded by D38.** |
| D33 | **No magnitude threshold in this phase.** Considered and deferred; see §9. |
| D34 | Adjustments remain append-only. A mistake is corrected by a new opposing row, never an edit or a delete. Unchanged, restated because D32 makes it easy to assume otherwise. |
| D36 | The Invoices tab money columns are **Qty · Unit cost · Total cost · Landed unit cost · Total landed cost**, borrowed wholesale from the vendor invoice's own cost table (`purchase-line-columns.tsx`) — same derivation (`lineSubtotal / quantity`, net of discount, pre-tax), same headers, same landed multiplier. The invoice-total column is dropped. |
| D37 | The dual-currency cell (D26) is replaced by the existing **`CurrencyToggle`** on the same `?cur=base` param the vendor invoice uses. Money renders in each document's own currency by default and restates in base at that document's frozen rate when switched — the per-row form of `invoiceMoneyView`. The chip names the foreign currency when the page has exactly one, and says "Original" when the history mixes several. |
| D38 | The Adjust dialog keeps a **difference**, and states its direction separately: an `Increase` \| `Decrease` segmented control with **no default** (submit disabled until chosen), a **strictly positive** amount, and a live `120 → 117` preview of the resulting quantity. This replaces D32's counted-quantity form, which fixed the sign error only by introducing a worse one — an absolute quantity silently swallows a movement that happened while the dialog was open, which is why it needed the `expectedQuantity` check bolted on. A difference needs no such check: applied to a balance that moved, it is still correct. See §6.3. |
| D39 | The Adjust action is offered from the **product's** Warehouses tab as well as the warehouse row menu. The warehouse is chosen in a picker offering **every active warehouse**, not only those already holding the product — an opening count is a correction to a warehouse with no row yet. |
| D35 | `sourceType`/`sourceId` on `StockMovement` stay loose strings. The Movement tab adds a **batched resolver**, not foreign keys — the looseness is deliberate (`prisma/schema/warehouses.prisma`) and hardening it is a separate migration no caller is asking for. |

---

## 3. Tab machinery

`app/(app)/products/[id]/page.tsx:76` currently resolves the tab as:

```ts
const tab = raw.tab === "documents" && docs.show ? "documents" : "details";
```

This becomes a whitelist gated on permissions already resolved on the page
(`canReadStock` exists; `canReadInvoices = can(user, "invoices:read")` is new):

| Tab | Permission | Suppressed when |
|---|---|---|
| Details | `products:read` | never (the fallback) |
| Invoices | `invoices:read` | no permission |
| Warehouses | `stock:read` | no permission |
| Movement | `stock:read` | no permission |
| Documents | `products:read` | no documents **and** cannot add (existing rule) |

A `?tab=` value the viewer may not see falls back to `details` rather than 404 —
a shared link must not leak the existence of a tab through its failure mode.

The existing rule that the whole tab bar is suppressed when there is no second
tab **stays**, generalised from "are there documents" to "is there any second
tab". Each tab is its own async sub-component taking `listParams`, exactly as
`app/(app)/products/warehouses/[id]/page.tsx` does — that file is the template
for this entire page, down to the `parseListParams` call and the `DataTable`
placement.

---

## 4. Invoices tab

### 4.1 Query

New in `modules/invoices/service.ts`:

```ts
export async function listProductInvoiceLines(
  params: ListParams & {
    productId: string;
    direction?: InvoiceDirection;
    status?: InvoiceStatus[];
    type?: InvoiceType;
    dateFrom?: Date;
    dateTo?: Date;
  },
)
```

`prisma.invoiceLine.findMany({ where: { productId, invoice: {...} }, include: {
invoice: { include: { customer: true } } } })`, ordered by `invoice.date desc`,
paged. `InvoiceLine.productId` is indexed (`invoices.prisma:262`), so this is
cheap. Guarded by `enforce("invoices:read")`.

`Invoice.customer` is the third party in **both** directions — the field is named
for the sales case, but a purchase invoice's vendor is stored there. No branching.

### 4.2 Columns — `modules/invoices/product-invoice-columns.tsx`

| Column | Source | Notes |
|---|---|---|
| Reference | `invoice.number ?? invoice.ref` | Linked via the new `invoiceHref()`. Chips: **Sale**/**Purchase**, and **Credit note** when `type = CREDIT_NOTE`. A `DRAFT` has no `number`, so its `ref` shows — correct, that is its handle. |
| Third party | `invoice.customer` | Linked to `/third-parties/{id}` |
| Date | `invoice.date` | Default sort, desc |
| Unit price | `line.unitPrice` | Sell price on a SALE, cost on a PURCHASE — the same column, no branching, exactly as described |
| Quantity | `line.quantity` | Negative for credit notes (D25) |
| Line total | `line.lineTotal` | Negative for credit notes |
| Invoice total | `invoice.totalBase` | The whole document, repeated per line |
| Status | `invoice.status` | `StatusBadge` + the existing `paymentDocTone()` |

`invoiceHref(direction, id)` is a new one-line helper in `modules/invoices/`:
purchase → `/invoices/purchases/{id}`, otherwise `/invoices/{id}`. That branch is
currently hand-written in roughly six places in `modules/invoices/actions.ts`
(`:175`, `:185`, `:645`, `:656`, …). Those call sites are **not** refactored here
— the helper is introduced for the new code, and existing sites can adopt it when
next touched. Widening a read-side feature into the action layer is not worth it.

### 4.3 Money presentation

Base currency primary (D26). Line amounts are `lineTotal × invoice.exchangeRate`
— there is no stored base twin at line level, and `exchangeRate` is frozen on the
document (`invoices.prisma`: "that is what makes a document still explain its own
numbers a year and three devaluations later"), so the derived figure is stable
forever. The document's own currency renders as a muted second line inside the
amount cells, so a USD purchase still shows what the vendor actually charged.

### 4.4 Filters

Direction, status (multi), type, date range. Standard `filters.ts` shapes.

---

## 5. Warehouses tab

### 5.1 Query

`getProductStockBreakdown` (`modules/warehouses/service.ts:274`) already returns
per-warehouse levels for one product. It feeds the Details aside card, which D22
keeps, so it is **left alone** and a paged sibling is added:

```ts
export async function listProductStockLevels(
  params: ListParams & { productId: string },
)
```

returning rows plus a `totals` object computed over **all** rows, not the page —
a per-page total is a number nobody wants.

### 5.2 Columns — `modules/warehouses/product-stock-columns.tsx`

| Column | Source |
|---|---|
| Warehouse | `warehouse.name` linked, `ref` in mono |
| Quantity | `level.quantity` |
| Average cost | `product.costPriceBase` (D27 — identical on every row) |
| Total average cost | `quantity × costPriceBase` |
| Retail price | `product.retailPrice` → base at current rate |
| Total retail | `quantity × retailPrice` → base |
| Bulk price | `product.sellPrice` → base at current rate |
| Total bulk | `quantity × sellPrice` → base |

A **totals row** closes the table. It is the reason the table exists: what this
part's stock is worth at cost, at retail, at bulk. `DataTable`'s footer support is
used if it has one; otherwise a plain summary row beneath it.

### 5.3 The Adjust button

One button above the table, rendered only for a holder of the new
`stock:adjust-count` (D30). It opens the reworked dialog described in §6, which
needs a warehouse — so from the tab-level button the warehouse is a field in the
dialog, and from a row action it is pre-filled. Both entry points exist; the row
action is the one people will use.

Because the dialog is count-based (§6.3), the warehouse selector must carry each
warehouse's current quantity with it and refresh both the read-only "current
system quantity" and the hidden `expectedQuantity` when the selection changes.
The page already loads every level for this product, so this is a client-side map
lookup, not a fetch.

---

## 6. The guarded adjustment

Three changes, applied together. They are separable in principle and pointless
separately: a mandatory reason without a permission split still lets a clerk zero
a shelf, and a permission split without count-based entry still allows a sign
mistake to be typed by the manager who holds the permission.

### 6.1 Permission split (D30)

`lib/rbac/permissions.ts` gains:

```ts
"stock:adjust-count": "Correct a stock count with no document behind it",
```

`stock:adjust` keeps its key, with its meaning narrowed to receiving and its
description updated to say so. `adjustStock` switches its `enforce("stock:adjust")`
to `enforce("stock:adjust-count")`. `receiveStock` and `createTransfer` are
untouched.

`prisma/seed-rbac.ts` reflects the new key. **Existing roles do not inherit it** —
that is the point of the split. The seed grants it to the owner/admin role only;
anyone else who needs it is granted it deliberately.

### 6.2 Mandatory categorised reason (D31)

`prisma/schema/warehouses.prisma`:

```prisma
enum StockAdjustReason {
  DAMAGE     // physically broken
  LOSS       // gone, cause unknown
  THEFT      // gone, cause known
  RECOUNT    // the shelf disagreed with the system
  EXPIRY     // shelf life ended
  CORRECTION // a data-entry error being undone
  OPENING    // first-ever count of stock we already had
}

model StockMovement {
  // ...
  reasonCode StockAdjustReason?  // ADJUSTMENT rows only
}
```

Nullable, so every existing row stays valid without a backfill. One migration.

`adjustStockSchema` (`modules/warehouses/schema.ts:73`) requires both
`reasonCode` and a non-empty `reason` note. The `text.optional()` on `reason`
becomes required **for adjustments only** — `receiveStock` keeps an optional
reason, because a receipt is explained by the goods that arrived.

The categorisation is what turns adjustments from noise into something readable:
"we lost 40,000 to damage this quarter" is a question the current data cannot
answer even though every row for it already exists.

### 6.3 Stated direction, positive amount (D38)

The dialog keeps asking for a **difference** — how many to add or remove — but
stops carrying the direction in the sign of that number.

```
Current:     120
Direction:   [ + Increase ]  [ − Decrease ]     ← no default; submit disabled
Amount:      [ 3 ]                              ← strictly positive
             New quantity: 120 → 117            ← live
Reason:      [ Damaged ▾ ]
Note:        [ Two boxes crushed by the forklift ]
```

Three failures this closes:

- **The sign error.** `3` typed where `-3` was meant did not remove three, it
  added three — a six-unit error in the wrong direction, silent. Direction is
  now a separate, required choice.
- **The double negative.** `-5` typed into the amount *and* `Decrease` picked
  multiplies back to `+5`: stock added by someone certain they removed it. The
  amount is positive-only, so the pair cannot be expressed.
- **The fall-through.** No default direction, and submit stays disabled until
  one is stated, so a distracted user cannot accept a side they never chose.
  The dialog also clears its direction between openings, since a remembered one
  is the same trap as a default.

**Why not the counted quantity** (the original D32). Asking for the counted
figure removes the mental arithmetic, but an absolute number silently swallows
anything that moved while the dialog was open: typing "117" when a sale has just
taken the balance to 100 sets 117 and erases the sale without trace. That is why
D32 needed an `expectedQuantity` check — the check was not a refinement, it was
a patch for a hole the form itself opened. **A difference has no such hole**:
applied to a balance that changed underneath, `−3` still means −3. The live
preview recovers most of what the counted form offered — you see the number you
are about to commit before you commit it — at none of the cost.

What this does not fix: the storekeeper still does the subtraction in their
head. The preview turns that from a silent error into a visible one, which is
most of the value but not all of it.

### 6.4 What is deliberately *not* guarded

`applyMovement`'s negative-balance check and the `allowNegativeStock` setting are
untouched. An adjustment that drives stock negative is still refused unless the
owner has switched that off — an existing, documented, deliberate policy that this
work has no business changing.

---

## 7. Movement tab

### 7.1 Query

`listMovements` (`modules/warehouses/service.ts:350`) already accepts `productId`
and is indexed on `[productId, warehouseId]`. Used as-is.

### 7.2 The source resolver (D35)

`sourceType`/`sourceId` are loose strings with no FK. Every writer in the codebase
was traced; these are the only values that occur:

| `sourceType` | Written by | Points at | Resolves to |
|---|---|---|---|
| `DELIVERY` | `modules/invoices/service.ts:1553` | `Delivery` → `Invoice` | invoice ref + customer |
| `RECEIPT` | `modules/invoices/service.ts:3060` | `Receipt` → `Order` | order ref + vendor |
| `CREDIT_NOTE` | `modules/invoices/service.ts:3578` | `Invoice` | credit-note ref + party |
| `TRANSFER` | `modules/warehouses/service.ts:519,529` | `StockTransfer` (also on `transferId`) | transfer ref + the other warehouse |
| `MANUAL` | `receiveStock`, `adjustStock` | nothing | the reason text |

New in `modules/warehouses/service.ts`:

```ts
export async function resolveMovementSources(
  rows: MovementRow[],
): Promise<Map<string, { href: string | null; ref: string; partyName: string | null }>>
```

Three batched `findMany` calls keyed by the ids present on the page — never N+1.
An id that resolves to nothing (a deleted document, a `sourceType` a future module
introduces) degrades to the raw `sourceType` label with no link rather than
throwing. That case is tested.

### 7.3 Columns — `modules/warehouses/product-movement-columns.tsx`

Date · **Movement** (the existing `type` badge from `movement-columns.tsx`) ·
Third party · **Source** (linked ref from the resolver) · Warehouse · Quantity
(the existing signed green/red renderer) · **Balance after** (`qtyAfter`) · User.

`qtyAfter` is already stored and costs nothing to show. It is what makes a ledger
auditable: without it, "how did we get to 117" means summing the page by hand.

Filters: warehouse, movement type, date range — plus a one-click chip for
`ADJUSTMENT`, which is how someone investigating a discrepancy starts.

The existing `movementColumns({ showWarehouse })` factory is **not** reused. It is
shaped for the warehouse axis (it shows the product column, which is noise here)
and the new columns include a resolver the old one has no notion of. Duplicating
two cell renderers is cheaper than a factory with four flags.

---

## 8. Permissions summary

| Key | Status | Meaning |
|---|---|---|
| `stock:read` | existing | Gates the Warehouses and Movement tabs |
| `invoices:read` | existing | Gates the Invoices tab |
| `stock:adjust` | **narrowed** | Receive stock (description updated) |
| `stock:adjust-count` | **new** | Correct a stock count with no document behind it |

---

## 9. Explicitly out of scope

**A magnitude threshold** (D33). The proposal was: adjustments beyond a
configurable value (`|delta| × costPriceBase`, so three engines outweigh three
hundred washers) require a further `stock:adjust-large` permission. Considered and
deferred. The permission split in §6.1 already achieves most of it — the
population that can adjust at all is now small and chosen — and a threshold adds a
settings field, a second permission, and a decision about what number to put in it
that nobody can answer before seeing real adjustment data. Revisit once the
categorised reasons in §6.2 have produced a quarter of history.

**Per-warehouse costing** (D27). `Product.costPriceBase` is maintained by a moving
weighted average in `modules/invoices/service.ts:3060`. Making cost per-warehouse
means an `avgCost` on `StockLevel` and a change to every inbound write path. No
screen has asked for it.

**Foreign keys on `sourceType`/`sourceId`** (D35).

**Refactoring the six inline `invoiceHref` branches** (§4.2).

---

## 10. Tests

`vitest`, following the existing `tests/` layout. The tables are assembly over
tested queries; the guard is where the tests go.

**Adjustment guard:**
- adjust with a blank note → rejected
- adjust with no `reasonCode` → rejected
- adjust with a stale `expectedQuantity` → rejected with `STOCK_CHANGED`, and no
  `StockMovement` row is written
- adjust where counted equals expected → rejected as `MUST_BE_NONZERO`
- adjust stores `qtyDelta = counted − expected` and the correct `qtyAfter`
- a holder of `stock:adjust` but not `stock:adjust-count` → rejected
- `receiveStock` still works for a `stock:adjust` holder with no note

**Source resolver:**
- one case per `sourceType` returning the right ref, href and party
- an orphaned `sourceId` degrades to an unlinked label, does not throw
- a page of mixed source types issues no more than three queries

**Queries:**
- `listProductInvoiceLines` returns two rows for a product appearing twice on one
  invoice, at each line's own price (D24)
- a `DRAFT` invoice appears (D23)
- credit-note rows carry the negating presentation flag (D25)
- `listProductStockLevels` totals are computed over all rows, not the page

---

## 11. Implementation notes

**Order of work.** The schema migration and the permission first, because the
guard depends on both and the tabs depend on neither. Then Movement (the resolver
is the only novel piece), then Warehouses, then Invoices, then the guard rework.
Each tab is independently shippable.

**New files:**
- `modules/invoices/product-invoice-columns.tsx`
- `modules/warehouses/product-stock-columns.tsx`
- `modules/warehouses/product-movement-columns.tsx`

**Modified:**
- `app/(app)/products/[id]/page.tsx` — tab whitelist, three sub-components
- `modules/invoices/service.ts` — `listProductInvoiceLines`, `invoiceHref`
- `modules/warehouses/service.ts` — `listProductStockLevels`,
  `resolveMovementSources`, `adjustStock` rework
- `modules/warehouses/schema.ts` — `adjustStockSchema`
- `modules/warehouses/components/adjust-stock-dialog.tsx` — count-based form
- `prisma/schema/warehouses.prisma` + one migration
- `lib/rbac/permissions.ts`, `prisma/seed-rbac.ts`
- `lib/i18n/dictionaries/en.ts` + `ar.ts` — tab labels, column headers, reason
  codes, the `STOCK_CHANGED` error

**i18n.** Both dictionaries, every string. The reason codes need real Arabic —
they are a dropdown a warehouse clerk reads, not developer-facing enum names.

---

## 12. What shipped, and what did not

Everything in this spec is implemented, in two passes: the three tabs first,
then the adjustment guard once the client had weighed it. §1.1 no longer
describes the code — every hole it names is closed.

The guard shipped as D30 (permission split), D31 (coded reason plus required
note) and **D38 in place of D32** — the client proposed stating the direction
beside a positive amount instead of switching to a counted quantity, which is
the better trade and is why D32 is struck through above.

**The Invoices tab was revised after first delivery** (D36, D37): the money block
became the vendor invoice's cost table — quantity, unit cost, total cost, landed
unit cost, total landed cost — and the dual-currency cell became the existing
currency toggle. The landed multiplier is computed per page by `landedRatesFor`,
one `groupBy` over `LandedCost` rather than `landedRateOf`'s per-invoice pair of
queries; an invoice absent from the map reads as 1, which is every sale and
every purchase with no costs entered.

Three smaller deviations from the design above, all discovered in the code:

**Totals sit ABOVE the Warehouses table, not in a footer row** (§5.2). The
generic `DataTable` has no footer support, and adding one for a single caller
would change every list in the app. They render as a `SummaryStrip` — the same
component the page header already uses — which also puts the figure someone came
for above the fold rather than below a page of rows.

**No "By" column on the Movement tab** (§7.3). `StockMovement.userId` is a loose
String with no relation to User, so a name would need a resolver of its own. The
column was dropped rather than shown as a cuid. Now that adjustments are
permissioned and explained, who-did-it is the obvious next addition.

**The coded reason shows in both movement tables.** The product's Movement tab
and the warehouse register both render it beside the free note — the code names
what happened, the note explains the row.

**No export registry entries** (§12 Q3, still open). The new tables declare
`exportValue` on every column, so wiring them up later is three registry entries
and no column work.

---

## 13. Open questions for the client

1. **Should adjustments be excluded from valuation reporting**, the way manual
   banking adjustments are excluded from flow reporting (D5/D19)? No stock
   valuation report exists today, so this is a forward constraint to record now
   rather than a change to make.
2. **Who gets `stock:adjust-count`** in the seeded roles beyond the owner?
3. **Does the Invoices tab need a print/export view?** `DataTable` export comes
   free; a printed price history for one part is a different document.

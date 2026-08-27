# Reports module — design

> Phase 7 in `docs/spec.md` §11. Status: **design, pre-implementation.**
> Supersedes nothing; `docs/spec.md` §9 deliberately left this unspecified until
> the platform work underneath it existed. It now does.

## 1. What this module is

A **curated catalogue** of reports. Someone opens `/reports`, picks a question
from a list, sets a few parameters, and reads an answer they can export, print
and link to. The set of questions is defined in code by whoever builds the app.

The reports themselves are not the module. Six pages in a folder called
`reports` is what this design exists to prevent — the failure where one page
thinks "this month" means the 1st to the 31st, another means the last 30 days,
and a third quietly counts draft invoices, so the three disagree and nobody
trusts any of them. The module is the **shared floor** they all stand on:

- one definition of a period, resolved once, fiscal-year aware;
- one registry declaring which reports exist, mirroring the pattern already used
  by `lib/rbac/permissions.ts`, `lib/export/registry.ts` and
  `lib/attachments/entities.ts`;
- one page that can render any report in that registry;
- one set of correctness rules (§5) that every report obeys, encoded once;
- export, print and RBAC falling out of the definition rather than being
  re-plumbed per report.

The measure of success is that report #7 costs an hour, not a day.

## 2. What this module is not

**Not a query builder.** Users do not choose datasets, drag dimensions or
compose their own measures. A builder needs a declared semantic layer — a
machine-readable statement that "revenue" means validated SALE invoice lines at
the document's frozen rate, net of credit notes, never summed across currencies.
Every one of those rules currently lives inside a service function. Exposing a
builder means lifting all of it into a metric layer and writing a safe query
compiler over it: a project the size of the invoices module, as the
*prerequisite*, before one report exists.

The deeper objection is `architecture.md` §20. That section is the story of seven
modules inventing seven answers to one currency question, and the cost of undoing
it. A builder is a machine for letting *users* invent the eighth, and a wrong
answer from a builder is not a bug to fix once — it is a permanent liability that
the business gets reconciled against.

**Not a profit-and-loss statement.** Makhzan is single-entry with no chart of
accounts (`architecture.md` §13). A true P&L or balance sheet is not buildable
from this data and must not be approximated under those names. What *is*
buildable, and is what an importer actually needs, is **gross margin**
(revenue − frozen COGS) with an **expense summary** beside it. Those are the
names used throughout. Nothing in this module is labelled "P&L", "income
statement" or "balance sheet", in either language.

**Not saved views — yet.** See §14.

## 3. The report definition

`modules/reports/registry.ts`, one entry per report, in the shape the export
registry established:

```ts
export const REPORTS = {
  "sales-margin": defineReport({
    permission: "reports:sales",
    title: { en: "Sales & Margin", ar: "المبيعات والأرباح" },
    // Everything the report needs, parsed from the URL and nothing else.
    params: z.object({
      period: periodSchema,
      by: z.enum(["customer", "product", "category", "manufacturer", "month"])
           .default("customer"),
      categoryId: z.string().optional(),
      compare: compareSchema,
    }),
    async run(params): Promise<ReportResult<SalesMarginRow>> { /* … */ },
    columns: (params) => salesMarginColumns(params),
    chart: () => ({ kind: "bar", x: "label", series: ["revenue", "margin"] }),
    drillTo: (row, params) => `/invoices?customerId=${row.id}&${periodQuery(params)}`,
  }),
  // …
} as const;
```

Five obligations, and no more:

| Field | Obligation |
|---|---|
| `permission` | A `PermissionKey`. Enforced in `run`, and used to hide the entry on the hub. |
| `params` | A Zod schema over the **URL** — the report's entire state. Nothing is held in client state, so every report is a shareable, reproducible link, and the export endpoint can rebuild exactly what the screen showed by parsing the same string. |
| `run` | Returns `ReportResult<Row>` — `{ rows, totals, meta }`. One function, one set of numbers. The screen, the export and the print route all call it; there is never a second query that could disagree. |
| `columns` | The existing `Column<Row>` type from `components/data-table`, so `exportValue` / `exportFormat` already work and `StaticTable` already renders them. |
| `chart` / `drillTo` | Optional. A report with neither is still a report. |

`ReportResult.meta` carries what the reader needs in order to trust the figure:
the resolved period, the base currency, the row count, and any **coverage
caveat** (§5, R3) — never as a footnote in a dictionary string, always as data
that the screen and the print sheet both render.

**Where the code lives.** The registry and the engine live in
`modules/reports/`. Each report's `run` lives in **the module that owns the
data** — `modules/invoices/reports.ts`, `modules/warehouses/reports.ts`,
`modules/banking/reports.ts` — and the registry imports it. Same arrangement as
`lib/export/registry.ts`, and for the same reason: the query belongs beside the
service whose rules it must not contradict, and `modules/reports/` must never
become a second place where invoice semantics are decided.

## 4. Periods — the primitive built first

`lib/reports/period.ts`. One pure function, heavily tested, that every report
calls and none may bypass.

```ts
resolvePeriod(
  raw: RawParams,
  settings: { fiscalYearStartMonth: number; timezone: string },
  now: Date,
): { from: Date; to: Date; label: LocalizedLabel; preset: PeriodPreset }
```

- **Presets:** `this-month`, `last-month`, `this-quarter`, `this-year`,
  `fiscal-ytd`, `last-12-months`, `custom`. `custom` reads `?from=&to=`
  (`yyyy-mm-dd`), the same format the existing `date-range` filters use.
- **Fiscal year** comes from `AppSettings.fiscalYearStartMonth`, which has
  existed since Phase 2 and is currently read only by the YEARLY sequence reset.
  `fiscal-ytd` and `this-year` differ whenever that setting is not 1, and both
  are offered because both get asked.
- **Half-open interval,** `from <= x < to`. Closed-interval date ranges are how
  a sale at 23:30 on the last day of a month lands in neither month, or in both.
- **Comparison:** `?compare=previous-period|previous-year|none`.
  `previous-period` is the immediately preceding window of equal length;
  `previous-year` is the same window shifted twelve months. When set, `run` is
  invoked twice and `ReportResult` carries a `previous` block; the table gains
  delta columns. A report opts out with `compare: false` in its definition —
  comparing a stock valuation against last month's is meaningless, because a
  valuation is a position, not a flow.

**Prerequisite: `AppSettings.timezone`** (string, default `Africa/Tripoli`).
Period boundaries must be computed in one fixed business timezone, not the
server's. Without it, "this month" is decided by whatever `TZ` the container was
started with, and moving the deployment silently reclassifies every sale near a
month boundary. Small change, and it belongs to the period primitive rather than
to any one report.

## 5. The rules every report obeys

These are the load-bearing part of the module. Each is encoded once — in the
engine or in the owning module's `reports.ts` — and each has a test.

**R1 — Measurements are base; positions keep their currency.** Straight from
`architecture.md` §20.2. Anything summed, compared across parties, or charted is
in `AppSettings.baseCurrency`. Anything that is a *holding* — a bank balance, a
party's outstanding obligation — is reported **one row per currency** and never
totalled across them. A report that carries both says which is which in its
column headers.

**R2 — Revenue counts validated documents only.** `status` in
`VALIDATED | PARTIALLY_PAID | PAID`, `type = INVOICE`, `direction = SALE`, at
the `Invoice.exchangeRate` frozen on the document. `DRAFT` and `CANCELLED` are
excluded. **Credit notes subtract** (`type = CREDIT_NOTE`, same direction),
counted in the period of the *note's* date rather than the original invoice's —
a return in March is March's event.

**R3 — COGS is the cost frozen when the goods left, and unknown cost is never
zero.** `modules/invoices/service.ts:1664` already snapshots `costPriceBase` at
delivery, precisely so that margin is verifiable rather than read off a moving
average that every subsequent receipt has stirred again. That snapshot is
nullable — a product never purchased has no cost — and **null means unknown, not
free**. A margin report must never coerce it to 0; that renders as 100% margin
and is the single most dangerous number this module could print.

Instead: rows with unknown cost are counted, their revenue is reported, and their
margin cells are left blank. `ReportResult.meta.coverage` carries
`{ costed, uncosted }` line counts, and the screen and the print sheet both show
*"margin computed on 412 of 431 lines"* whenever `uncosted > 0`. A partially
known answer, labelled, beats a complete-looking wrong one.

**R4 — Margin is measured on delivery, not on invoicing.** Goods that have not
left have no cost of sale. The join is `InvoiceLine → DeliveryLine.invoiceLineId`
(the schema comment already calls that column "for reconciliation"), which also
means an invoice whose delivery has not happened contributes revenue-to-come, not
margin.

**R5 — Manual ledger adjustments are excluded from cash and expense reports.**
Already the stated rule in `lib/rbac/permissions.ts`: an adjustment "asserts a
number with NOTHING behind it". They are excluded by default and surfaced by an
`?includeAdjustments=1` toggle, so the gap between the report and the raw ledger
is discoverable rather than mysterious.

**R6 — Receivable never nets against payable.** `architecture.md` §21. A party
that is both customer and vendor appears in both halves of an aging report at
full magnitude. Netting is مقاصة — a deliberate act with its own document (§22),
not an arithmetic convenience.

**R7 — Archived rows are excluded by default,** matching every list in the app.

**R8 — Reports are reads.** Plain `enforce()`, no `command()`, and no audit row
per view — that would dwarf every other row (`docs/spec.md` §3.6). The exception
that section reserves is already honoured by exports, which write `export.run`.

**R9 — Never convert at read time to make a total.** The one place a report may
convert live is a clearly-labelled summary line, exactly as the statement of
account does (`architecture.md` §21): computed at read time, printed with its
rate and date, never persisted, never fed back into a stored base column.
`rateOnOrNull` is used there — a currency with no rate on file omits its figure
rather than throwing or defaulting to 1.

## 6. Presentation

`app/(app)/reports/page.tsx` is a hub **generated from the registry**,
permission-filtered — the arrangement `/settings` already uses, so a new report
appears on the hub and in the sidebar from its one registry entry.

`app/(app)/reports/[key]/page.tsx` renders any report: a parameter bar (period
picker, comparison toggle, and the report's own filters via the existing
`FilterDef` types), a chart if the definition offers one, `StaticTable` with the
definition's columns and its `footer` slot for totals (the slot added in §21),
and a caveat line whenever `meta.coverage` warrants one.

**Charts, hand-rolled in SVG, server-rendered.** There is no chart library in
`package.json` and this design does not add one. Four shapes cover every report
here — grouped bar, line, stacked bar, and a horizontal bar for top-N — each
roughly 150 lines of `<svg>` in `components/reports/`, rendered on the server
with no client JavaScript. The reasoning is the same that chose a native
`<select>` over Base UI's popover and a hand-rolled dictionary over next-intl:
RTL correctness is not an afterthought here and every mainstream chart library
treats it as one; a client-side chart library is a large bundle on a page whose
data is already fully resolved on the server; and printing a canvas-based chart
is a fight the print layer does not need.

**Accepted cost:** no tooltips, no zoom, no pan. A report's precision lives in
its table; the chart is there to show shape. If real use proves hover values
necessary, the escape hatch is a `<title>` element per bar — still zero
JavaScript.

**Drill-down is a link, not a modal.** `drillTo(row, params)` returns a URL into
the *existing* list page with filters pre-applied. "Which invoices make up this
customer's 40,000?" is answered by `/invoices?customerId=…&dateFrom=…&dateTo=…`,
a page that already exists, already paginates and already exports. No report ever
builds its own detail view.

## 7. Export and print

**Export** is one adapter, not one entry per report. `lib/export/registry.ts`
gains a loop that reflects every `REPORTS` entry into an export resource, since a
report already declares `columns`, a localized `title` and a permission — which
is the entire `ExportResource` contract except `sortable`, supplied as an empty
allowlist because a report's row order is decided by its own `run`, not by a URL
sort the user can set. The `party-statement` entry proved the non-list case
works; this generalises it. The export re-parses
the same URL and calls the same `run`, so the file is exactly what the screen
showed. Reports are pre-aggregated and small, so the chunked reader is bypassed;
the 50k cap stays as a backstop.

**Print** is `app/(print)/reports/[key]/page.tsx`, one route for all of them,
built on `DocumentSheet` / `DocumentHeader` / `DocumentFooter` and the shared
`.doc-table` class. It is a separate component from the screen view, not a
wrapper — the reason §21 gives: the screen carries theme tokens that print as
grey slabs on white paper. Report tables are the unbounded ones; `docs/gaps.md`
already names the count sheet and the reorder report as the best test the app has
for the `.doc-table` pagination rules, and these are better still. Closing that
gap is part of this phase's verification, not a later cleanup.

## 8. Permissions

Reports read across module boundaries, so a single `reports:read` would let
anyone who may see stock levels also see every customer's margin. The catalogue
is split by **subject**, and each report enforces both its own key and, where it
reaches into another module's data, that module's `:read`:

```
reports:read        View the reports hub  (grants nothing on its own)
reports:sales       Revenue, margin and sales analysis
reports:receivables Aging of money owed to and by us
reports:inventory   Stock valuation, dead stock, movement analysis
reports:financial   Cash, expenses, FX gains and losses
```

`reports:read` gates the hub only; the hub renders the entries the viewer may
actually open, so someone with no report permissions sees an empty state rather
than a denial from a page that denies nothing — again the `/settings`
arrangement. Every page is `guardPage`d, print routes included, and
`tests/rbac/guard-pages.test.ts` sweeps them as it does the rest.

## 9. First batch — three reports

Chosen because each answers a question that is asked constantly, each is fully
computable from data that already exists, and together they exercise every part
of the engine: period, comparison, per-currency positions, base measurements,
coverage caveats, drill-down, chart, export and print.

### 9.1 Aging — who owes us, and how late (`receivables-aging`)

*Permission:* `reports:receivables` + `invoices:read`.

The document lens, not the ledger lens — `architecture.md` §16 already keeps
those deliberately distinct, and "aging" universally means open documents.
Outstanding per invoice is `total − paidAmount`, in both directions, bucketed by
days past due at the report's as-of date. A validated credit note against an
invoice reduces that invoice's outstanding rather than appearing as its own aged
row — a return is not a debt someone owes us late.

- **Buckets:** current, 1–30, 31–60, 61–90, 90+. Fixed, not configurable — a
  configurable bucket set is how two people end up comparing two reports that
  disagree.
- **Age is measured from `dueDate`, falling back to `date` when it is null,** and
  the fallback is named in the column header. `dueDate` is nullable and in
  practice often unset.
- **One block per currency per direction** (R1, R6), each with its own bucket
  totals. A base-currency summary line converts at the as-of rate, labelled and
  display-only, omitting any currency with no rate on file (R9).
- **Rows:** one per party, with per-bucket outstanding; `drillTo` →
  `/invoices?customerId=…&status=unpaid`.
- **Chart:** stacked bar, one segment per bucket.
- **No comparison** — aging is a position at a moment.

### 9.2 Sales and margin (`sales-margin`)

*Permission:* `reports:sales` + `invoices:read`.

One report with a dimension knob rather than four near-identical reports:
`?by=customer|product|category|manufacturer|month`. This is the menu dish with
knobs — a fixed, validated set of dimensions, which is not a builder.

- **Measures, all base:** revenue (R2, net of credit notes), COGS (R3/R4), gross
  margin, margin %, units, document count.
- **Coverage caveat** rendered whenever any line lacks a frozen cost.
- **Comparison** supported — this is a flow, so previous-period and
  previous-year both mean something.
- **Filters:** category, manufacturer, warehouse, customer type.
- **Chart:** grouped bar (revenue vs. margin) for the categorical dimensions;
  line for `by=month`.
- **Drill-down** into `/invoices`, filtered by the row's dimension and the period.

This is the honest version of the old ERP's "profit for third parties" and
"profit and revenue for products" — the same questions, computed from what the
goods actually cost when they left the warehouse.

### 9.3 Stock valuation and dead stock (`inventory-valuation`)

*Permission:* `reports:inventory` + `stock:read`.

Two lenses on one dataset, one report with a `?lens=value|dead` knob, because the
second is only ever read as a follow-up to the first.

- **Value:** `StockLevel.qty × Product.costPriceBase`, in base by construction
  (§20 already removed the mixed-currency bug from `getWarehouseStockSummary`).
  Grouped by warehouse, category or manufacturer. Products with no cost are
  listed separately with their quantity and no value — R3 again: an
  unknown-cost product is not a free one.
- **Dead stock:** on-hand > 0 and no `SALE_OUT` movement within `?idleDays=`
  (default 180, from a small preset list). Columns: quantity, value at risk, days
  since last sale, days since last receipt. Sorted by value descending, which is
  the order anyone would act on it in.
- **No comparison** — a valuation is a position. An as-of date is offered
  instead, resolved by replaying movements back from the current `StockLevel`.
- **Chart:** horizontal top-N bar.
- **Drill-down** into `/products/warehouses/movements?productId=…`.

## 10. Second batch — named, not specified

Built after the engine is proven, each one registry entry plus one query: cash
flow by account and expense breakdown by category (`reports:financial`);
**realized FX gain/loss**, which `architecture.md` §20 stored
`PaymentAllocation.fxGainLossBase` for and explicitly said would be "surfaced in
reporting" — nothing surfaces it today; purchasing analysis (spend by vendor,
landed-cost burden, purchase price variance); and change reports over `AuditLog`,
which is why `docs/spec.md` §3.5 fixed the action vocabulary in advance.

## 11. Prerequisites

Two schema changes land before the first report, plus one deliberate
non-action:

1. **`AppSettings.timezone`** (§4). Without it, period boundaries are decided by
   the container's `TZ`.

2. **`DeliveryLine.unitCostBase`** (`Decimal?`) — the COGS snapshot, written in
   `createDelivery` from the same `unitCostOf` map that already feeds
   `applyMovement`, in the same transaction.

   The value exists today on `StockMovement`, so this is a duplicate — and it is
   the right one. The movement ledger is the *inventory* record, keyed by
   `(sourceType, sourceId, productId, warehouseId)`; asking every margin query to
   reconstruct a line-level cost by joining back through a polymorphic
   `sourceType` makes the most-read number in the module the most fragile query
   in the module. One nullable Decimal on the line turns sales margin into a
   two-table join. It is frozen at write time and never recomputed, so it obeys
   §20's rule rather than bending it.

   **This is the decision most worth overruling if you disagree.** The
   alternative is a `modules/invoices/reports.ts` helper that does the
   reconstruction once, and everything else in this design still stands.

3. **Backfill is not attempted.** Deliveries made before that column exists keep a
   null cost and land in the "uncosted" count of every margin report. The
   information needed to reconstruct them honestly was never stored — the same
   conclusion §20 reached about pre-rework `costPrice`, and the same refusal to
   invent a number that would look authoritative.

## 12. Performance

Every report is an on-the-fly grouped query. No materialized views, no snapshot
tables, no cache. `docs/spec.md` §9 asks when hot reports justify
materialization; the answer this design commits to is **not yet, and here is the
trigger**: when a report on real data exceeds ~2s at p95, that specific report
gets a nightly snapshot table — not the module. Building a snapshot layer before
any report is slow means maintaining a staleness story, an invalidation story and
a rebuild job for a problem nobody has measured.

What *is* done up front is indexing, because it is cheap and because a missing
index is invisible until the table is large: `Invoice(direction, status, date)`,
`InvoiceLine(productId)`, `DeliveryLine(invoiceLineId)`, and
`StockMovement(type, at)` for the dead-stock scan. Each is added alongside the
query that needs it, per the `docs/spec.md` §12 checklist.

## 13. Testing

- **`resolvePeriod`** — table-driven, one case per preset across fiscal-year
  starts 1 and 7, the half-open boundary at both ends, month-length edges
  (Jan 31 → Feb), and both comparison modes. This function is wrong or right for
  the whole module.
- **Correctness rules as properties, one test each:** a draft invoice is absent
  from revenue; a credit note subtracts in its own period; a null cost yields a
  blank margin and increments `uncosted` rather than showing 100%; a party who is
  both customer and vendor appears at full magnitude on both sides of aging; a
  manual adjustment is absent unless the toggle is set; two currencies never land
  in one total.
- **One arithmetic fixture per report,** hand-computed and asserted end to end,
  in the style of §20's worked example and §22's `fxDifferenceBase` of −104.
- **Round trip:** every report's URL → params → `run` → export loader produces
  the same figures as the screen, asserted for one report per family.
- **RBAC:** each report denied without its key, and `guard-pages.test.ts`
  extended over both new route groups.
- **Rendered against real data in both locales,** print sheet included — and this
  phase is where `docs/gaps.md`'s print-pagination entry finally gets its long
  document. A multi-page aging report in `ar` and `en` closes it or proves it
  broken.

## 14. Deferred, deliberately

| Item | Decision |
|---|---|
| Query / pivot builder | **No.** §2. Record it in `docs/spec.md` §10 so it is not re-litigated. |
| P&L, balance sheet, trial balance | **No.** Not buildable single-entry without a chart of accounts. Gross margin + expense summary are the honest equivalents. |
| Saved views (`SavedReport`) | **Deferred, not rejected.** Because every report's whole state lives in the URL, saving one is a row holding a name and a query string — a small table and one button, an afternoon's work. Deferred until someone asks; the URL rule is what keeps the seam open. |
| Scheduled / emailed reports | **Deferred.** Depends on Phase 5's cron and mail. When built, a scheduled report is a saved view plus a recipient — the second reason the saved-view seam matters. |
| Materialized views | **Deferred with a stated trigger.** §12. |
| Configurable aging buckets | **No.** §9.1. |
| Chart library dependency | **No.** §6, with the accepted cost written down. |

## 15. Build order

1. `AppSettings.timezone`, `DeliveryLine.unitCostBase`, indexes, permissions,
   `pnpm db:seed:rbac`.
2. `lib/reports/period.ts` and its tests. Nothing else until these pass.
3. The definition type, the registry, the hub, and `[key]/page.tsx` — rendering
   one trivial report end to end.
4. **Aging**, which exercises per-currency positions and needs no chart engine.
5. The SVG chart components, driven by aging's stacked bar.
6. **Sales margin**, which exercises comparison, coverage caveats and drill-down.
7. **Inventory valuation and dead stock.**
8. The export adapter and the print route, over all three.
9. Verification per the `docs/spec.md` §12 checklist, then a new
   `architecture.md` section and Phase 7 marked done.

Steps 1–3 are the module. Steps 4–7 are the proof that it is one.

## 16. Assumptions, stated

Two questions were open when this was written. Both are answered here by
assumption, and both are cheap to change:

1. **The first batch is the three reports in §9,** in that order. Nothing was
   named as a constant client request that is missing from it. If something is —
   most likely a specific figure the previous ERP printed — it belongs in batch
   one and displaces nothing, because after step 3 every report is additive.
2. **Aging is document-based, not ledger-based** (§9.1). The ledger version —
   FIFO-applying credits against debits to age the remaining balance — is a
   different and more expensive report, and is not built. If obligations that
   never became invoices (opening balances, loans, settlements) need aging too,
   that is a second report, not a change to this one.

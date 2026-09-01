# Reports module — design

> Phase 7 in `docs/spec.md` §11. Status: **design, pre-implementation.**
> `docs/spec.md` §9 deliberately left this unspecified until the platform work
> underneath it existed. It now does.
>
> **Revised 2026-09-01.** The first draft assumed the catalogue was known. It is
> not: the client's stated requirement is the single word *profits*, and the
> working method is show-and-iterate rather than deliver-and-hope. Six decisions
> changed as a result — build order (§15), the cost snapshot's urgency (§11),
> dimensions as an engine concept rather than a per-report `switch` (§3.1),
> saved views promoted into batch one (§3.4), charts (§6.1), and an expense
> summary beside margin (§9.1.4). The correctness rules (§5) are unchanged and
> are still the load-bearing part of this document.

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

The measure of success is that report #7 costs an hour, not a day — and that a
new *slice* of an existing report costs a line.

### 1.1 Designing for an unknown catalogue

The requirement is one word. That changes what "good plumbing" means here: the
module is not only a rendering engine, it is the **instrument by which the
catalogue gets discovered**. Three properties follow, and they are why §3.1,
§3.4 and §15 differ from the first draft.

- **Few reports, many knobs.** A question that arrives as "can I see that by
  supplier instead?" must be answerable by adding a dimension, not a page. Four
  pages that each group the same numbers differently are four chances to
  disagree.
- **Saved views are the requirements document.** When someone saves a view and
  names it *"profit last month by customer"*, they have written the next ticket
  in their own words. Reading that list after a month beats guessing (§3.4).
- **Put the contested number in front of them first.** Margin is the only thing
  the client has said out loud, and the only report whose definition they can
  disagree with. Building the easy report first defers the one piece of
  information the whole phase depends on (§15).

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

§3.1's dimension registry is the deliberate middle position, and the line it
does not cross is stated there: **the menu is written in code; the diner picks
from it and never writes a dish.**

**Not a profit-and-loss statement.** Makhzan is single-entry with no chart of
accounts (`architecture.md` §13). A true P&L or balance sheet is not buildable
from this data and must not be approximated under those names. What *is*
buildable, and is what an importer actually needs, is **gross margin**
(revenue − frozen COGS) with an **expense summary** beside it. Those are the
names used throughout. Nothing in this module is labelled "P&L", "income
statement", "net profit" or "balance sheet", in either language. §9.1.4 states
exactly how far the margin-minus-expenses line may go and how it is labelled.

**Not saved views —** they ship in batch one. See §3.4; the deferral in the
first draft was wrong for the reason §1.1 gives.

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
      compare: compareSchema,
      direction: z.enum(["sale", "purchase"]).default("sale"),
    }),
    dimensions: SALES_DIMENSIONS,     // §3.1 — the knobs
    defaultDimension: "party",
    filters: salesMarginFilters,      // existing FilterDef[]
    async run(params): Promise<ReportResult<SalesMarginRow>> { /* … */ },
    columns: (params) => salesMarginColumns(params),
    chart: (params) => salesMarginChart(params),
    drillTo: (row, params) => `/invoices?${dimensionQuery(row, params)}`,
  }),
  // …
} as const;
```

Seven fields, and no more — three of them optional:

| Field | Obligation |
|---|---|
| `permission` | A `PermissionKey`. Enforced in `run`, and used to hide the entry on the hub. |
| `params` | A Zod schema over the **URL** — the report's entire state. Nothing is held in client state, so every report is a shareable, reproducible link; the export endpoint can rebuild exactly what the screen showed by parsing the same string; and a saved view is that string plus a name (§3.4). |
| `dimensions` | A `DimensionMap` (§3.1), or omitted for a report with one fixed shape. |
| `run` | Returns `ReportResult<Row>` — `{ rows, totals, meta }`. One function, one set of numbers. The screen, the export and the print route all call it; there is never a second query that could disagree. |
| `columns` | The existing `Column<Row>` type from `components/data-table`, so `exportValue` / `exportFormat` already work and `StaticTable` already renders them. |
| `filters` | Optional. The report's own `FilterDef[]` (§3.2), rendered by the same filter bar every list page uses. |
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

### 3.1 Dimensions — the knob, made an engine concept

The first draft gave `sales-margin` a `?by=` parameter handled inside its own
`run`. Every later report that wanted slicing would have re-invented that: its
own enum, its own select, its own label lookup, its own drill-down URL builder,
its own chart-shape decision. Four near-identical implementations, drifting.

A dimension is declared once, as data:

```ts
type Dimension<Row> = {
  key: string;                                  // URL value: "party" | "product" | …
  label: LocalizedLabel;                        // for the selector and column header
  groupBy: string;                              // the column run() groups on
  resolveLabels(ids: string[]): Promise<Map<string, string>>;
  drill(row: Row, params): string;              // filter that reproduces this row
  chart?: ChartKind;                            // overrides the report's default
};
```

The engine reads that map and owns everything around it: the selector in the
parameter bar, the URL round-trip, the grouped column header, the drill-down
link, and the choice of chart shape. `run` receives the resolved `Dimension` and
groups by `dimension.groupBy` — it does not `switch`.

**What this buys.** Adding *profit by supplier*, *by salesperson*, *by
warehouse*, *by week* is one entry in a map. No new page, no new permission, no
new export entry, no new print route, no new test file — and no possibility that
"revenue" means something different on the by-product screen than on the
by-customer screen, because both call the same `run`.

**The line this does not cross.** The dimension list is written in TypeScript by
whoever builds the app, is finite, is validated by the Zod schema, and every
measure is still computed by the module that owns the data under the §5 rules.
Users choose from a menu; they never define a measure, a join or a filter
expression. That is what separates this from the builder §2 rejects — and it is
worth restating whenever someone proposes making the map configurable from the
database. It must not be.

### 3.2 Filters

Reports reuse the existing `FilterDef` types and `parseFilters` from
`components/data-table`, so a report's filter bar is the same component, the same
URL grammar and the same export round-trip that every list page already has.
Nothing new is built here; it is listed because getting it for free is a reason
the URL-is-the-state rule earns its keep.

### 3.3 Compare

Declared per report as `compare: true | false`. When the URL carries
`?compare=previous-period|previous-year`, the engine invokes `run` twice and
attaches a `previous` block to `ReportResult`; the table gains delta columns and
the chart a second series. A report opts out — comparing a stock valuation
against last month's is meaningless, because a valuation is a position, not a
flow (§4).

### 3.4 Saved views — batch one, not "when someone asks"

```prisma
model SavedReportView {
  id        String   @id @default(cuid())
  reportKey String                       // must exist in REPORTS
  name      String
  query     String                       // the URL query string, verbatim
  ownerId   String?                      // null = shared with everyone
  owner     User?    @relation(fields: [ownerId], references: [id], onDelete: Cascade)

  // Discovery instrumentation. Cheap, and the reason this ships early.
  useCount   Int       @default(0)
  lastUsedAt DateTime?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([reportKey])
  @@index([ownerId])
}
```

A name and a query string. Because a report's entire state lives in the URL
(§3), that is genuinely all it is: no serialised filter tree, no versioning
problem, no migration when a report gains a parameter — an old view simply
re-parses under the current Zod schema and any dropped key falls to its default.

It is in batch one for the reason §1.1 gives: **it is how the catalogue gets
discovered.** A saved view named by the person who wanted it is a requirement
stated in their own words, at the moment they wanted it, without a meeting.
`useCount` and `lastUsedAt` separate what they asked for from what they actually
open — the difference between the two is the most useful thing this phase can
learn.

`reportKey` is validated against `REPORTS` on read; a view pointing at a report
that no longer exists is hidden rather than deleted, so removing a report is not
silently destructive. Creating and deleting a view goes through `command()` —
these are writes, unlike the reports themselves (R8).

**Deliberately not built:** sharing rules beyond "mine / everyone", folders,
pinning, per-view permissions. If those turn out to be wanted, the list of saved
views will say so.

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
  `previous-year` is the same window shifted twelve months.

**Prerequisite: `AppSettings.timezone`** (string, default `Africa/Tripoli`).
Period boundaries must be computed in one fixed business timezone, not the
server's. Without it, "this month" is decided by whatever `TZ` the container was
started with, and moving the deployment silently reclassifies every sale near a
month boundary. Small change, and it belongs to the period primitive rather than
to any one report.

## 5. The rules every report obeys

These are the load-bearing part of the module, and are unchanged from the first
draft. Each is encoded once — in the engine or in the owning module's
`reports.ts` — and each has a test.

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
Saved-view creation and deletion are writes and do go through `command()` (§3.4).

**R9 — Never convert at read time to make a total.** The one place a report may
convert live is a clearly-labelled summary line, exactly as the statement of
account does (`architecture.md` §21): computed at read time, printed with its
rate and date, never persisted, never fed back into a stored base column.
`rateOnOrNull` is used there — a currency with no rate on file omits its figure
rather than throwing or defaulting to 1.

## 6. Presentation

`app/(app)/reports/page.tsx` is a hub **generated from the registry**,
permission-filtered — the arrangement `/settings` already uses, so a new report
appears on the hub and in the sidebar from its one registry entry. Saved views
appear on the hub beneath the report they belong to.

`app/(app)/reports/[key]/page.tsx` renders any report: a parameter bar (period
picker, dimension selector, comparison toggle, and the report's own filters via
the existing `FilterDef` types), a chart if the definition offers one,
`StaticTable` with the definition's columns and its `footer` slot for totals, and
a caveat line whenever `meta.coverage` warrants one.

### 6.1 Charts — shadcn/Recharts, reversing the first draft

The first draft hand-rolled four SVG chart shapes and took a dependency on
nothing. That is reversed. Charts come from the shadcn chart component, which
wraps Recharts.

The first draft's three arguments, re-examined:

1. **"Printing a canvas chart is a fight."** True, and irrelevant — Recharts
   emits SVG, not canvas. It prints. This argument was simply wrong about the
   library actually under consideration.
2. **"A client bundle on a page whose data is server-resolved."** True. Recharts
   is client-side, so the chart is a `"use client"` island that hydrates after
   the page. On a reports page, behind a permission, that is an acceptable cost
   and it is written down here so it is not rediscovered as a surprise.
3. **"Every chart library treats RTL as an afterthought."** Partly true, and the
   real cost. shadcn's RTL support (`rtl: true` is already set in
   `components.json`, and `DirectionProvider` is already wired in
   `app/layout.tsx`) works by rewriting *CSS logical properties* — `left-*` to
   `start-*`. Recharts positions marks by computing SVG coordinates, which CSS
   cannot flip. The upstream complaints are open and known: tooltip on the wrong
   side, bar order not reversed, y-axis label placement. They are cosmetic —
   they misplace a label, never a number.

Against that, hand-rolling costs several days, and the first draft accepted **no
tooltips at all** as the price. A reports module whose charts cannot be hovered
to read a value is a worse product than one whose Arabic bar chart reads
left-to-right.

**Decision:** take the dependency. Fix RTL per chart type as it surfaces — axis
`reversed`, tooltip `position`, category order — and keep those fixes in the
shared chart components in `components/reports/`, so each is fixed once and
every report inherits it.

**Shapes:** grouped bar (revenue vs. margin), line (anything by month), stacked
bar (aging buckets), horizontal bar (top-N), and pie.

**Pie is restricted by rule, not by taste.** A pie is legible only when the
slices are parts of one whole and there are few of them. It is offered only for
dimensions with small, bounded cardinality — category, manufacturer, warehouse,
customer type — and never for party or product, where a top-10 horizontal bar is
offered instead. The dimension declares which shape it gets (§3.1); the user does
not pick a chart type from a dropdown, because "profit by 200 customers as a pie"
is a legible-looking illegible chart.

### 6.2 Drill-down is a link, not a modal

`drillTo(row, params)` returns a URL into the *existing* list page with filters
pre-applied. "Which invoices make up this customer's 40,000?" is answered by
`/invoices?customerId=…&dateFrom=…&dateTo=…`, a page that already exists, already
paginates and already exports. No report ever builds its own detail view.

## 7. Export and print

**Export** is one adapter, not one entry per report. `lib/export/registry.ts`
gains a loop that reflects every `REPORTS` entry into an export resource, since a
report already declares `columns`, a localized `title` and a permission — which
is the entire `ExportResource` contract except `sortable`, supplied as an empty
allowlist because a report's row order is decided by its own `run`, not by a URL
sort the user can set. The `party-statement` entry proved the non-list case
works; this generalises it. The export re-parses the same URL and calls the same
`run`, so the file is exactly what the screen showed. Reports are pre-aggregated
and small, so the chunked reader is bypassed; the 50k cap stays as a backstop.

**Print** is `app/(print)/reports/[key]/page.tsx`, one route for all of them,
built on `DocumentSheet` / `DocumentHeader` / `DocumentFooter` and the shared
`.doc-table` class. It is a separate component from the screen view, not a
wrapper: the screen carries theme tokens that print as grey slabs on white paper.
Report tables are the unbounded ones; `docs/gaps.md` already names the count sheet
and the reorder report as the best test the app has for the `.doc-table`
pagination rules, and these are better still. Closing that gap is part of this
phase's verification, not a later cleanup.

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

A saved view inherits its report's permission: it is listed and openable only by
someone who could reach the report directly. A shared view is not a permission
grant.

## 9. First batch

Ordered by what the client has actually asked for, not by what is easiest to
build. See §15.

### 9.1 Sales and margin (`sales-margin`) — built first

*Permission:* `reports:sales` + `invoices:read`.

The report the whole phase exists to produce, and the only one whose definition
the client can disagree with. It goes in front of them first, and what they say
about it decides batch two.

- **Measures, all base:** revenue (R2, net of credit notes), COGS (R3/R4), gross
  margin, margin %, units, document count.
- **Coverage caveat** rendered whenever any line lacks a frozen cost (R3). Early
  on this will be most lines, and that is correct and honest — see §11.3.
- **Comparison** supported: this is a flow, so previous-period and previous-year
  both mean something.
- **Filters:** category, manufacturer, warehouse, customer type.
- **Drill-down** into `/invoices`, filtered by the row's dimension and the period.

#### 9.1.1 Dimensions

`party`, `product`, `category`, `manufacturer`, `month`. Default `party`.

`party` is the third-party grouping the client asked for by that name. The first
draft called it `customer`, which named the same thing less accurately: the model
is one `ThirdParty` carrying `isCustomer` / `isVendor` flags
(`prisma/schema/third-parties.prisma`), and the same row can be both.

#### 9.1.2 The walk-in row is split out

Every counter sale books against the single `isWalkIn` party. Grouped naively by
party, that produces one enormous row labelled with the walk-in party's name,
sitting above every real customer and meaning nothing except "the till".

So `by=party` renders the walk-in party as a **separate line above the table**,
labelled *counter sales*, excluded from the ranked rows and from the top-N chart,
and included in the totals. It is a real number and must not vanish; it is simply
not a customer, and letting it compete with customers makes the ranking useless —
which is the entire point of grouping by party.

#### 9.1.3 Purchase direction

`?direction=purchase` flips the same report to the buy side: spend by vendor, by
product, by month. Margin columns are absent there — you do not earn margin on a
supplier — and the measures become spend, units and document count. One report,
because the grouping, period, comparison, drill-down, export and print are
identical, and duplicating them is how two pages come to disagree.

#### 9.1.4 The expense summary beside it

Gross margin alone will draw the question *"where are my expenses?"*, so the same
period's expenses are shown beside it rather than in a later batch: a compact
breakdown by `ExpenseCategory` (`prisma/schema/banking.prisma`), in base, over
the same resolved period, under the same R5 adjustment rule.

One derived line is permitted, and its wording is fixed here:
**"gross margin less recorded expenses"** — never "net profit", never "profit",
in either language. It carries a permanent note that it counts only expenses
entered into the system, and makes no accrual, depreciation or provision. That is
the honest boundary of what single-entry data supports (§2), and stating it on
the page is what keeps someone from reconciling a tax return against it.

If the client points at that line and calls it their profit, that is a finding
worth having early — and it is an argument for better expense discipline, not for
renaming the line.

### 9.2 Who owes us money (`receivables-aging`)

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

### 9.3 Stock valuation and dead stock (`inventory-valuation`)

*Permission:* `reports:inventory` + `stock:read`.

Two lenses on one dataset, one report with a `?lens=value|dead` knob, because the
second is only ever read as a follow-up to the first.

- **Value:** `StockLevel.qty × Product.costPriceBase`, in base by construction
  (`architecture.md` §20 already removed the mixed-currency bug from
  `getWarehouseStockSummary`). Dimensions: warehouse, category, manufacturer.
  Products with no cost are listed separately with their quantity and no value —
  R3 again: an unknown-cost product is not a free one.
- **Dead stock:** on-hand > 0 and no `SALE_OUT` movement within `?idleDays=`
  (default 180, from a small preset list). Columns: quantity, value at risk, days
  since last sale, days since last receipt. Sorted by value descending, which is
  the order anyone would act on it in.
- **No comparison** — a valuation is a position. An as-of date is offered
  instead, resolved by replaying movements back from the current `StockLevel`.
- **Chart:** horizontal top-N bar; pie when grouped by warehouse or category.
- **Drill-down** into `/products/warehouses/movements?productId=…`.

## 10. Second batch — named, not specified

Deliberately left thin, because §3.4 is expected to rewrite this list. What is
already known to be worth building, each one registry entry plus one query: cash
flow by account and a fuller expense analysis (`reports:financial`); **realized
FX gain/loss**, which `architecture.md` §20 stored `PaymentAllocation.fxGainLossBase`
for and explicitly said would be "surfaced in reporting" — nothing surfaces it
today; purchasing analysis beyond §9.1.3 (landed-cost burden, purchase price
variance); and change reports over `AuditLog`, which is why `docs/spec.md` §3.5
fixed the action vocabulary in advance.

Before any of these is scheduled, read the saved-view list.

## 11. Prerequisites

### 11.1 `DeliveryLine.unitCostBase` — ships immediately, ahead of everything

`Decimal?` on `DeliveryLine`, written in `createDelivery` from the same
`unitCostOf` map that already feeds `applyMovement`, in the same transaction.

**This is the most time-sensitive line in this document, and it is not blocked on
any report.** §11.3 refuses to backfill, for good reason — so every delivery that
happens before this column exists is permanently uncosted, and lands in the
`uncosted` count of every margin report ever run over that period. The blind
window is exactly as long as this change is delayed. It should land on its own,
immediately, whether or not the rest of the phase proceeds on schedule.

The value exists today on `StockMovement`, so this is a duplicate — and it is the
right one. The movement ledger is the *inventory* record, keyed by
`(sourceType, sourceId, productId, warehouseId)`; asking every margin query to
reconstruct a line-level cost by joining back through a polymorphic `sourceType`
makes the most-read number in the module the most fragile query in the module.
One nullable Decimal on the line turns sales margin into a two-table join. It is
frozen at write time and never recomputed, so it obeys `architecture.md` §20's
rule rather than bending it.

**This is the decision most worth overruling if you disagree.** The alternative is
a `modules/invoices/reports.ts` helper that does the reconstruction once, and
everything else in this design still stands. But the urgency above applies either
way: if the reconstruction route is chosen, it must be *proven* to work before
the deliveries pile up, because discovering it cannot be done leaves the same
hole with none of the warning.

### 11.2 `AppSettings.timezone`

String, default `Africa/Tripoli` (§4). Without it, period boundaries are decided
by the container's `TZ`.

### 11.3 Backfill is not attempted

Deliveries made before §11.1 exists keep a null cost and land in the "uncosted"
count of every margin report. The information needed to reconstruct them honestly
was never stored — the same conclusion `architecture.md` §20 reached about
pre-rework `costPrice`, and the same refusal to invent a number that would look
authoritative.

**Say this out loud to the client on day one.** The first margin report they see
will carry a large *"margin computed on 40 of 431 lines"* caveat, and that caveat
will shrink weekly as newly-costed deliveries accumulate. Explained in advance it
is a system working correctly; discovered in a meeting it looks broken.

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
- **Dimensions:** every dimension of every report is exercised — grouped,
  labelled and drilled — by a table-driven sweep over the `DimensionMap`, so
  adding a dimension cannot ship without its drill-down URL being asserted. Plus:
  the walk-in party never appears among ranked `by=party` rows, and is present in
  the totals (§9.1.2).
- **One arithmetic fixture per report,** hand-computed and asserted end to end,
  in the style of `architecture.md` §20's worked example and §22's
  `fxDifferenceBase` of −104.
- **Round trip:** every report's URL → params → `run` → export loader produces
  the same figures as the screen, asserted for one report per family. A saved
  view's stored query string re-parses to the same params it was created from,
  including after a parameter is added to that report's schema.
- **RBAC:** each report denied without its key, saved views invisible without the
  parent report's key, and `guard-pages.test.ts` extended over both new route
  groups.
- **Rendered against real data in both locales,** print sheet included — and this
  phase is where `docs/gaps.md`'s print-pagination entry finally gets its long
  document. A multi-page aging report in `ar` and `en` closes it or proves it
  broken.

## 14. Deferred, deliberately

| Item | Decision |
|---|---|
| Query / pivot builder | **No.** §2. The dimension registry (§3.1) is the sanctioned middle ground; making it database-configurable turns it into the thing §2 rejects. Record in `docs/spec.md` §10 so it is not re-litigated. |
| P&L, balance sheet, trial balance, "net profit" | **No.** Not buildable single-entry without a chart of accounts. Gross margin plus an expense summary (§9.1.4) is the honest equivalent, under that name. |
| Saved views | **Built, batch one.** §3.4. Reversed from the first draft. |
| Saved-view folders, pinning, per-view permissions | **Deferred.** Mine/everyone is the whole sharing model until the saved-view list argues otherwise. |
| Scheduled / emailed reports | **Deferred.** Depends on Phase 5's cron and mail. A scheduled report is a saved view plus a recipient, which is now a small addition rather than a prerequisite. |
| Materialized views | **Deferred with a stated trigger.** §12. |
| Configurable aging buckets | **No.** §9.2. |
| User-selectable chart type | **No.** §6.1 — the dimension decides the shape. |
| Chart library dependency | **Taken**, reversing the first draft, with the RTL cost written down. §6.1. |

## 15. Build order

**Step 0 runs now, independently of everything below.**

0. **`DeliveryLine.unitCostBase`** (§11.1). Not blocked on the reports module and
   should not wait for it. Every day of delay is a permanent hole.
1. `AppSettings.timezone`, indexes, permissions, `pnpm db:seed:rbac`.
2. `lib/reports/period.ts` and its tests. Nothing else until these pass.
3. The definition type, the dimension registry, `REPORTS`, the hub, and
   `[key]/page.tsx` — rendering one trivial report end to end.
4. `SavedReportView` and the save / open / delete affordance (§3.4).
5. **Sales and margin** (§9.1), with dimensions, comparison, coverage caveat,
   walk-in split, purchase direction and the expense summary. **Put this in front
   of the client and watch.**
6. The shadcn chart components (§6.1), driven by sales-margin's grouped bar and
   line.
7. **Aging** (§9.2), which exercises per-currency positions and the stacked bar.
8. **Stock valuation and dead stock** (§9.3).
9. The export adapter and the print route, over all three.
10. Verification per the `docs/spec.md` §12 checklist, then a new
    `architecture.md` section and Phase 7 marked done.

Steps 1–4 are the module. Steps 5–8 are the proof that it is one. Step 5 is also
the point at which this document stops guessing what the client wants, which is
why the batch-two list (§10) is not committed to before it.

## 15.1 What was built, and where it departed from this document

Implemented 2026-09-01, in the order above. Four departures, each for a reason
found while building rather than while designing:

1. **`category` is not a dimension.** A product belongs to many categories
   (`ProductCategoryOnProduct` is many-to-many), so grouping by it would count
   one sale under each and the rows would not add up to the footer. A report
   whose rows disagree with its own total is worse than a missing dimension. It
   needs a decision about which category is the *reporting* one — not a join —
   and is one entry in `GROUPINGS` plus one in the registry once that decision
   is made. `manufacturer` covers the same question for the brands an importer
   actually sorts by.

2. **The catalogue is split in two.** `modules/reports/catalogue.ts` holds
   metadata and is client-safe; `modules/reports/registry.ts` attaches the
   `run` functions and is `server-only`. Necessary rather than tidy: the
   sidebar and topbar are Client Components and reach the catalogue through
   `lib/navigation`, so a single object importing a `server-only` service drags
   Prisma into the topbar and fails the production build. `RUNNERS` is keyed by
   `ReportKey`, so TypeScript refuses a missing or extra runner, and a test
   catches what types cannot see — a runner wired to the wrong report.

3. **`previous-period` shifts by calendar unit when the window is
   month-aligned**, and by civil days otherwise (§4). Counting 30 days back
   from 1 September gives 2–31 August: a window that silently drops a day of
   trading, so the two figures differ by something invisible in the output.
   Every month, quarter and year preset takes the calendar path.

4. **Report-specific knobs are declared, not hand-built.** `ReportControl` is
   the general form of what `?direction=` and `?side=` were going to be — a URL
   parameter with a finite, code-written option set that the shared parameter
   bar renders. Same line as §3.1: the options are written in TypeScript and
   the reader picks from them.

**Verification.** 1,525 tests pass, `tsc --noEmit` is clean over application
code, and `next build` succeeds with `/reports`, `/reports/[key]` and
`/reports/[key]/print`.

**Not yet done, and deliberately named rather than quietly skipped:**

- **The print sheet has not been rendered against a long, real dataset in both
  locales.** `docs/gaps.md`'s print-pagination entry therefore stays open. The
  component and its markup tests exist; what is missing is a multi-page aging
  report in `ar` and `en` on real data, which is the thing that actually closes
  that gap.
- **No screen has been opened in a browser.** Everything is verified by tests,
  type-checking and a production build.
- Second-batch reports (§10) — as designed, they wait on the saved-view list.

## 16. Assumptions, stated

1. **"Profits" means gross margin, with expenses shown beside it and one
   labelled derived line** (§9.1.4). This is an assumption about a word the
   client has used and not defined. Step 5 exists to test it. If they mean
   something else, the fix is almost certainly a dimension, a filter or a column
   — not a new architecture.
2. **The catalogue beyond §9 is unknown and is expected to be discovered,** not
   designed. §3.4 is the instrument; §10 is a placeholder that the saved-view
   list is expected to overwrite.
3. **Aging is document-based, not ledger-based** (§9.2). The ledger version —
   FIFO-applying credits against debits to age the remaining balance — is a
   different and more expensive report, and is not built. If obligations that
   never became invoices (opening balances, loans, settlements) need aging too,
   that is a second report, not a change to this one.

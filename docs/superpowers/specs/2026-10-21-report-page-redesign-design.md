# Report page redesign

**Date:** 2026-10-21
**Status:** Approved layout (mockup "A · Top bar + tabs"), spec awaiting review
**Mockup:** https://claude.ai/artifact/SQCz8QjuxDh5xtjtjyDGeZ

## Why

The client and the developer find the Sales & margin page hard to read:

- The profit help icon is hard to see.
- "Group by" offers Day / Week / Month right beside a Period picker that also
  offers days, weeks and months, so the two look like the same control twice.
- The table is a plain static table. It has none of the search, filters,
  column picker or export-what-you-see that every other list in the app has.
- There is no way to narrow the report to one customer, product, brand, car,
  payment state, or to counter sales.
- The page opens with two buttons, then saved views, then a large box of
  button groups, then the figures. The figures, which are why anyone opens the
  page, come last.

## Scope

The shared report page (`app/(app)/reports/[key]/page.tsx`) and its parts, so
all three reports get the new layout: Sales & margin, Receivables aging and
Inventory valuation. New filters are added to Sales & margin only. Aging and
Inventory get the new chrome and the shared data table, and keep their current
controls.

Out of scope: new reports, a chart redesign, anything statement-related, the
print sheet's layout (it follows the new filters but is not redesigned).

## Layout (top to bottom)

1. **Header.** Title, then the help icon, then on the far side *Saved views ▾*
   and *Print*.
   - The help icon is a filled amber circle with "!" (the `warning` token), so
     it reads as a call to look rather than as decoration. Its text is the
     existing `profitHelp`. Any report may declare `help`; only Sales & margin
     does today.
   - The subtitle line shows the period label, the base currency and the
     document count.
2. **Control bar.** One wrapping row:
   - *Period ▾*: a dropdown grouped as Days (Today, Yesterday), Weeks (This
     week, Last week, Last 7 days), Months & years (This month, Last month,
     This quarter, This year, Fiscal year to date, Last 12 months) and Other
     (Custom range…, which opens the two date fields inside the menu).
   - *Compare ▾*: Off / Previous period / Same period last year. Only on
     reports that allow comparison.
   - The report's own controls, e.g. Sales | Purchases. A control with up to
     three options is a segmented switch; more options make it a dropdown
     (Aging's currency list).
   - Aging and Inventory have no period or compare, so their bar holds only
     their controls.
3. **Cards (KPIs).** Sales & margin shows:
   - Sales
   - Cost of goods
   - Gross profit, with margin % underneath
   - Expenses and Profit after expenses, only for people with
     `expenses:manage`. The separate expense panel at the bottom goes away.
   - With Compare on, each card shows its change underneath.
   - Aging and Inventory show their headline totals as cards, the way the
     summary strip does today.
   - The coverage note ("margin computed on 412 of 431 lines") sits directly
     under the cards.
4. **Tabs.** One tab per view (today's "dimensions"). Sales & margin has
   Invoices · Customers (Vendors on the purchase side) · Products · Brands ·
   Over time. A report with one view shows no tabs.
5. **Chart.** Above the table on every tab except Invoices, with the same
   chart kinds as today. On the Customers tab the counter (walk-in) customer is
   left out of the chart's top 10; see "Counter sales" below.
6. **Table.** The shared `DataTable`, the same one invoices and products use:
   - Search box, filter chips, Columns menu, Export, sortable headers and
     pages (50 rows by default).
   - The totals row covers the whole filtered set, not just the current page.
   - The first column links where it does today: the invoice itself on the
     Invoices tab, the filtered invoice list on the others.

### "Over time" replaces Day / Week / Month

There is one *Over time* tab (`?by=time`). Its bucket size is a small switch
in the table toolbar: **Auto · Day · Week · Month** (`?grain=`).

Auto picks the bucket from the period's length:

| Period length | Bucket |
|---|---|
| up to 31 days | day |
| up to 190 days | week |
| longer | month |

Old links and saved views using `by=day`, `by=week` or `by=month` keep working:
the engine reads them as `by=time` with that grain.

## Filters (Sales & margin)

| Filter | URL | Type | Applies to |
|---|---|---|---|
| Customer / Vendor | `party` | multi-select | the document's party |
| Product | `product` | multi-select | lines |
| Brand | `brand` | multi-select | lines (product's manufacturer) |
| Car | `car` | multi-select | lines (product's car name) |
| Payment status | `paid` | multi-select: Unpaid, Partly paid, Paid | the invoice |
| Counter / named | `counter` | select: Counter only, Named only | the document's party (sale side only) |

Rules:

- **Filters run in the report's SQL, not on the table.** The cards, chart,
  table, totals, export and print all agree with each other.
- **Product, brand and car filter LINES.** With Brand = Bosch, an invoice row
  shows only that invoice's Bosch lines: "how much Bosch did we sell, at what
  profit". Invoices with no matching line drop out.
- **A return follows the payment status of the invoice it returns against.**
  A credit note has no paid / unpaid state of its own in this sense.
- **Options come from the period's own data.** Only parties, products, brands
  and cars that appear in the period (with the side and the other filters
  ignored) are offered. The lists stay short and every option returns
  something.
- **Long option lists get a search box.** A multi-select filter menu with more
  than 8 options shows one at its top. This is done in the shared filter
  component, so every table in the app gains it (this also starts on #11).

## Search, sort, pages and export

- Rows are computed per request by the report's single query, then searched,
  sorted and paged in memory on the server. A period's row count is small: one
  row per document at most.
- **Search** matches the row label. That is the invoice number, party,
  product ref or name, or brand, plus the party on the Invoices tab.
- **Sort** works on every column. The default per tab stays as today: newest
  first for Invoices, biggest first for rankings, by date for Over time.
- **Columns menu** uses the same `?hide=` param as every other table. **Export**
  downloads the same query, so it gets the current tab, filters and search,
  and only the visible columns.
- **Print** follows the same query too, filters included.

## Saved views

The bar of saved-view chips becomes the *Saved views ▾* dropdown. It lists the
views, has "Save current view…" at the bottom, and a delete button per view.
What it stores does not change: a name and a query string.

## Counter sales

Today the walk-in customer is pulled out of the customer ranking into a box
above the table. In the new layout:

- On the **Customers** tab it is a normal table row, marked with a "Counter"
  badge and pinned to the top. It is left out of the chart's top 10, which is
  where it used to drown out real customers.
- The *Counter / named* filter is how you see counter sales alone, or without
  them.

## Engine changes (for whoever implements this)

- `ReportMetaDef` gains:
  - `help?`: help text, rendered as the amber icon.
  - `filters` as a function of the run's data rather than a static list, so
    options can come from the period. Build it from a `filterOptions` step in
    the server-side registry, keeping the catalogue client-safe.
  - `kpis?`: which measures become cards, with the expense pair added by the
    page.
  - `search?(row)`: the text a row is searched by.
- The `time` dimension with `grain`, and the mapping from the old keys.
- The report page renders `DataTable` instead of `StaticTable`. Rows go through
  a small in-memory list helper (search → sort → page), the same shape as
  `modules/invoices/line-list.ts`.
- The export route's `report-<key>` resources honour `hide`, `q` and the new
  filters.
- `runSalesMargin` takes the filters into its `base` CTE's WHERE clause. They
  must be whitelisted and parameterised, never interpolated.

## Testing

- Unit tests:
  - The grain auto rule and the old-key mapping.
  - Each filter's SQL against a seeded DB, including that line-level filters
    narrow both revenue and cost.
  - A return follows its invoice's payment status.
  - Totals and cards agree with the table under every filter.
- In-memory list helper: search, sort and paging, with totals over the whole
  filtered set.
- Export with `hide` and filters returns only those columns and rows.
- Render tests for the new bar, tabs and amber help icon. Existing report
  tests are updated for `by=time`.
- A manual check against the prod copy (October) before calling it done.

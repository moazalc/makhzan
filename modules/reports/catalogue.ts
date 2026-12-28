import { z } from "zod";
import { MEASURE_CURRENCY } from "@/lib/currencies";
import { ArrowLeftRight, Boxes, Clock, TrendingUp } from "lucide-react";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { defineReport, drillDateRange } from "./engine";
import type { AnyReportMeta, CompiledMeta } from "./types";
import { CURRENCIES } from "@/lib/currencies";
// TYPE-ONLY: modules/invoices/reports.ts is `server-only`, and this file ends
// up in the client bundle through lib/navigation. A value import here would
// drag Prisma into the topbar.
import type { SalesMarginExtra, SalesMarginRow } from "@/modules/invoices/reports";
import { salesMarginColumns } from "@/modules/invoices/sales-margin-columns";
import { summarizeSalesMargin } from "@/modules/invoices/sales-margin-summary";
import { GRAINS, resolveGrain } from "./time-grain";
import { summarizeAging, summarizeInventory } from "./summaries";
import { invoiceHref } from "@/modules/invoices/href";
import type { AgingExtra, AgingRow } from "@/modules/invoices/aging-report";
import { agingColumns } from "@/modules/invoices/aging-columns";
import type { InventoryExtra, InventoryRow } from "@/modules/warehouses/reports";
import { inventoryColumns } from "@/modules/warehouses/inventory-columns";
import type { ExchangeRow } from "@/modules/books/exchange-report";
import { exchangeColumns } from "@/modules/books/exchange-columns";

// ---------------------------------------------------------------------------
// The report catalogue — the single place that says which reports exist.
//
// CLIENT-SAFE, and that is a hard constraint rather than a nicety: the sidebar
// and the topbar are Client Components and reach this through lib/navigation.
// So a report's `run` — the only server-only half of it — is NOT here. It is
// attached in ./registry.ts, and a test asserts the two halves name exactly the
// same reports, so the split cannot become drift.
//
// The same relationship lib/rbac/permissions.ts has with the Permission table
// and lib/export/registry.ts has with the export routes: this map is
// authoritative, and the hub, the sidebar, the [key] route, the export adapter
// and the print route are all generated from it. A new report is one entry
// here; it can never appear in one of those places and not the others.
//
// Each report's `run` lives in the module that OWNS the data — invoices,
// warehouses, banking — and is imported. modules/reports/ owns the engine, and
// must never become a second place where invoice semantics are decided.
// ---------------------------------------------------------------------------

const t = { en: en.reports, ar: ar.reports };

const label = <K extends keyof typeof en.reports.salesMargin>(key: K) => ({
  en: en.reports.salesMargin[key] as string,
  ar: ar.reports.salesMargin[key] as string,
});

const agingLabel = <K extends keyof typeof en.reports.aging>(key: K) => ({
  en: en.reports.aging[key] as string,
  ar: ar.reports.aging[key] as string,
});

const stockLabel = <K extends keyof typeof en.reports.inventory>(key: K) => ({
  en: en.reports.inventory[key] as string,
  ar: ar.reports.inventory[key] as string,
});

/**
 * A time bucket's id ("2026-05", or a day / week start "2026-05-03") as
 * list-page dates; null for anything that is not a bucket, such as the totals row.
 */
function bucketRange(key: "day" | "week" | "month", id: string) {
  if (!(key === "month" ? /^\d{4}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/).test(id)) return null;
  if (key === "day") return { dateFrom: id, dateTo: id };
  const start = new Date(`${key === "month" ? `${id}-01` : id}T00:00:00Z`);
  const end = new Date(start);
  if (key === "week") end.setUTCDate(end.getUTCDate() + 6);
  else end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { dateFrom: start.toISOString().slice(0, 10), dateTo: end.toISOString().slice(0, 10) };
}

export const CATALOGUE = {
  "sales-margin": defineReport<SalesMarginRow, SalesMarginExtra>({
    key: "sales-margin",
    permission: "reports:sales",
    // Reads invoice data, so it also demands the invoices module's own :read.
    // A reports grant can never widen what someone can already see.
    extraPermissions: ["invoices:read"],
    title: label("title"),
    description: label("description"),
    section: label("section"),
    icon: TrendingUp,
    // A flow, so previous-period and previous-year both mean something.
    compare: true,
    dimensions: [
      {
        // Each sale with its own profit — the question the report is opened
        // for most. A list, so no chart, and nothing to compare row by row.
        key: "invoice",
        label: { en: "Invoices", ar: "الفواتير" },
        chart: "none",
        compareRows: false,
      },
      {
        key: "party",
        label: { en: "Customers", ar: "الزبائن" },
        chart: "grouped-bar",
        chartTopN: 10,
      },
      {
        key: "product",
        label: { en: "Products", ar: "الأصناف" },
        chart: "horizontal-bar",
        chartTopN: 10,
      },
      {
        key: "manufacturer",
        label: { en: "Brands", ar: "الماركات" },
        chart: "pie",
      },
      {
        // Day, week or month by `?grain=` — see time-grain.ts. Last period's
        // buckets are other dates, so no row has a counterpart to compare.
        key: "time",
        label: { en: "Over time", ar: "عبر الزمن" },
        chart: "line",
        compareRows: false,
      },
    ],
    defaultDimension: "invoice",
    controls: [
      {
        key: "direction",
        label: { en: t.en.salesMargin.direction.label, ar: t.ar.salesMargin.direction.label },
        options: [
          {
            value: "sale",
            label: { en: t.en.salesMargin.direction.sale, ar: t.ar.salesMargin.direction.sale },
          },
          {
            value: "purchase",
            label: {
              en: t.en.salesMargin.direction.purchase,
              ar: t.ar.salesMargin.direction.purchase,
            },
          },
        ],
      },
    ],
    extras: z.object({
      // The mirror question, on the same machinery: spend by vendor. One report,
      // because the grouping, period, comparison, drill-down, export and print
      // are identical, and duplicating them is how two pages come to disagree.
      direction: z.enum(["sale", "purchase"]).catch("sale").default("sale"),
      // The "Over time" tab's bucket size; "auto" follows the period's length.
      grain: z.enum(GRAINS).catch("auto").default("auto"),
    }),
    help: (params) =>
      params.extra.direction === "purchase"
        ? null
        : (["title", "issued", "cost", "returns", "dash"] as const).map((k) => ({
            en: en.reports.salesMargin.profitHelp[k],
            ar: ar.reports.salesMargin.profitHelp[k],
          })),
    dimensionLabel: (dimension, params) =>
      dimension.key === "party" && params.extra.direction === "purchase"
        ? { en: "Vendors", ar: "المورّدون" }
        : dimension.label,
    searchText: (row) => [row.label, row.document?.party, row.document?.credits].filter(Boolean).join(" "),
    summarize: summarizeSalesMargin,
    // The till is one enormous "customer"; in a top-10 chart it drowns everyone.
    inChart: (row) => !row.counter,
    kpis: (params) =>
      params.extra.direction === "purchase" ? ["revenueMain", "quantity"] : ["revenueMain", "cogsMain", "marginMain"],
    kpiNote: (id, totals) =>
      id === "marginMain" && totals.marginPctMain !== null ? `${totals.marginPctMain}%` : null,
    columns: (params) => salesMarginColumns(params, params.measureCurrency),
    rowId: (row) => row.id,
    rowLabel: (row) => row.label,
    chartSeries: (params) =>
      params.extra.direction === "purchase"
        ? [
            {
              id: "revenueMain",
              label: { en: t.en.salesMargin.columns.spend, ar: t.ar.salesMargin.columns.spend },
              value: (row: SalesMarginRow) => (row.revenueMain === null ? Number.NaN : Number(row.revenueMain)),
            },
          ]
        : [
            {
              id: "revenueMain",
              label: { en: t.en.salesMargin.columns.revenue, ar: t.ar.salesMargin.columns.revenue },
              // Unknown (no dollar rate) plots as a gap, like a blank margin.
              value: (row: SalesMarginRow) => (row.revenueMain === null ? Number.NaN : Number(row.revenueMain)),
            },
            {
              id: "marginMain",
              label: { en: t.en.salesMargin.columns.margin, ar: t.ar.salesMargin.columns.margin },
              // A blank margin plots as nothing rather than as zero: a bar at
              // the baseline reads as "we made nothing", which is a different
              // and wrong claim from "we do not know".
              value: (row: SalesMarginRow) =>
                row.marginMain === null ? Number.NaN : Number(row.marginMain),
            },
          ],
    /**
     * Into the invoice list that already exists, filtered to this row and this
     * period. Never a detail view of its own — /invoices already paginates,
     * already exports and already knows how to render an invoice.
     */
    drillTo: (row, params) => {
      const key = params.dimension?.key;
      const direction = params.extra.direction === "purchase" ? "PURCHASE" : "SALE";
      if (key === "invoice") return row.id ? invoiceHref(direction, row.id) : null;
      const period = drillDateRange(params);
      const search = new URLSearchParams(period);
      if (key === "time") {
        // The row IS a period: its own dates, clipped to the report's window so
        // a week straddling the window's edge lists no invoice the row left out.
        const bucket = bucketRange(resolveGrain(params.extra.grain, params.period), row.id);
        if (!bucket) return null;
        search.set("dateFrom", bucket.dateFrom > period.dateFrom ? bucket.dateFrom : period.dateFrom);
        search.set("dateTo", bucket.dateTo < period.dateTo ? bucket.dateTo : period.dateTo);
      } else if (key === "party") search.set("customerId", row.id);
      else if (key === "product") search.set("productId", row.id);
      else return null;
      return params.extra.direction === "purchase"
        ? `/invoices/purchases?${search}`
        : `/invoices?${search}`;
    },
  }),

  "exchange-gain-loss": defineReport<ExchangeRow, Record<string, never>>({
    key: "exchange-gain-loss",
    permission: "reports:sales",
    extraPermissions: ["banking:read"],
    title: { en: t.en.exchange.title, ar: t.ar.exchange.title },
    description: { en: t.en.exchange.description, ar: t.ar.exchange.description },
    section: label("section"),
    icon: ArrowLeftRight,
    compare: true,
    // Movements, one row each: nothing to compare row by row, or to chart.
    dimensions: [
      { key: "movement", label: { en: "Movements", ar: "الحركات" }, chart: "none", compareRows: false },
    ],
    defaultDimension: "movement",
    columns: (params) => exchangeColumns(params.measureCurrency),
    rowId: (row) => row.id,
    rowLabel: (row) => row.label,
    searchText: (row) => row.label,
    kpis: () => ["gain"],
    drillTo: (row) => row.href,
  }),

  "receivables-aging": defineReport<AgingRow, AgingExtra>({
    key: "receivables-aging",
    permission: "reports:receivables",
    extraPermissions: ["invoices:read"],
    title: agingLabel("title"),
    description: agingLabel("description"),
    section: agingLabel("section"),
    icon: Clock,
    // A POSITION, not a flow. Comparing what is outstanding today against what
    // was outstanding last month compares two snapshots and reads as a change
    // that never happened — so the engine drops the parameter entirely.
    compare: false,
    // No dimensions: aging is one shape. Party is the only grouping that means
    // anything, because the report exists to be worked through party by party.
    controls: [
      {
        key: "side",
        label: { en: t.en.aging.side.label, ar: t.ar.aging.side.label },
        options: [
          {
            value: "receivable",
            label: { en: t.en.aging.side.receivable, ar: t.ar.aging.side.receivable },
          },
          {
            value: "payable",
            label: { en: t.en.aging.side.payable, ar: t.ar.aging.side.payable },
          },
        ],
      },
      {
        key: "currency",
        label: { en: t.en.aging.currency.label, ar: t.ar.aging.currency.label },
        // One currency at a time, chosen rather than summed. The screen names
        // the others that have a balance so the reader knows what they are not
        // looking at.
        options: CURRENCIES.map((currency) => ({
          value: currency.code,
          label: { en: currency.code, ar: currency.code },
        })),
      },
    ],
    extras: z.object({
      side: z.enum(["receivable", "payable"]).catch("receivable").default("receivable"),
      // A position keeps its currency (R1), so ONE is reported at a time and
      // the reader is told which others have a balance. Summing dinars and
      // dollars into a single "outstanding" is the bug this prevents.
      currency: z.string().catch(MEASURE_CURRENCY).default(MEASURE_CURRENCY),
    }),
    columns: agingColumns,
    rowId: (row) => row.id,
    rowLabel: (row) => row.label,
    searchText: (row) => row.label,
    summarize: summarizeAging,
    chartSeries: () => [
      { id: "current", label: { en: "Not due", ar: "غير مستحق" }, value: (r: AgingRow) => Number(r.current) },
      { id: "d1to30", label: { en: "1–30", ar: "١–٣٠" }, value: (r: AgingRow) => Number(r.d1to30) },
      { id: "d31to60", label: { en: "31–60", ar: "٣١–٦٠" }, value: (r: AgingRow) => Number(r.d31to60) },
      { id: "d61to90", label: { en: "61–90", ar: "٦١–٩٠" }, value: (r: AgingRow) => Number(r.d61to90) },
      { id: "d90plus", label: { en: "90+", ar: "٩٠+" }, value: (r: AgingRow) => Number(r.d90plus) },
    ],
    drillTo: (row, params) =>
      params.extra.side === "payable"
        ? `/invoices/purchases?customerId=${row.id}&status=unpaid`
        : `/invoices?customerId=${row.id}&status=unpaid`,
  }),

  "inventory-valuation": defineReport<InventoryRow, InventoryExtra>({
    key: "inventory-valuation",
    permission: "reports:inventory",
    extraPermissions: ["stock:read"],
    title: stockLabel("title"),
    description: stockLabel("description"),
    section: stockLabel("section"),
    icon: Boxes,
    // A valuation is a POSITION. Comparing it against last month's compares two
    // snapshots and reads as a movement that never happened.
    compare: false,
    dimensions: [
      { key: "warehouse", label: { en: "Warehouse", ar: "المخزن" }, chart: "pie" },
      {
        key: "product",
        label: { en: "Product", ar: "الصنف" },
        chart: "horizontal-bar",
        chartTopN: 10,
      },
      { key: "manufacturer", label: { en: "Brand", ar: "الماركة" }, chart: "pie" },
    ],
    defaultDimension: "warehouse",
    controls: [
      {
        key: "lens",
        label: { en: t.en.inventory.lens.label, ar: t.ar.inventory.lens.label },
        options: [
          { value: "value", label: { en: t.en.inventory.lens.value, ar: t.ar.inventory.lens.value } },
          { value: "dead", label: { en: t.en.inventory.lens.dead, ar: t.ar.inventory.lens.dead } },
        ],
      },
      {
        key: "idleDays",
        label: { en: t.en.inventory.idleDays.label, ar: t.ar.inventory.idleDays.label },
        // A short preset list rather than a free number: the point of the
        // report is that two people asking "what is not moving" get the same
        // answer, and an arbitrary threshold each is how they stop.
        options: [
          { value: "90", label: { en: "90 days", ar: "٩٠ يوماً" } },
          { value: "180", label: { en: "180 days", ar: "١٨٠ يوماً" } },
          { value: "365", label: { en: "1 year", ar: "سنة" } },
        ],
      },
    ],
    extras: z.object({
      lens: z.enum(["value", "dead"]).catch("value").default("value"),
      idleDays: z.coerce.number().int().min(1).max(3650).catch(180).default(180),
    }),
    columns: (params) => inventoryColumns(params, params.measureCurrency),
    rowId: (row) => row.id,
    rowLabel: (row) => row.label,
    searchText: (row) => row.label,
    summarize: summarizeInventory,
    chartSeries: () => [
      {
        id: "valueMain",
        label: { en: t.en.inventory.columns.value, ar: t.ar.inventory.columns.value },
        value: (row: InventoryRow) =>
          // Unknown value plots as a gap, not a zero-height bar: "nobody has
          // costed this shelf" is not "this shelf is worth nothing".
          row.valueMain === null ? Number.NaN : Number(row.valueMain),
      },
    ],
    drillTo: (row, params) =>
      params.dimension?.key === "product"
        ? `/products/warehouses/movements?productId=${row.id}`
        : null,
  }),
} as const;

export type ReportKey = keyof typeof CATALOGUE;

const ALL = Object.values(CATALOGUE) as unknown as AnyReportMeta[];

export function getReportMeta(key: string): AnyReportMeta | null {
  return ALL.find((report) => report.key === key) ?? null;
}

/**
 * The reports a viewer may actually open.
 *
 * Filters on EVERY permission a report needs, not just its `reports:` key, so
 * the hub never advertises a report whose page would then deny the viewer.
 */
export function visibleReports(can: (key: string) => boolean): AnyReportMeta[] {
  return ALL.filter((report) => report.permissions.every((key) => can(key)));
}

export const allReports = (): AnyReportMeta[] => ALL;

export type { CompiledMeta };

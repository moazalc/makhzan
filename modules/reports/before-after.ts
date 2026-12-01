import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { MEASURE_CURRENCY, rateRowOn } from "@/lib/fx";
import {
  parsePeriodParams,
  periodQuery,
  resolvePeriod,
  type PeriodSettings,
  type ResolvedPeriod,
} from "@/lib/reports/period";
import { getSettings } from "@/modules/settings/service";
import { runSalesMargin, type SalesMarginRow } from "@/modules/invoices/reports";
import { salesMarginParams } from "@/modules/invoices/sales-pulse";
import { runExpenseSummary } from "@/modules/banking/reports";
import { runInventory, type InventoryExtra } from "@/modules/warehouses/reports";
import type { ReportParams } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// The switch to dollars, before and after (Phase 1d).
//
// A one-off for the client: the old dinar figures beside the new dollar ones,
// printed before go-live. NOT a report of its own and NOT a second query —
// both columns are read off the same `runSalesMargin`, `runExpenseSummary` and
// `runInventory` calls the reports make, which already carry the dinar figure
// beside the dollar one. A page that worked out its own "before" would be a
// second definition of margin, and the client would be comparing two queries
// rather than two measures.
//
// Unknown stays unknown: a null dollar figure (no rate on file, no cost) is
// passed through as null and printed as a dash, never as zero.
// ---------------------------------------------------------------------------

export type Side = { revenue: string; margin: string | null; marginPct: string | null };
/** Dollar revenue can be unknown — a month whose documents carry no dollar rate. */
export type UsdSide = { revenue: string | null; margin: string | null; marginPct: string | null };

/** Sales lines behind a margin: how many have a cost in that measure, of how many counted. */
export type LineCoverage = { costed: number; total: number };

export type BeforeAfter = {
  /** `month` is the row's id ("2026-05"), for keys and order; `label` is what the sales report shows. */
  months: { month: string; label: string; lyd: Side; usd: UsdSide }[];
  total: { lyd: Side; usd: UsdSide };
  /**
   * Null without `expenses:manage`. `usd` is null when the period has expenses
   * and none is measured in dollars — and the line built on it with it.
   */
  expenses: { lyd: string; usd: string | null; marginLessLyd: string | null; marginLessUsd: string | null } | null;
  /**
   * Today's holding. Null without `stock:read` and `reports:inventory`. The
   * cash rate is the latest on or before today, which may be an old one, so
   * its business-day date (yyyy-mm-dd) travels with it.
   */
  stock: {
    lyd: string | null;
    usd: string | null;
    usdInLydToday: string | null;
    cashRateToday: string | null;
    cashRateDate: string | null;
  } | null;
  /**
   * Sales coverage for each side, off the same run: dinars over every line,
   * dollars over the lines of documents with a dollar rate.
   */
  coverage: { lyd: LineCoverage; usd: LineCoverage };
  unmeasured: { documents: number; expenses: number };
  /** Stock products with no cost in each measure; null alongside `stock`. */
  uncosted: { lyd: number; usd: number } | null;
  baseCurrency: string;
  measureCurrency: string;
};

/** A window with no sales earned nothing — a fact in either measure, not a gap. */
const EMPTY: Side = { revenue: "0", margin: "0", marginPct: null };

const lydSide = (row: SalesMarginRow): Side => ({
  revenue: row.revenueBase,
  margin: row.marginBase,
  marginPct: row.marginPct,
});

const usdSide = (row: SalesMarginRow): UsdSide => ({
  revenue: row.revenueUsd,
  margin: row.marginUsd,
  marginPct: row.marginPctUsd,
});

export async function getBeforeAfter(period: ResolvedPeriod, now: Date = new Date()): Promise<BeforeAfter> {
  await enforce("reports:sales");

  const [settings, viewer] = await Promise.all([getSettings(), getCurrentUser()]);
  const mayExpenses = can(viewer, "expenses:manage");
  const mayStock = can(viewer, "stock:read") && can(viewer, "reports:inventory");

  const sales = await runSalesMargin(salesMarginParams(settings, period, { byMonth: true, direction: "sale" }));
  const expenses = mayExpenses ? await runExpenseSummary(period) : null;
  const stock = mayStock ? await runInventory(inventoryParams(settings, now)) : null;

  const total = sales.totals ? { lyd: lydSide(sales.totals), usd: usdSide(sales.totals) } : { lyd: EMPTY, usd: EMPTY };
  // One lookup gives the rate and the day it took effect: "today's" rate is
  // the latest on or before today, and it may be weeks old.
  const cashRow = mayStock ? await rateRowOn(MEASURE_CURRENCY, now) : null;
  const cashRate = cashRow?.rate ?? null;
  const cashRateDate = cashRow?.effectiveFrom
    ? new Intl.DateTimeFormat("en-CA", { timeZone: settings.timezone }).format(cashRow.effectiveFrom)
    : null;
  const lineCoverage = (counts: { costed: number; uncosted: number } | undefined): LineCoverage => ({
    costed: counts?.costed ?? 0,
    total: (counts?.costed ?? 0) + (counts?.uncosted ?? 0),
  });
  // An empty warehouse holds nothing (zero); a holding with one uncosted
  // product is unknown (null), which the totals already say.
  const stockLyd = stock ? (stock.totals ? stock.totals.valueBase : "0") : null;
  const stockUsd = stock ? (stock.totals ? stock.totals.valueUsd : "0") : null;

  return {
    months: sales.rows.map((row) => ({ month: row.id, label: row.label, lyd: lydSide(row), usd: usdSide(row) })),
    total,
    expenses: expenses
      ? {
          lyd: expenses.totalBase,
          usd: expenses.totalUsd,
          marginLessLyd: expenses.marginLessExpenses(total.lyd.margin),
          marginLessUsd: expenses.marginLessExpensesUsd(total.usd.margin),
        }
      : null,
    stock: stock
      ? {
          lyd: stockLyd,
          usd: stockUsd,
          usdInLydToday:
            stockUsd === null || cashRate === null
              ? null
              : new Prisma.Decimal(stockUsd).times(cashRate).toDecimalPlaces(2).toString(),
          cashRateToday: cashRate === null ? null : cashRate.toString(),
          cashRateDate,
        }
      : null,
    coverage: { lyd: lineCoverage(sales.meta.coverageBase), usd: lineCoverage(sales.meta.coverage) },
    unmeasured: { documents: sales.meta.unmeasured ?? 0, expenses: expenses?.unmeasured ?? 0 },
    uncosted: stock
      ? { lyd: stock.meta.uncostedBase ?? 0, usd: stock.meta.coverage?.uncosted ?? 0 }
      : null,
    baseCurrency: settings.baseCurrency,
    measureCurrency: MEASURE_CURRENCY,
  };
}

type Settings = Awaited<ReturnType<typeof getSettings>>;

const periodSettings = (settings: Settings): PeriodSettings => ({
  fiscalYearStartMonth: settings.fiscalYearStartMonth,
  timezone: settings.timezone,
  weekStartDay: settings.weekStartDay,
});

/** The page opens on the last twelve months: long enough to see the dinar move. */
export const BEFORE_AFTER_DEFAULT_PERIOD = "last-12-months";

type RawQuery = Record<string, string | string[] | undefined>;

const periodOf = (raw: RawQuery) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") search.set(key, value);
  }
  return parsePeriodParams(search);
};

/** The period part of the page's URL, to carry between the screen and the print route. */
export function beforeAfterQuery(raw: RawQuery): string {
  return periodQuery(periodOf(raw)).toString();
}

/**
 * The page's period from its URL — the reports' own presets and resolver, with
 * the default changed. The screen and the print route both read it here, so
 * the printed sheet covers the period the reader was looking at.
 */
export async function resolveBeforeAfterPeriod(raw: RawQuery, now: Date = new Date()): Promise<ResolvedPeriod> {
  const parsed = periodOf(raw);
  return resolvePeriod(
    { ...parsed, period: parsed.period ?? BEFORE_AFTER_DEFAULT_PERIOD },
    periodSettings(await getSettings()),
    now,
  );
}

/** The page on paper: the same figures, plus the letterhead and the moment printed. */
export async function getPrintableBeforeAfter(period: ResolvedPeriod) {
  const [data, org] = await Promise.all([
    getBeforeAfter(period),
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);
  return { data, org, generatedAt: new Date() };
}

/** Stock as it stands today, by warehouse, on the value lens — the stock report's default view. */
function inventoryParams(settings: Settings, now: Date): ReportParams<InventoryExtra> {
  return {
    baseCurrency: settings.baseCurrency,
    measureCurrency: MEASURE_CURRENCY,
    period: resolvePeriod({ period: "today" }, periodSettings(settings), now),
    previous: null,
    compare: "none",
    dimension: { key: "warehouse", label: { en: "Warehouse", ar: "المخزن" }, chart: "pie" },
    filters: {},
    extra: { lens: "value", idleDays: 180 },
    search: new URLSearchParams(),
    q: "",
  };
}

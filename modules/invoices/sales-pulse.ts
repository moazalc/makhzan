import "server-only";
import { getMainCurrency } from "@/lib/fx";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/modules/settings/service";
import { businessMonthStart, resolvePeriod, type PeriodSettings, type ResolvedPeriod } from "@/lib/reports/period";
import type { ReportParams } from "@/modules/reports/types";
import { runSalesMargin, type SalesMarginExtra, type SalesMarginRow } from "./reports";

// ---------------------------------------------------------------------------
// The dashboard's sales and margin figures (2026-09-22 redesign).
//
// NOT a second sales query. Every number here is `runSalesMargin` over a
// window chosen for the dashboard, so the tile, the 12-month chart and the full
// sales report can never disagree — R1–R4 in ./reports.ts hold here because
// they are the same code. That includes R3: a month with one uncosted line has
// a NULL margin, and the tile says so rather than printing a guess.
// ---------------------------------------------------------------------------

/** A calendar date, "yyyy-mm-dd", with no time and no zone. */
type CivilDate = string;

const pad = (n: number) => String(n).padStart(2, "0");
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/**
 * The comparison window for "this month so far": the same days of LAST month.
 *
 * Against the whole of last month, every month would look like a collapse
 * until its final day. Clamped to last month's length, so 31 March compares
 * against all of February rather than spilling into March.
 */
export function sameDaysLastMonth(today: CivilDate): { from: CivilDate; to: CivilDate } {
  const [y, m, d] = today.split("-").map(Number);
  const year = m === 1 ? y - 1 : y;
  const month = m === 1 ? 12 : m - 1;
  const day = Math.min(d, daysIn(year, month));
  return {
    from: `${year}-${pad(month)}-01`,
    to: `${year}-${pad(month)}-${pad(day)}`,
  };
}

/** Today as the business's own calendar sees it — its timezone, not the server's. */
export function civilToday(now: Date, timezone: string): CivilDate {
  // en-CA formats as yyyy-mm-dd.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** "2026-09" plus `delta` months. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + delta;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

export type SalesFigures = {
  /**
   * Dollars (the measurement currency), net of tax and credit notes. Null when
   * no document behind it has a dollar rate — unknown, not zero.
   */
  revenue: string | null;
  /** Null when any line behind it has no known cost (R3). */
  margin: string | null;
  marginPct: string | null;
  uncostedLines: number;
};

export type TrendPoint = {
  /** "2026-09". */
  month: string;
  /** Null where no document that month has a dollar rate — a gap, not a zero. */
  revenue: number | null;
  /** Null where the margin is not known — the chart leaves a gap, not a zero. */
  margin: number | null;
};

const EMPTY: SalesFigures = { revenue: "0", margin: "0", marginPct: null, uncostedLines: 0 };

const figures = (row: SalesMarginRow | null | undefined): SalesFigures =>
  row
    ? {
        revenue: row.revenueMain,
        margin: row.marginMain,
        marginPct: row.marginPctMain,
        uncostedLines: row.uncostedLines,
      }
    : EMPTY;

type Settings = Awaited<ReturnType<typeof getSettings>>;

/**
 * A sale-or-purchase run's parameters over a resolved period — what the engine
 * would build from a URL. Exported so every page that reads `runSalesMargin`
 * outside the report screen (the dashboard, the party page, the before/after
 * page) asks it the same question the same way.
 */
export function salesMarginParams(
  settings: Pick<Settings, "mainCurrency">,
  period: ResolvedPeriod,
  { byMonth, direction }: { byMonth: boolean; direction: SalesMarginExtra["direction"] },
): ReportParams<SalesMarginExtra> {
  return {
    measureCurrency: settings.mainCurrency,
    period,
    previous: null,
    compare: "none",
    // The label is never rendered; only the key reaches the query.
    dimension: byMonth
      ? { key: "time", label: { en: "Over time", ar: "عبر الزمن" }, chart: "line" }
      : null,
    filters: {},
    extra: { direction, grain: "month" },
    search: new URLSearchParams(),
    q: "",
  };
}

/** A sales-margin run's parameters for one window of civil dates. */
function windowParams(
  settings: Settings,
  now: Date,
  from: CivilDate,
  to: CivilDate,
  options: { byMonth: boolean; direction: SalesMarginExtra["direction"] },
): ReportParams<SalesMarginExtra> {
  const periodSettings: PeriodSettings = {
    fiscalYearStartMonth: settings.fiscalYearStartMonth,
    timezone: settings.timezone,
    weekStartDay: settings.weekStartDay,
  };
  return salesMarginParams(
    settings,
    resolvePeriod({ period: "custom", from, to }, periodSettings, now),
    options,
  );
}

/**
 * Twelve monthly slots ending this month. Empty months are zero — a month with
 * no sales earned nothing, which is a fact, not a gap — and leading empty
 * months are trimmed so a new install (or a new customer) does not open on a
 * year of flat bars.
 */
function monthlyTrend(rows: SalesMarginRow[], firstMonth: string): TrendPoint[] {
  const byMonth = new Map(rows.map((row) => [row.id, row]));
  const slots = Array.from({ length: 12 }, (_, i) => shiftMonth(firstMonth, i));
  const firstWithSales = slots.findIndex((month) => byMonth.has(month));
  return (firstWithSales === -1 ? [] : slots.slice(firstWithSales)).map((month) => {
    const row = byMonth.get(month);
    return {
      month,
      revenue: row ? (row.revenueMain === null ? null : Number(row.revenueMain)) : 0,
      margin: row ? (row.marginMain === null ? null : Number(row.marginMain)) : 0,
    };
  });
}

/**
 * This month so far, the same days of last month, and the last 12 months.
 *
 * Two report runs: one by month over the 12-month window (whose last row IS
 * this month so far), and one over the comparison window. `now` is injected so
 * the windows are a pure function of their inputs, as in the report engine.
 */
export async function getSalesPulse(now: Date = new Date()) {
  const settings = await getSettings();
  const today = civilToday(now, settings.timezone);
  const thisMonth = today.slice(0, 7);
  const firstMonth = shiftMonth(thisMonth, -11);
  const comparison = sameDaysLastMonth(today);

  const [trendRun, previousRun] = await Promise.all([
    runSalesMargin(
      windowParams(settings, now, `${firstMonth}-01`, today, { byMonth: true, direction: "sale" }),
    ),
    runSalesMargin(
      windowParams(settings, now, comparison.from, comparison.to, {
        byMonth: false,
        direction: "sale",
      }),
    ),
  ]);

  return {
    currency: await getMainCurrency(),
    month: figures(trendRun.rows.find((row) => row.id === thisMonth)),
    previous: figures(previousRun.totals),
    comparison,
    trend: monthlyTrend(trendRun.rows, firstMonth),
  };
}

export type SalesPulse = Awaited<ReturnType<typeof getSalesPulse>>;

/**
 * One party's last 12 months — sales to a customer, or purchases from a
 * vendor — for the party page. The same `runSalesMargin`, scoped to the party,
 * so the bars agree with that party's row in the sales report.
 */
export async function getPartyHistory(
  partyId: string,
  direction: SalesMarginExtra["direction"],
  now: Date = new Date(),
) {
  const settings = await getSettings();
  const today = civilToday(now, settings.timezone);
  const thisMonth = today.slice(0, 7);
  const firstMonth = shiftMonth(thisMonth, -11);

  const run = await runSalesMargin(
    windowParams(settings, now, `${firstMonth}-01`, today, { byMonth: true, direction }),
    { partyId },
  );

  // The window always contains the whole of the current calendar year: it
  // starts eleven months back, which is never later than January.
  const year = thisMonth.slice(0, 4);
  // Over the months that are measured in dollars. A year with sales but none
  // measurable is unknown, not zero.
  const thisYear = run.rows.filter((row) => row.id.startsWith(`${year}-`));
  const measured = thisYear.filter((row) => row.revenueMain !== null);
  const yearRevenue = measured.reduce((sum, row) => sum + Number(row.revenueMain), 0);
  // Invoices only: a return lowers what was sold, it is not one more sale.
  const yearDocuments = await prisma.invoice.count({
    where: {
      customerId: partyId,
      type: "INVOICE",
      direction: direction === "purchase" ? "PURCHASE" : "SALE",
      status: { notIn: ["DRAFT", "CANCELLED"] },
      date: { gte: businessMonthStart(Number(year), 1, settings.timezone) },
    },
  });

  return {
    currency: await getMainCurrency(),
    trend: monthlyTrend(run.rows, firstMonth),
    thisYear: thisYear.length > 0 && measured.length === 0 ? null : yearRevenue,
    averageDocument: yearDocuments > 0 ? yearRevenue / yearDocuments : null,
  };
}

export type PartyHistory = Awaited<ReturnType<typeof getPartyHistory>>;

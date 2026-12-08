import { businessMonthStart } from "@/lib/reports/period";
import { getSettings } from "@/modules/settings/service";
import type { LedgerDb } from "./accounts";
import { periodOf } from "./post";

// ---------------------------------------------------------------------------
// Accounting periods ("YYYY-MM" in the business timezone, books 3c Decision 5).
// The arithmetic is pure; the lookups read AccountingPeriod. A month is closed
// when it is the latest month whose row has a closedAt, or any month before
// it; a reopened month keeps its row with closedAt null.
// ---------------------------------------------------------------------------

const PERIOD = /^(\d{4})-(\d{2})$/;

function parse(p: string): { year: number; month: number } {
  const m = PERIOD.exec(p);
  const month = m ? Number(m[2]) : 0;
  if (!m || month < 1 || month > 12) throw new Error(`Not a period: ${p}`);
  return { year: Number(m[1]), month };
}

function shift(p: string, months: number): string {
  const { year, month } = parse(p);
  const index = year * 12 + (month - 1) + months;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export const nextPeriod = (p: string): string => shift(p, 1);
export const prevPeriod = (p: string): string => shift(p, -1);

/** The first instant of the month in the business timezone. */
export function periodStart(p: string, tz: string): Date {
  const { year, month } = parse(p);
  return businessMonthStart(year, month, tz);
}

/** The last instant (to the millisecond) of the month in the business timezone. */
export function periodEnd(p: string, tz: string): Date {
  return new Date(periodStart(nextPeriod(p), tz).getTime() - 1);
}

/** The business month `now` falls in; the same as periodOf. */
export function currentPeriod(now: Date, tz: string): string {
  return periodOf(now, tz);
}

/**
 * The date an entry moved to period `p` carries: UTC midnight on the 1st, the
 * app's convention for date-only values, so it reads as the 1st wherever it is
 * shown. West of UTC that instant is still the previous business month, so
 * there it falls back to periodStart. periodStart itself stays the true month
 * start (the close bounds use it).
 */
export function firstDayDate(p: string, tz: string): Date {
  const { year, month } = parse(p);
  const midnight = new Date(Date.UTC(year, month - 1, 1));
  return periodOf(midnight, tz) === p ? midnight : periodStart(p, tz);
}

/**
 * The latest period with a closed AccountingPeriod row, or null. Closes run in
 * order and only the latest closed month reopens, so every month up to and
 * including it counts as closed, with or without its own row (books 3c, I1).
 */
export async function latestClosedPeriod(db: LedgerDb): Promise<string | null> {
  const row = await db.accountingPeriod.findFirst({
    where: { closedAt: { not: null } },
    orderBy: { period: "desc" },
    select: { period: true },
  });
  return row?.period ?? null;
}

/** True when `p` is the latest closed month or any month before it. */
export async function isPeriodClosedRow(db: LedgerDb, p: string): Promise<boolean> {
  const latest = await latestClosedPeriod(db);
  return latest !== null && p <= latest;
}

/**
 * `date` itself when its period is open; otherwise the 1st of the month after
 * the latest closed one (Decision 6, dated by firstDayDate). March and April
 * closed takes a March date, or any earlier one, to 1 May.
 */
export async function firstOpenDate(db: LedgerDb, date: Date): Promise<Date> {
  const { timezone } = await getSettings();
  const latest = await latestClosedPeriod(db);
  if (latest === null || periodOf(date, timezone) > latest) return date;
  return firstDayDate(nextPeriod(latest), timezone);
}

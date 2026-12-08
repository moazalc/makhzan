import { businessMonthStart } from "@/lib/reports/period";
import { getSettings } from "@/modules/settings/service";
import type { LedgerDb } from "./accounts";
import { periodOf } from "./post";

// ---------------------------------------------------------------------------
// Accounting periods ("YYYY-MM" in the business timezone, books 3c Decision 5).
// The arithmetic is pure; the two lookups read AccountingPeriod. A period is
// closed when its row has a closedAt; a reopened month keeps its row with
// closedAt null.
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

/** True when the period has a row with closedAt set. */
export async function isPeriodClosedRow(db: LedgerDb, p: string): Promise<boolean> {
  const row = await db.accountingPeriod.findUnique({ where: { period: p }, select: { closedAt: true } });
  return Boolean(row?.closedAt);
}

/**
 * `date` itself when its period is open; otherwise the first instant of the
 * first later period that is not closed (Decision 6). Walks a run of
 * consecutive closed months: March and April closed takes a March date to 1 May.
 */
export async function firstOpenDate(db: LedgerDb, date: Date): Promise<Date> {
  const { timezone } = await getSettings();
  let p = periodOf(date, timezone);
  const rows = await db.accountingPeriod.findMany({
    where: { period: { gte: p }, closedAt: { not: null } },
    select: { period: true },
  });
  const closed = new Set(rows.map((r) => r.period));
  if (!closed.has(p)) return date;
  while (closed.has(p)) p = nextPeriod(p);
  return periodStart(p, timezone);
}

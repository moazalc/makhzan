import { businessIsoDay } from "@/lib/reports/period";

// The books screens pick whole months (books 3a, plan Decisions 2 and 15).
// Pure functions: no settings read here, the page passes them in.

export type MonthRange = { from: string; to: string };

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

function month(raw: string | string[] | undefined): string | null {
  return typeof raw === "string" && MONTH.test(raw) ? raw : null;
}

/** "YYYY-MM" opening the fiscal year that contains `month`. */
export function fiscalYearStart(month: string, fiscalYearStartMonth: number): string {
  const [y, m] = month.split("-").map(Number);
  const year = m < fiscalYearStartMonth ? y - 1 : y;
  return `${year}-${String(fiscalYearStartMonth).padStart(2, "0")}`;
}

/**
 * `?from=&to=` as a month range. A missing or malformed side falls back to
 * its default (the current fiscal year's first month, the current month, both
 * in the business timezone); a reversed range is swapped.
 */
export function parseMonthRange(
  raw: Record<string, string | string[] | undefined>,
  now: Date,
  timezone: string,
  fiscalYearStartMonth: number,
): MonthRange {
  const current = businessIsoDay(now, timezone).slice(0, 7);
  const from = month(raw.from) ?? fiscalYearStart(current, fiscalYearStartMonth);
  const to = month(raw.to) ?? current;
  return from <= to ? { from, to } : { from: to, to: from };
}

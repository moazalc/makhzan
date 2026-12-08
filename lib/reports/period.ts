import type { LocalizedLabel } from "@/lib/navigation";

// ---------------------------------------------------------------------------
// The period primitive. One pure function that every report calls and none may
// bypass — see docs/superpowers/specs/2026-08-27-reports-design.md §4.
//
// The whole reports module rests on this file. If "this month" resolves
// differently on two screens, the two screens disagree about every figure they
// share, and the failure is invisible until someone reconciles them by hand.
//
// Two rules carry the weight:
//
//   HALF-OPEN, from <= x < to. A closed interval is how a sale at 23:30 on the
//   last day of a month lands in neither month, or in both, depending on how
//   each query happened to write its comparison.
//
//   BOUNDARIES ARE COMPUTED IN THE BUSINESS TIMEZONE, never the server's.
//   Without that, "this month" is decided by whatever TZ the container was
//   started with, and moving the deployment silently reclassifies every sale
//   near a month boundary.
//
// No date library: the app has none, and the arithmetic needed here is civil
// date maths plus one Intl offset lookup. Everything below works on (year,
// month, day) triples in the business timezone and converts to an instant only
// at the boundaries.
// ---------------------------------------------------------------------------

export const PERIOD_PRESETS = [
  "today",
  "yesterday",
  "this-week",
  "last-week",
  "last-7-days",
  "this-month",
  "last-month",
  "this-quarter",
  "this-year",
  "fiscal-ytd",
  "last-12-months",
  "custom",
] as const;

export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

export const COMPARE_PRESETS = ["none", "previous-period", "previous-year"] as const;

export type ComparePreset = (typeof COMPARE_PRESETS)[number];

/** What the module falls back to for absent or unrecognised input. */
export const DEFAULT_PERIOD: PeriodPreset = "this-month";

export type PeriodSettings = {
  /** 1–12, from AppSettings. Drives `fiscal-ytd` (and the YEARLY sequence reset). */
  fiscalYearStartMonth: number;
  /** An IANA zone from AppSettings, e.g. "Africa/Tripoli". */
  timezone: string;
  /** 0 (Sunday) – 6 (Saturday), from AppSettings. Drives the week presets. */
  weekStartDay: number;
};

/** The report's period state, exactly as it appears in the URL. */
export type PeriodParams = {
  period?: string;
  /** yyyy-mm-dd, `custom` only. Inclusive, as a reader means it. */
  from?: string;
  /** yyyy-mm-dd, `custom` only. Inclusive, as a reader means it. */
  to?: string;
  compare?: string;
};

export type ResolvedPeriod = {
  /** Inclusive lower bound. */
  from: Date;
  /** EXCLUSIVE upper bound. */
  to: Date;
  preset: PeriodPreset;
  label: LocalizedLabel;
};

// --- civil dates ------------------------------------------------------------

/** A date with no time and no zone — the only safe unit for month arithmetic. */
type Civil = { year: number; month: number; day: number };

const DAY_MS = 86_400_000;

/**
 * The zone's offset from UTC at a given instant, in milliseconds.
 *
 * Formats the instant as wall-clock parts in the zone, reads those parts back
 * as if they were UTC, and takes the difference. This is the standard trick
 * for doing zone maths without a library, and it is correct across DST because
 * it asks Intl for the offset that actually applied at that instant rather
 * than assuming a fixed one.
 */
function offsetMs(instant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);

  const asIfUtc = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    // Some engines render midnight as hour 24 under hour12:false.
    read("hour") % 24,
    read("minute"),
    read("second"),
  );
  return asIfUtc - instant.getTime();
}

/** The civil date an instant falls on, in the business timezone. */
function civilOf(instant: Date, timezone: string): Civil {
  const shifted = new Date(instant.getTime() + offsetMs(instant, timezone));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/**
 * The instant at which a civil date begins in the business timezone.
 *
 * Resolved in two passes: the first guesses the offset from the naive
 * timestamp, the second re-reads it at the corrected instant. That second pass
 * is what makes the day after a DST transition land on the right hour.
 */
function startOfDay({ year, month, day }: Civil, timezone: string): Date {
  const naive = Date.UTC(year, month - 1, day);
  const firstPass = naive - offsetMs(new Date(naive), timezone);
  const secondPass = naive - offsetMs(new Date(firstPass), timezone);
  return new Date(secondPass);
}

/** The instant the business day containing `now` began, in the business timezone. */
export function businessDayStart(now: Date, timezone: string): Date {
  return startOfDay(civilOf(now, timezone), timezone);
}

/** The instant the 1st of `month` (1–12) of `year` begins in the business timezone. */
export function businessMonthStart(year: number, month: number, timezone: string): Date {
  return startOfDay({ year, month, day: 1 }, timezone);
}

/**
 * `date`'s calendar day ("YYYY-MM-DD") in the business timezone — what a date
 * picker means by "today". The UTC day calls 01:00 in Tripoli yesterday.
 */
export function businessIsoDay(date: Date, timezone: string): string {
  // en-CA formats as yyyy-mm-dd.
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(date);
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Month arithmetic that clamps rather than overflowing: 31 Mar − 1 month = 28/29 Feb. */
function addMonths(civil: Civil, months: number): Civil {
  const zeroBased = civil.year * 12 + (civil.month - 1) + months;
  const year = Math.floor(zeroBased / 12);
  const month = (zeroBased % 12) + 1;
  return { year, month, day: Math.min(civil.day, daysInMonth(year, month)) };
}

function addDays(civil: Civil, days: number): Civil {
  const shifted = new Date(Date.UTC(civil.year, civil.month - 1, civil.day) + days * DAY_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** Whole days between two civil dates. Immune to DST, unlike subtracting instants. */
function daysBetween(from: Civil, to: Civil): number {
  const a = Date.UTC(from.year, from.month - 1, from.day);
  const b = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((b - a) / DAY_MS);
}

const firstOfMonth = (c: Civil): Civil => ({ ...c, day: 1 });

/** The first day of the week `c` falls in, for a week starting on `weekStartDay`. */
function startOfWeek(c: Civil, weekStartDay: number): Civil {
  const dow = new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay();
  const start = Number.isInteger(weekStartDay) && weekStartDay >= 0 && weekStartDay <= 6 ? weekStartDay : 0;
  return addDays(c, -((dow - start + 7) % 7));
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Parses yyyy-mm-dd strictly — a real calendar date or nothing. */
function parseCivil(value: string | undefined): Civil | null {
  if (!value || !ISO_DATE.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

// --- labels -----------------------------------------------------------------

function formatCivil(civil: Civil, locale: string, timezone: string, withDay: boolean) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    year: "numeric",
    month: withDay ? "short" : "long",
    ...(withDay ? { day: "numeric" } : {}),
  }).format(startOfDay(civil, timezone));
}

const monthLabel = (civil: Civil, timezone: string): LocalizedLabel => ({
  en: formatCivil(civil, "en-GB", timezone, false),
  ar: formatCivil(civil, "ar", timezone, false),
});

/**
 * Labels a range by its INCLUSIVE end date. `to` is exclusive internally, and
 * printing it raw ("1 Mar – 1 Apr" for a March report) is how a reader
 * concludes the report double-counts its own boundary.
 */
function rangeLabel(from: Civil, toExclusive: Civil, timezone: string): LocalizedLabel {
  const lastDay = addDays(toExclusive, -1);
  const render = (locale: string) =>
    `${formatCivil(from, locale, timezone, true)} – ${formatCivil(lastDay, locale, timezone, true)}`;
  return { en: render("en-GB"), ar: render("ar") };
}

const dayLabel = (civil: Civil, timezone: string): LocalizedLabel => ({
  en: formatCivil(civil, "en-GB", timezone, true),
  ar: formatCivil(civil, "ar", timezone, true),
});

const yearLabel = (year: number): LocalizedLabel => ({ en: String(year), ar: String(year) });

// --- resolution -------------------------------------------------------------

const isPreset = (value: unknown): value is PeriodPreset =>
  PERIOD_PRESETS.includes(value as PeriodPreset);

const isCompare = (value: unknown): value is ComparePreset =>
  COMPARE_PRESETS.includes(value as ComparePreset);

/**
 * Reads the period state off a query string, keeping only values this module
 * recognises. Unknown input is dropped rather than rejected: a stale saved view
 * or a hand-edited URL should fall back to the default window, not error.
 */
export function parsePeriodParams(search: URLSearchParams): PeriodParams {
  const period = search.get("period");
  const compare = search.get("compare");
  return {
    period: isPreset(period) ? period : undefined,
    from: search.get("from") ?? undefined,
    to: search.get("to") ?? undefined,
    compare: isCompare(compare) ? compare : undefined,
  };
}

/** Serialises resolved period state back into query parameters. */
export function periodQuery(params: PeriodParams): URLSearchParams {
  const search = new URLSearchParams();
  if (params.period) search.set("period", params.period);
  if (params.period === "custom") {
    if (params.from) search.set("from", params.from);
    if (params.to) search.set("to", params.to);
  }
  if (params.compare && params.compare !== "none") search.set("compare", params.compare);
  return search;
}

/**
 * The one definition of a period.
 *
 * `now` is injected rather than read from the clock so that every window is a
 * pure function of its inputs — which is what makes the table-driven tests
 * possible and what makes an export reproduce the screen exactly.
 */
export function resolvePeriod(
  params: PeriodParams,
  settings: PeriodSettings,
  now: Date,
): ResolvedPeriod {
  const { timezone } = settings;
  const today = civilOf(now, timezone);
  const preset = isPreset(params.period) ? params.period : DEFAULT_PERIOD;

  const build = (from: Civil, toExclusive: Civil, resolved: PeriodPreset, label: LocalizedLabel) => ({
    from: startOfDay(from, timezone),
    to: startOfDay(toExclusive, timezone),
    preset: resolved,
    label,
  });

  // "To date" includes all of today, so the exclusive bound is tomorrow's start.
  const endOfToday = addDays(today, 1);

  switch (preset) {
    case "custom": {
      const rawFrom = parseCivil(params.from);
      const rawTo = parseCivil(params.to);
      // A custom period missing or mangling its bounds is not an error — it is
      // a stale link. Fall back rather than showing an empty or wrong window.
      if (!rawFrom || !rawTo) break;
      // Reversed bounds are a slip, not a request for an empty report.
      const [from, toInclusive] =
        daysBetween(rawFrom, rawTo) < 0 ? [rawTo, rawFrom] : [rawFrom, rawTo];
      const toExclusive = addDays(toInclusive, 1);
      return build(from, toExclusive, "custom", rangeLabel(from, toExclusive, timezone));
    }

    case "today":
      return build(today, endOfToday, preset, dayLabel(today, timezone));

    case "yesterday": {
      const from = addDays(today, -1);
      return build(from, today, preset, dayLabel(from, timezone));
    }

    // Whole weeks, the way "this month" is the whole month: the window does
    // not stop at today, so previous-period lands exactly on last week.
    case "this-week": {
      const from = startOfWeek(today, settings.weekStartDay);
      const to = addDays(from, 7);
      return build(from, to, preset, rangeLabel(from, to, timezone));
    }

    case "last-week": {
      const to = startOfWeek(today, settings.weekStartDay);
      const from = addDays(to, -7);
      return build(from, to, preset, rangeLabel(from, to, timezone));
    }

    case "last-7-days": {
      const from = addDays(endOfToday, -7);
      return build(from, endOfToday, preset, rangeLabel(from, endOfToday, timezone));
    }

    case "last-month": {
      const from = addMonths(firstOfMonth(today), -1);
      return build(from, firstOfMonth(today), preset, monthLabel(from, timezone));
    }

    case "this-quarter": {
      // Calendar quarters. The fiscal year has its own preset; overloading
      // quarters with it would mean "Q3" meaning two different things.
      const quarterStartMonth = Math.floor((today.month - 1) / 3) * 3 + 1;
      const from: Civil = { year: today.year, month: quarterStartMonth, day: 1 };
      const to = addMonths(from, 3);
      return build(from, to, preset, rangeLabel(from, to, timezone));
    }

    case "this-year": {
      const from: Civil = { year: today.year, month: 1, day: 1 };
      return build(from, { year: today.year + 1, month: 1, day: 1 }, preset, yearLabel(today.year));
    }

    case "fiscal-ytd": {
      const startMonth = clampMonth(settings.fiscalYearStartMonth);
      // Before the fiscal start month, the current fiscal year began last year.
      const year = today.month >= startMonth ? today.year : today.year - 1;
      const from: Civil = { year, month: startMonth, day: 1 };
      return build(from, endOfToday, preset, rangeLabel(from, endOfToday, timezone));
    }

    case "last-12-months": {
      const from = addMonths(endOfToday, -12);
      return build(from, endOfToday, preset, rangeLabel(from, endOfToday, timezone));
    }

    case "this-month":
      break;
  }

  const from = firstOfMonth(today);
  return build(from, addMonths(from, 1), "this-month", monthLabel(from, timezone));
}

const clampMonth = (month: number) =>
  Number.isInteger(month) && month >= 1 && month <= 12 ? month : 1;

/**
 * The window a report compares against, or null when none was asked for.
 *
 * `previous-year` shifts twelve months rather than 365 days, so March compares
 * against March.
 *
 * `previous-period` shifts by whichever unit the window is actually made of:
 *
 *   * A MONTH-ALIGNED window (both bounds fall on the 1st) shifts by whole
 *     months. September compares against the whole of August. Counting 30 days
 *     back from 1 September instead would produce 2–31 August: a window that
 *     silently drops 1 August, so the two figures differ by a day of trading
 *     that nobody can see in the output. Every month, quarter and year preset
 *     lands here, which is where nearly all comparison happens.
 *
 *   * Any other window shifts by its own length in DAYS — counted as civil
 *     days rather than milliseconds, so a DST transition inside the range
 *     cannot shorten it.
 *
 * The two agree whenever the calendar lets them; they differ only where months
 * have unequal lengths, and there the calendar answer is the one a reader
 * means.
 */
export function comparisonFor(
  period: ResolvedPeriod,
  compare: string | undefined,
  settings: PeriodSettings,
): ResolvedPeriod | null {
  if (!isCompare(compare) || compare === "none") return null;
  const { timezone } = settings;

  const from = civilOf(period.from, timezone);
  const to = civilOf(period.to, timezone);

  const [previousFrom, previousTo] =
    compare === "previous-year"
      ? [addMonths(from, -12), addMonths(to, -12)]
      : shiftBackOnePeriod(from, to);

  return {
    from: startOfDay(previousFrom, timezone),
    to: startOfDay(previousTo, timezone),
    preset: period.preset,
    label:
      daysBetween(previousFrom, previousTo) === 1
        ? dayLabel(previousFrom, timezone)
        : rangeLabel(previousFrom, previousTo, timezone),
  };
}

/** See `comparisonFor`: whole months when the window is made of them, else days. */
function shiftBackOnePeriod(from: Civil, to: Civil): [Civil, Civil] {
  if (from.day === 1 && to.day === 1) {
    const months = (to.year - from.year) * 12 + (to.month - from.month);
    if (months > 0) return [addMonths(from, -months), from];
  }
  return [addDays(from, -daysBetween(from, to)), from];
}

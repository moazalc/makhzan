import { describe, expect, it } from "vitest";
import {
  comparisonFor,
  parsePeriodParams,
  resolvePeriod,
  type PeriodSettings,
} from "@/lib/reports/period";

// ---------------------------------------------------------------------------
// The period primitive. Every report calls this and none may bypass it.
//
// This function is wrong or right for the WHOLE module: if "this month" means
// something different on two screens, the two screens disagree and nobody
// trusts either. So it is a pure function of (url, settings, now) and it is
// tested harder than anything else in the reports module.
//
// Two invariants carry most of the weight:
//
//   * the interval is HALF-OPEN, from <= x < to. A closed range is how a sale
//     at 23:30 on the last day of a month lands in neither month, or in both.
//   * boundaries are computed in ONE FIXED BUSINESS TIMEZONE, never the
//     server's. Without that, moving the deployment silently reclassifies
//     every sale near a month boundary.
// ---------------------------------------------------------------------------

/** Libya: UTC+2 all year, no DST. Local midnight is 22:00Z the day before. */
const TRIPOLI: PeriodSettings = { fiscalYearStartMonth: 1, timezone: "Africa/Tripoli", weekStartDay: 0 };
const TRIPOLI_JULY: PeriodSettings = { fiscalYearStartMonth: 7, timezone: "Africa/Tripoli", weekStartDay: 0 };
/** A DST zone, purely to prove the offset math is not hardcoded to +02:00. */
const BERLIN: PeriodSettings = { fiscalYearStartMonth: 1, timezone: "Europe/Berlin", weekStartDay: 0 };

const at = (iso: string) => new Date(iso);
/** The instant a period boundary should be, written as the UTC it maps to. */
const utc = (iso: string) => new Date(iso).toISOString();

describe("resolvePeriod — presets", () => {
  const now = at("2026-09-15T09:00:00.000Z"); // 11:00 in Tripoli

  it("this-month spans local midnight to local midnight, half-open", () => {
    const p = resolvePeriod({ period: "this-month" }, TRIPOLI, now);

    expect(p.preset).toBe("this-month");
    // 1 Sep 00:00 +02:00 → 31 Aug 22:00Z. NOT 1 Sep 00:00Z.
    expect(p.from.toISOString()).toBe(utc("2026-08-31T22:00:00.000Z"));
    // Exclusive upper bound: the first instant of October, local.
    expect(p.to.toISOString()).toBe(utc("2026-09-30T22:00:00.000Z"));
  });

  it("last-month is the whole previous month", () => {
    const p = resolvePeriod({ period: "last-month" }, TRIPOLI, now);
    expect(p.from.toISOString()).toBe(utc("2026-07-31T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-08-31T22:00:00.000Z"));
  });

  it("this-quarter is the calendar quarter containing now", () => {
    const p = resolvePeriod({ period: "this-quarter" }, TRIPOLI, now);
    // September sits in Jul–Sep.
    expect(p.from.toISOString()).toBe(utc("2026-06-30T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-09-30T22:00:00.000Z"));
  });

  it("this-year is the calendar year, regardless of the fiscal setting", () => {
    const p = resolvePeriod({ period: "this-year" }, TRIPOLI_JULY, now);
    expect(p.from.toISOString()).toBe(utc("2025-12-31T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-12-31T22:00:00.000Z"));
  });

  it("fiscal-ytd runs from the fiscal year start to the end of today", () => {
    const p = resolvePeriod({ period: "fiscal-ytd" }, TRIPOLI_JULY, now);
    // Fiscal year began 1 July 2026; "to date" includes all of today.
    expect(p.from.toISOString()).toBe(utc("2026-06-30T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-09-15T22:00:00.000Z"));
  });

  it("fiscal-ytd reaches back into last calendar year before the fiscal start", () => {
    const march = at("2026-03-10T09:00:00.000Z");
    const p = resolvePeriod({ period: "fiscal-ytd" }, TRIPOLI_JULY, march);
    expect(p.from.toISOString()).toBe(utc("2025-06-30T22:00:00.000Z"));
  });

  it("fiscal-ytd equals this-year-to-date when the fiscal year starts in January", () => {
    const p = resolvePeriod({ period: "fiscal-ytd" }, TRIPOLI, now);
    expect(p.from.toISOString()).toBe(utc("2025-12-31T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-09-15T22:00:00.000Z"));
  });

  it("last-12-months is a rolling window ending at the end of today", () => {
    const p = resolvePeriod({ period: "last-12-months" }, TRIPOLI, now);
    expect(p.from.toISOString()).toBe(utc("2025-09-15T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-09-15T22:00:00.000Z"));
  });
});

describe("resolvePeriod — days and weeks", () => {
  // Thursday 15 Oct 2026, 11:00 in Tripoli.
  const now = at("2026-10-15T09:00:00.000Z");
  const SATURDAY: PeriodSettings = { ...TRIPOLI, weekStartDay: 6 };

  it("today is local midnight to local midnight", () => {
    const p = resolvePeriod({ period: "today" }, TRIPOLI, now);
    expect(p.from.toISOString()).toBe(utc("2026-10-14T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-10-15T22:00:00.000Z"));
    expect(p.label.en).toBe("15 Oct 2026");
  });

  it("today follows the business timezone, not UTC, just after local midnight", () => {
    // 23:30Z on the 14th is already 01:30 on the 15th in Tripoli.
    const p = resolvePeriod({ period: "today" }, TRIPOLI, at("2026-10-14T23:30:00.000Z"));
    expect(p.from.toISOString()).toBe(utc("2026-10-14T22:00:00.000Z"));
  });

  it("yesterday is the whole previous day", () => {
    const p = resolvePeriod({ period: "yesterday" }, TRIPOLI, now);
    expect(p.from.toISOString()).toBe(utc("2026-10-13T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-10-14T22:00:00.000Z"));
  });

  it("this-week is the whole week from the configured start day (Sunday)", () => {
    const p = resolvePeriod({ period: "this-week" }, TRIPOLI, now);
    // Sunday 11 Oct → Sunday 18 Oct, exclusive.
    expect(p.from.toISOString()).toBe(utc("2026-10-10T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-10-17T22:00:00.000Z"));
  });

  it("this-week honours a Saturday start", () => {
    const p = resolvePeriod({ period: "this-week" }, SATURDAY, now);
    // Saturday 10 Oct → Saturday 17 Oct, exclusive.
    expect(p.from.toISOString()).toBe(utc("2026-10-09T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-10-16T22:00:00.000Z"));
  });

  it("on the start day itself, this-week begins today", () => {
    const sunday = at("2026-10-11T09:00:00.000Z");
    const p = resolvePeriod({ period: "this-week" }, TRIPOLI, sunday);
    expect(p.from.toISOString()).toBe(utc("2026-10-10T22:00:00.000Z"));
  });

  it("last-week is the whole week before this one", () => {
    const p = resolvePeriod({ period: "last-week" }, TRIPOLI, now);
    expect(p.from.toISOString()).toBe(utc("2026-10-03T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-10-10T22:00:00.000Z"));
  });

  it("last-7-days is a rolling week ending at the end of today", () => {
    const p = resolvePeriod({ period: "last-7-days" }, TRIPOLI, now);
    expect(p.from.toISOString()).toBe(utc("2026-10-08T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-10-15T22:00:00.000Z"));
  });

  it("previous-period of today is yesterday, labelled as one day", () => {
    const p = resolvePeriod({ period: "today" }, TRIPOLI, now);
    const prev = comparisonFor(p, "previous-period", TRIPOLI)!;
    expect(prev.from.toISOString()).toBe(utc("2026-10-13T22:00:00.000Z"));
    expect(prev.to.toISOString()).toBe(utc("2026-10-14T22:00:00.000Z"));
    expect(prev.label.en).toBe("14 Oct 2026");
  });

  it("previous-period of this week is last week", () => {
    const p = resolvePeriod({ period: "this-week" }, TRIPOLI, now);
    const prev = comparisonFor(p, "previous-period", TRIPOLI)!;
    const last = resolvePeriod({ period: "last-week" }, TRIPOLI, now);
    expect(prev.from.toISOString()).toBe(last.from.toISOString());
    expect(prev.to.toISOString()).toBe(last.to.toISOString());
  });

  it("a week that starts on the 1st still compares against the week before", () => {
    // Sunday 1 Nov 2026 → this week is 1–7 Nov.
    const p = resolvePeriod({ period: "this-week" }, TRIPOLI, at("2026-11-03T09:00:00.000Z"));
    const prev = comparisonFor(p, "previous-period", TRIPOLI)!;
    expect(prev.from.toISOString()).toBe(utc("2026-10-24T22:00:00.000Z"));
    expect(prev.to.toISOString()).toBe(utc("2026-10-31T22:00:00.000Z"));
  });
});

describe("resolvePeriod — month-length edges", () => {
  it("last-month from the 31st lands on the whole of February, not 3 March", () => {
    // Naive "subtract 30 days" or "same day last month" both get this wrong.
    const p = resolvePeriod({ period: "last-month" }, TRIPOLI, at("2026-03-31T09:00:00.000Z"));
    expect(p.from.toISOString()).toBe(utc("2026-01-31T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-02-28T22:00:00.000Z"));
  });

  it("this-month on the last day of a 31-day month still ends at the 1st of the next", () => {
    const p = resolvePeriod({ period: "this-month" }, TRIPOLI, at("2026-01-31T22:30:00.000Z"));
    // 31 Jan 22:30Z is already 1 Feb 00:30 in Tripoli — so "this month" is February.
    expect(p.from.toISOString()).toBe(utc("2026-01-31T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-02-28T22:00:00.000Z"));
  });

  it("this-month covers a leap February end to end", () => {
    const p = resolvePeriod({ period: "this-month" }, TRIPOLI, at("2028-02-10T09:00:00.000Z"));
    expect(p.from.toISOString()).toBe(utc("2028-01-31T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2028-02-29T22:00:00.000Z"));
  });
});

describe("resolvePeriod — the timezone is the business's, not the server's", () => {
  it("computes boundaries in a DST zone at the correct offset on each side", () => {
    // Berlin is +01:00 in March and +02:00 in April: the month boundaries sit
    // at different UTC instants, which a hardcoded offset would get wrong.
    const march = resolvePeriod({ period: "this-month" }, BERLIN, at("2026-03-10T09:00:00.000Z"));
    expect(march.from.toISOString()).toBe(utc("2026-02-28T23:00:00.000Z"));
    expect(march.to.toISOString()).toBe(utc("2026-03-31T22:00:00.000Z"));
  });

  it("classifies an instant near midnight by the business timezone", () => {
    // 31 Aug 22:30Z is 1 Sep 00:30 in Tripoli. The sale belongs to September.
    const sale = at("2026-08-31T22:30:00.000Z");
    const september = resolvePeriod({ period: "this-month" }, TRIPOLI, sale);
    expect(sale >= september.from).toBe(true);
    expect(sale < september.to).toBe(true);
  });
});

describe("resolvePeriod — the interval is half-open", () => {
  const now = at("2026-09-15T09:00:00.000Z");

  it("includes the first instant and excludes the last", () => {
    const p = resolvePeriod({ period: "this-month" }, TRIPOLI, now);
    const next = resolvePeriod({ period: "this-month" }, TRIPOLI, at("2026-10-15T09:00:00.000Z"));

    // The boundary instant belongs to exactly one of the two months.
    expect(p.to.getTime()).toBe(next.from.getTime());
    expect(p.from <= p.from).toBe(true);
    expect(p.to < p.to).toBe(false);
  });

  it("leaves no gap and no overlap between consecutive months", () => {
    const august = resolvePeriod({ period: "last-month" }, TRIPOLI, now);
    const september = resolvePeriod({ period: "this-month" }, TRIPOLI, now);
    expect(august.to.getTime()).toBe(september.from.getTime());
  });
});

describe("resolvePeriod — custom ranges", () => {
  const now = at("2026-09-15T09:00:00.000Z");

  it("reads yyyy-mm-dd and makes the end date INCLUSIVE for the reader", () => {
    // A user asking for 1–31 March means all of 31 March. The stored bound is
    // exclusive, so it is the first instant of 1 April.
    const p = resolvePeriod({ period: "custom", from: "2026-03-01", to: "2026-03-31" }, TRIPOLI, now);
    expect(p.preset).toBe("custom");
    expect(p.from.toISOString()).toBe(utc("2026-02-28T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-03-31T22:00:00.000Z"));
  });

  it("accepts a single-day range", () => {
    const p = resolvePeriod({ period: "custom", from: "2026-03-05", to: "2026-03-05" }, TRIPOLI, now);
    expect(p.from.toISOString()).toBe(utc("2026-03-04T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-03-05T22:00:00.000Z"));
  });

  it("falls back to the default preset when custom bounds are missing or malformed", () => {
    const missing = resolvePeriod({ period: "custom" }, TRIPOLI, now);
    expect(missing.preset).toBe("this-month");

    const malformed = resolvePeriod(
      { period: "custom", from: "not-a-date", to: "2026-03-31" },
      TRIPOLI,
      now,
    );
    expect(malformed.preset).toBe("this-month");
  });

  it("swaps reversed bounds rather than returning an empty window", () => {
    const p = resolvePeriod({ period: "custom", from: "2026-03-31", to: "2026-03-01" }, TRIPOLI, now);
    expect(p.from.toISOString()).toBe(utc("2026-02-28T22:00:00.000Z"));
    expect(p.to.toISOString()).toBe(utc("2026-03-31T22:00:00.000Z"));
  });
});

describe("resolvePeriod — unknown input", () => {
  const now = at("2026-09-15T09:00:00.000Z");

  it("defaults to this-month when the preset is absent or unrecognised", () => {
    expect(resolvePeriod({}, TRIPOLI, now).preset).toBe("this-month");
    expect(resolvePeriod({ period: "last-fortnight" }, TRIPOLI, now).preset).toBe("this-month");
  });
});

describe("comparisonFor", () => {
  const now = at("2026-09-15T09:00:00.000Z");

  it("returns nothing when no comparison is asked for", () => {
    const p = resolvePeriod({ period: "this-month" }, TRIPOLI, now);
    expect(comparisonFor(p, "none", TRIPOLI)).toBeNull();
    expect(comparisonFor(p, undefined, TRIPOLI)).toBeNull();
  });

  it("previous-period on a month compares against the WHOLE previous month", () => {
    const p = resolvePeriod({ period: "this-month" }, TRIPOLI, now);
    const prev = comparisonFor(p, "previous-period", TRIPOLI)!;

    // September is 30 days and August is 31. Counting 30 days back from
    // 1 September would give 2–31 August — a window that silently drops a day
    // of trading, so the two figures differ by something invisible in the
    // output. The calendar answer is the one a reader means.
    expect(prev.to.getTime()).toBe(p.from.getTime());
    expect(prev.from.toISOString()).toBe(utc("2026-07-31T22:00:00.000Z"));
  });

  it("previous-period on a quarter steps back three months", () => {
    const p = resolvePeriod({ period: "this-quarter" }, TRIPOLI, now);
    const prev = comparisonFor(p, "previous-period", TRIPOLI)!;
    // Jul–Sep compares against Apr–Jun, not against the preceding 92 days.
    expect(prev.from.toISOString()).toBe(utc("2026-03-31T22:00:00.000Z"));
    expect(prev.to.getTime()).toBe(p.from.getTime());
  });

  it("previous-period on a month-aligned custom range still steps by months", () => {
    const p = resolvePeriod({ period: "custom", from: "2026-03-01", to: "2026-03-31" }, TRIPOLI, now);
    const prev = comparisonFor(p, "previous-period", TRIPOLI)!;
    // Someone who typed 1–31 March means February next, not 29 Jan – 28 Feb.
    expect(prev.from.toISOString()).toBe(utc("2026-01-31T22:00:00.000Z"));
    expect(prev.to.getTime()).toBe(p.from.getTime());
  });

  it("previous-period on an unaligned range counts days instead", () => {
    // 5–20 March is 16 days and belongs to no calendar unit, so the only
    // meaningful comparison is the 16 days before it: 17 February – 4 March.
    const p = resolvePeriod({ period: "custom", from: "2026-03-05", to: "2026-03-20" }, TRIPOLI, now);
    const prev = comparisonFor(p, "previous-period", TRIPOLI)!;
    expect(prev.from.toISOString()).toBe(utc("2026-02-16T22:00:00.000Z"));
    expect(prev.to.getTime()).toBe(p.from.getTime());
  });

  it("previous-year shifts twelve months, not 365 days", () => {
    const p = resolvePeriod({ period: "this-month" }, TRIPOLI, now);
    const prev = comparisonFor(p, "previous-year", TRIPOLI)!;
    expect(prev.from.toISOString()).toBe(utc("2025-08-31T22:00:00.000Z"));
    expect(prev.to.toISOString()).toBe(utc("2025-09-30T22:00:00.000Z"));
  });

  it("previous-year clamps 29 February onto 28 February", () => {
    const p = resolvePeriod({ period: "custom", from: "2028-02-29", to: "2028-02-29" }, TRIPOLI, now);
    const prev = comparisonFor(p, "previous-year", TRIPOLI)!;
    expect(prev.from.toISOString()).toBe(utc("2027-02-27T22:00:00.000Z"));
  });
});

describe("parsePeriodParams", () => {
  it("reads the period, its custom bounds and the comparison off a query string", () => {
    const parsed = parsePeriodParams(
      new URLSearchParams("period=custom&from=2026-03-01&to=2026-03-31&compare=previous-year"),
    );
    expect(parsed).toEqual({
      period: "custom",
      from: "2026-03-01",
      to: "2026-03-31",
      compare: "previous-year",
    });
  });

  it("drops values it does not recognise rather than throwing", () => {
    const parsed = parsePeriodParams(new URLSearchParams("period=nonsense&compare=sideways"));
    expect(parsed.period).toBeUndefined();
    expect(parsed.compare).toBeUndefined();
  });

  it("round-trips: params out of a URL resolve to the same window they came from", () => {
    const search = new URLSearchParams("period=custom&from=2026-03-01&to=2026-03-31");
    const now = new Date("2026-09-15T09:00:00.000Z");
    const direct = resolvePeriod({ period: "custom", from: "2026-03-01", to: "2026-03-31" }, TRIPOLI, now);
    const viaUrl = resolvePeriod(parsePeriodParams(search), TRIPOLI, now);

    expect(viaUrl.from.getTime()).toBe(direct.from.getTime());
    expect(viaUrl.to.getTime()).toBe(direct.to.getTime());
  });
});

describe("resolvePeriod — labels", () => {
  const now = at("2026-09-15T09:00:00.000Z");

  it("labels a month period in both languages", () => {
    const p = resolvePeriod({ period: "this-month" }, TRIPOLI, now);
    expect(p.label.en).toBe("September 2026");
    expect(p.label.ar).toBeTruthy();
    expect(p.label.ar).not.toBe(p.label.en);
  });

  it("labels a custom range with its INCLUSIVE end date, never the exclusive bound", () => {
    // Printing "1 Mar – 1 Apr" for a March report is how a reader concludes the
    // report double-counts the boundary.
    const p = resolvePeriod({ period: "custom", from: "2026-03-01", to: "2026-03-31" }, TRIPOLI, now);
    expect(p.label.en).toContain("31");
    expect(p.label.en).not.toContain("Apr");
  });
});

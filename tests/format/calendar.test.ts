import { describe, expect, it } from "vitest";
import { formatDate, formatDateCell } from "@/lib/format";

// ---------------------------------------------------------------------------
// The date chokepoint. Before this existed, ~30 files each carried their own
// `new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", …)`, which is why a
// calendar preference was a 30-file change instead of a branch.
//
// Nothing is ever STORED as Hijri — the column stays a timestamp and the
// calendar is a rendering choice — so every case here is about display.
//
// The expected strings are ICU's, pinned literally rather than recomputed from
// `Intl` inside the test: asserting the formatter against itself would pass for
// any calendar we happened to pass it, including the wrong one.
//
// U+200F (RLM) appears inside Arabic numeric dates. It is spelled ‏ rather
// than pasted so a future editor cannot silently delete an invisible character
// and leave a test that looks identical and fails.
// ---------------------------------------------------------------------------

// 1 September 2026 = 19 Rabiʻ I 1448 in the Umm al-Qura calendar.
const D = new Date(Date.UTC(2026, 8, 1, 15, 45));

const AR_GREGORIAN = `01‏/09‏/2026`;
const AR_HIJRI = "19 ربيع الأول 1448 هـ";
const EN_GREGORIAN = "Sep 1, 2026";
const EN_HIJRI = "Rab. I 19, 1448 AH";

describe("formatDate — calendar modes", () => {
  it("renders the Gregorian date in English", () => {
    expect(formatDate(D, { locale: "en", calendar: "gregorian", timeZone: "UTC" })).toBe(
      EN_GREGORIAN,
    );
  });

  it("renders the Gregorian date in Arabic", () => {
    expect(formatDate(D, { locale: "ar", calendar: "gregorian", timeZone: "UTC" })).toBe(
      AR_GREGORIAN,
    );
  });

  it("renders the Hijri date in Arabic", () => {
    expect(formatDate(D, { locale: "ar", calendar: "hijri", timeZone: "UTC" })).toBe(AR_HIJRI);
  });

  it("renders the Hijri date in English, transliterated", () => {
    expect(formatDate(D, { locale: "en", calendar: "hijri", timeZone: "UTC" })).toBe(EN_HIJRI);
  });

  it("renders both calendars in dual mode, Gregorian first", () => {
    expect(formatDate(D, { locale: "en", calendar: "dual", timeZone: "UTC" })).toBe(
      `${EN_GREGORIAN} — ${EN_HIJRI}`,
    );
    expect(formatDate(D, { locale: "ar", calendar: "dual", timeZone: "UTC" })).toBe(
      `${AR_GREGORIAN} — ${AR_HIJRI}`,
    );
  });

  it("defaults to Gregorian when no calendar is given", () => {
    expect(formatDate(D, { locale: "en", timeZone: "UTC" })).toBe(EN_GREGORIAN);
  });
});

describe("formatDate — styles and time", () => {
  it("honours the requested date style in both calendars", () => {
    expect(formatDate(D, { locale: "en", dateStyle: "short", timeZone: "UTC" })).toBe("9/1/26");
    expect(formatDate(D, { locale: "en", dateStyle: "long", timeZone: "UTC" })).toBe(
      "September 1, 2026",
    );
    expect(
      formatDate(D, { locale: "ar", calendar: "hijri", dateStyle: "short", timeZone: "UTC" }),
    ).toBe(`19‏/3‏/1448 هـ`);
  });

  it("appends the time when a time style is asked for", () => {
    expect(formatDate(D, { locale: "en", timeStyle: "short", timeZone: "UTC" })).toBe(
      "Sep 1, 2026, 3:45 PM",
    );
    expect(formatDate(D, { locale: "ar", calendar: "hijri", timeStyle: "short", timeZone: "UTC" })).toBe(
      "19 ربيع الأول 1448 هـ، 3:45 م",
    );
  });

  it("prints the time once in dual mode, on the Gregorian half", () => {
    expect(formatDate(D, { locale: "en", calendar: "dual", timeStyle: "short", timeZone: "UTC" })).toBe(
      `Sep 1, 2026, 3:45 PM — Rab. I 19, 1448 AH`,
    );
  });

  it("respects the business timezone rather than the server's", () => {
    // 22:30 UTC on 31 Aug is already 1 Sep in Tripoli (UTC+2).
    const lateNight = new Date(Date.UTC(2026, 7, 31, 22, 30));
    expect(formatDate(lateNight, { locale: "en", timeZone: "UTC" })).toBe("Aug 31, 2026");
    expect(formatDate(lateNight, { locale: "en", timeZone: "Africa/Tripoli" })).toBe("Sep 1, 2026");
  });
});

describe("formatDate — absent and unusable values", () => {
  it("returns the placeholder for null and undefined", () => {
    expect(formatDate(null, { locale: "en" })).toBe("—");
    expect(formatDate(undefined, { locale: "en" })).toBe("—");
    expect(formatDate("", { locale: "en" })).toBe("—");
  });

  it("returns the placeholder rather than 'Invalid Date' for junk", () => {
    expect(formatDate("not a date", { locale: "en" })).toBe("—");
  });

  it("takes a caller-supplied placeholder", () => {
    expect(formatDate(null, { locale: "en", empty: "" })).toBe("");
  });

  it("accepts an ISO string, as arrives from a form or JSON", () => {
    expect(formatDate("2026-09-01T15:45:00.000Z", { locale: "en", timeZone: "UTC" })).toBe(
      "Sep 1, 2026",
    );
  });
});

// ---------------------------------------------------------------------------
// The list-column variant. A DataTable's Date column has no room for a dual
// date — inlining both roughly triples the column and pushes the money off
// screen — so a cell renders ONE calendar and hangs the other off the `title`.
// The rule is "hover always shows the calendar you are not looking at", which
// makes `hijri` useful too: the Gregorian date is one hover away when someone
// needs to match it against a bank statement.
// ---------------------------------------------------------------------------

describe("formatDateCell", () => {
  it("shows the Gregorian date with nothing to reveal in Gregorian mode", () => {
    expect(formatDateCell(D, { locale: "en", calendar: "gregorian", timeZone: "UTC" })).toEqual({
      text: EN_GREGORIAN,
      title: undefined,
    });
  });

  it("shows Hijri and hides Gregorian behind the hover in Hijri mode", () => {
    expect(formatDateCell(D, { locale: "en", calendar: "hijri", timeZone: "UTC" })).toEqual({
      text: EN_HIJRI,
      title: EN_GREGORIAN,
    });
  });

  it("keeps the column narrow in dual mode — Gregorian shown, Hijri on hover", () => {
    expect(formatDateCell(D, { locale: "ar", calendar: "dual", timeZone: "UTC" })).toEqual({
      text: AR_GREGORIAN,
      title: AR_HIJRI,
    });
  });

  it("never inlines the separator, so a column can't be widened by the preference", () => {
    for (const calendar of ["gregorian", "hijri", "dual"] as const) {
      const { text } = formatDateCell(D, { locale: "ar", calendar, timeZone: "UTC" });
      expect(text).not.toContain("—");
    }
  });

  it("has no title for an absent date", () => {
    expect(formatDateCell(null, { locale: "en", calendar: "dual" })).toEqual({
      text: "—",
      title: undefined,
    });
  });
});

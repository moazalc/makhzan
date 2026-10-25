import { describe, expect, it } from "vitest";
import {
  settingsFormToRaw,
  settingsInputSchema,
} from "@/modules/settings/schema";

// ---------------------------------------------------------------------------
// The preferences form's VALIDATION path, exercised the way the page actually
// runs it: FormData → settingsFormToRaw → settingsInputSchema.
//
// This file exists because of a real outage. `marginPct` shipped as
// /^-?d{1,3}(.d{1,3})?$/ — the backslashes lost — so `d` was the letter d and
// `.` was "any character". No number on earth matched it, and /settings/
// preferences could not be saved at all: every submit came back with
// INVALID_NUMBER on both margin fields, including the seeded default of "0".
//
// The existing policy tests missed it because they hand an already-parsed
// object to `updateSettings`, skipping the schema entirely. Nothing covered the
// boundary the form actually crosses, so these tests do.
// ---------------------------------------------------------------------------

/** A complete, valid submission — the shape the form really posts. */
function form(over: Record<string, string> = {}) {
  const fd = new FormData();
  const base: Record<string, string> = {
    fiscalYearStartMonth: "1",
    timezone: "Africa/Tripoli",
    weekStartDay: "0",
    statementLayout: "COMBINED",
    defaultTaxRate: "0",
    defaultBulkMarginPct: "0",
    defaultRetailMarginPct: "0",
    invoiceFooterAr: "",
    invoiceFooterEn: "",
    showTaxColumn: "on",
    documentPaperSize: "A4",
    allowNegativeStock: "on",
    allowOverdraft: "on",
    lowStockAlertEnabled: "on",
    overdueInvoiceAlertDays: "1",
    defaultPaymentTermsDays: "30",
    loanDueAlertDays: "1",
    defaultLocale: "en",
    defaultTheme: "light",
    defaultCalendar: "gregorian",
    documentCalendar: "gregorian",
    auditRetentionMonths: "24",
  };
  for (const [k, v] of Object.entries({ ...base, ...over })) fd.set(k, v);
  return fd;
}

const parse = (fd: FormData) =>
  settingsInputSchema.safeParse(settingsFormToRaw(fd));

/** Every error code the schema raised, keyed by field. */
function errorsFor(fd: FormData) {
  const result = parse(fd);
  if (result.success) return {};
  const out: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const key = String(issue.path[0]);
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

describe("preferences form validation", () => {
  it("accepts the seeded defaults — the form must save without being touched", () => {
    expect(parse(form()).success).toBe(true);
  });

  // The regression. Each of these round numbers failed under the broken regex.
  it.each(["0", "25", "40.5", "100", "200", "999.999", "-10", "-0.5"])(
    "accepts %s as a margin",
    (value) => {
      expect(
        errorsFor(
          form({ defaultBulkMarginPct: value, defaultRetailMarginPct: value }),
        ),
      ).toEqual({});
    },
  );

  // The user-facing symptom that surfaced the bug: toggling an unrelated
  // checkbox and finding the save blocked by errors on two fields never edited.
  it("saves when a checkbox is unchecked and the margins are left alone", () => {
    const fd = form();
    // An unchecked box submits nothing at all — that is what a browser does.
    fd.delete("showTaxColumn");

    const result = parse(fd);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.showTaxColumn).toBe(false);
  });

  it("still rejects a margin that is not a number", () => {
    expect(
      errorsFor(form({ defaultBulkMarginPct: "abc" })).defaultBulkMarginPct,
    ).toEqual(["INVALID_NUMBER"]);
    // The literal letter the broken pattern used to accept.
    expect(
      errorsFor(form({ defaultBulkMarginPct: "d" })).defaultBulkMarginPct,
    ).toEqual(["INVALID_NUMBER"]);
  });

  it("rejects a margin past what DECIMAL(6,3) can hold", () => {
    expect(
      errorsFor(form({ defaultBulkMarginPct: "1000" })).defaultBulkMarginPct,
    ).toEqual(["INVALID_NUMBER"]);
  });
});

describe("calendar settings", () => {
  it("accepts every calendar for both the screen default and documents", () => {
    for (const calendar of ["gregorian", "hijri", "dual"]) {
      const parsed = settingsInputSchema.safeParse(
        settingsFormToRaw(form({ defaultCalendar: calendar, documentCalendar: calendar })),
      );
      expect(parsed.success).toBe(true);
    }
  });

  it("rejects a calendar the renderer does not know", () => {
    const parsed = settingsInputSchema.safeParse(
      settingsFormToRaw(form({ defaultCalendar: "coptic" })),
    );
    expect(parsed.success).toBe(false);
  });

  it("keeps the two independent — documents may stay Gregorian while screens go Hijri", () => {
    const parsed = settingsInputSchema.safeParse(
      settingsFormToRaw(form({ defaultCalendar: "hijri", documentCalendar: "gregorian" })),
    );
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.defaultCalendar).toBe("hijri");
    expect(parsed.success && parsed.data.documentCalendar).toBe("gregorian");
  });
});

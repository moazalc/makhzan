import { describe, expect, it } from "vitest";
import {
  normalizeName,
  toBool,
  toCountry,
  toEnum,
  toNumber,
  toText,
} from "@/lib/import/coerce";

// ---------------------------------------------------------------------------
// The coercion layer (spec §5, D43). Every case absorbed here is a row the user
// never has to go and fix, so this file is deliberately the largest in the
// import suite — it is where the "no hiccups" promise is actually kept.
//
// Pure functions, no database. `ok: true, value: undefined` means "the cell was
// empty or said nothing", which is NOT an error; `ok: false` means "there is
// something here and I cannot tell what you meant", which is.
// ---------------------------------------------------------------------------

/** Unwrap a success, failing loudly if it wasn't one. */
function val<T>(parsed: { ok: true; value: T | undefined } | { ok: false; code: string }) {
  if (!parsed.ok) throw new Error(`expected success, got ${parsed.code}`);
  return parsed.value;
}

describe("toNumber", () => {
  it("passes a real number through", () => {
    expect(val(toNumber(1250))).toBe("1250");
  });

  it("keeps a fractional number's decimals", () => {
    expect(val(toNumber(12.5))).toBe("12.5");
  });

  it("reads a plain numeric string", () => {
    expect(val(toNumber("1250"))).toBe("1250");
  });

  // --- separators ---------------------------------------------------------

  it("strips English thousands separators", () => {
    expect(val(toNumber("1,250.00"))).toBe("1250.00");
  });

  it("reads the European convention, where the comma is the decimal", () => {
    // Excel in a comma-decimal locale writes this, and it is the single most
    // dangerous cell in the file: read naively it is 1.25, off by a thousand.
    expect(val(toNumber("1.250,00"))).toBe("1250.00");
  });

  it("treats a lone comma before two digits as a decimal point", () => {
    expect(val(toNumber("1,25"))).toBe("1.25");
  });

  it("treats a lone comma before three digits as a grouper", () => {
    expect(val(toNumber("1,250"))).toBe("1250");
  });

  it("strips repeated groupers", () => {
    expect(val(toNumber("12,345,678"))).toBe("12345678");
  });

  it("strips spaces used as groupers, including non-breaking ones", () => {
    expect(val(toNumber("1 250"))).toBe("1250");
    expect(val(toNumber("1 250"))).toBe("1250");
  });

  it("strips the Arabic thousands separator", () => {
    expect(val(toNumber("1٬250"))).toBe("1250");
  });

  // --- digits -------------------------------------------------------------

  it("reads Arabic-Indic digits", () => {
    expect(val(toNumber("١٢٥٠"))).toBe("1250");
  });

  it("reads Eastern Arabic-Indic (Persian) digits", () => {
    expect(val(toNumber("۱۲۵۰"))).toBe("1250");
  });

  it("reads Arabic-Indic digits with an Arabic decimal separator", () => {
    expect(val(toNumber("١٢٫٥"))).toBe("12.5");
  });

  // --- currency -----------------------------------------------------------

  it("strips a leading currency symbol", () => {
    expect(val(toNumber("$12.50"))).toBe("12.50");
  });

  it("strips a trailing currency name", () => {
    expect(val(toNumber("12.50 د.ل"))).toBe("12.50");
  });

  it("strips a trailing currency code", () => {
    expect(val(toNumber("1,250.00 LYD"))).toBe("1250.00");
  });

  // --- sign ---------------------------------------------------------------

  it("reads a leading minus", () => {
    expect(val(toNumber("-1250"))).toBe("-1250");
  });

  it("reads a trailing minus, which some exports emit", () => {
    expect(val(toNumber("1250-"))).toBe("-1250");
  });

  it("reads accounting parentheses as negative", () => {
    expect(val(toNumber("(1,250)"))).toBe("-1250");
  });

  // --- absence ------------------------------------------------------------

  it.each([
    ["an empty string", ""],
    ["whitespace", "   "],
    ["a hyphen placeholder", "-"],
    ["an em-dash placeholder", "—"],
    ["N/A", "N/A"],
    ["n/a lowercase", "n/a"],
    ["the Arabic 'unspecified'", "غير محدد"],
  ])("treats %s as absent rather than an error", (_label, raw) => {
    expect(val(toNumber(raw))).toBeUndefined();
  });

  it("treats null and undefined as absent", () => {
    expect(val(toNumber(null))).toBeUndefined();
    expect(val(toNumber(undefined))).toBeUndefined();
  });

  it("reads zero as zero, not as absent", () => {
    expect(val(toNumber("0"))).toBe("0");
    expect(val(toNumber(0))).toBe("0");
  });

  // --- genuine failures ---------------------------------------------------

  it("refuses text that is not a number", () => {
    expect(toNumber("abc")).toEqual({ ok: false, code: "INVALID_NUMBER" });
  });

  it("refuses a number with two decimal points", () => {
    expect(toNumber("12.5.6")).toEqual({ ok: false, code: "INVALID_NUMBER" });
  });

  it("refuses a number with text attached that is not a currency", () => {
    expect(toNumber("12 boxes")).toEqual({ ok: false, code: "INVALID_NUMBER" });
  });
});

describe("toEnum", () => {
  const UNIT = [
    { value: "PIECE", label: { en: "Piece", ar: "قطعة" }, aliases: ["pc", "pcs", "each", "حبة"] },
    { value: "KG", label: { en: "Kilogram", ar: "كيلوغرام" }, aliases: ["kg", "كغ"] },
  ];

  it("accepts the stored value itself", () => {
    expect(val(toEnum("PIECE", UNIT))).toBe("PIECE");
  });

  it("accepts the English label in any case", () => {
    expect(val(toEnum("piece", UNIT))).toBe("PIECE");
    expect(val(toEnum("Piece", UNIT))).toBe("PIECE");
  });

  it("accepts the Arabic label", () => {
    expect(val(toEnum("قطعة", UNIT))).toBe("PIECE");
  });

  it("accepts an alias in either language", () => {
    expect(val(toEnum("pcs", UNIT))).toBe("PIECE");
    expect(val(toEnum("حبة", UNIT))).toBe("PIECE");
  });

  it("ignores surrounding whitespace", () => {
    expect(val(toEnum("  kg  ", UNIT))).toBe("KG");
  });

  it("treats an empty cell as absent", () => {
    expect(val(toEnum("", UNIT))).toBeUndefined();
  });

  it("refuses a value it does not recognise", () => {
    expect(toEnum("widget", UNIT)).toEqual({ ok: false, code: "INVALID_OPTION" });
  });
});

describe("toBool", () => {
  it.each([true, "yes", "Yes", "y", "true", "TRUE", "1", "نعم", "✓"])(
    "reads %s as true",
    (raw) => {
      expect(val(toBool(raw))).toBe(true);
    },
  );

  it.each([false, "no", "n", "false", "0", "لا", "✗"])("reads %s as false", (raw) => {
    expect(val(toBool(raw))).toBe(false);
  });

  it("treats an empty cell as absent, not as false", () => {
    // The difference matters: `forSale` defaults to true, so an unmapped or
    // blank column must fall back to the default rather than turning it off.
    expect(val(toBool(""))).toBeUndefined();
    expect(val(toBool(null))).toBeUndefined();
  });

  it("refuses something that is not a yes or a no", () => {
    expect(toBool("maybe")).toEqual({ ok: false, code: "INVALID_BOOLEAN" });
  });
});

describe("toCountry", () => {
  it("passes an ISO alpha-2 code through", () => {
    expect(val(toCountry("LY"))).toBe("LY");
  });

  it("upper-cases a lowercase code", () => {
    expect(val(toCountry("ly"))).toBe("LY");
  });

  it("reads the English country name", () => {
    expect(val(toCountry("Libya"))).toBe("LY");
  });

  it("reads the Arabic country name", () => {
    expect(val(toCountry("ليبيا"))).toBe("LY");
  });

  it("reads a name needing normalisation", () => {
    expect(val(toCountry("  germany "))).toBe("DE");
  });

  it("treats an empty cell as absent", () => {
    expect(val(toCountry(""))).toBeUndefined();
  });

  it("refuses a country that does not exist", () => {
    expect(toCountry("Atlantis")).toEqual({ ok: false, code: "INVALID_COUNTRY" });
  });

  it("refuses a two-letter string that is not a real code", () => {
    // "XX" would otherwise sail through the pass-through branch and land a
    // meaningless code in the column.
    expect(toCountry("XX")).toEqual({ ok: false, code: "INVALID_COUNTRY" });
  });
});

describe("normalizeName", () => {
  // The D50 key. Matching only — the stored name is always the user's original.

  it("trims and casefolds", () => {
    expect(normalizeName("Bosch ")).toBe(normalizeName("BOSCH"));
  });

  it("collapses internal whitespace", () => {
    expect(normalizeName("Delphi  Automotive")).toBe(normalizeName("Delphi Automotive"));
  });

  it("strips tatweel, so a stretched name is the same brand", () => {
    expect(normalizeName("بـــوش")).toBe(normalizeName("بوش"));
  });

  it("unifies the alef forms", () => {
    expect(normalizeName("الأمل")).toBe(normalizeName("الامل"));
    expect(normalizeName("إبراهيم")).toBe(normalizeName("ابراهيم"));
  });

  it("unifies alef maqsura with ya", () => {
    expect(normalizeName("مصطفى")).toBe(normalizeName("مصطفي"));
  });

  it("unifies ta marbuta with ha", () => {
    expect(normalizeName("شركة")).toBe(normalizeName("شركه"));
  });

  it("strips Arabic diacritics", () => {
    expect(normalizeName("بُوش")).toBe(normalizeName("بوش"));
  });

  it("keeps genuinely different names apart", () => {
    // The guard against over-normalising: بوش and بوشر must not collapse, which
    // is exactly what a fuzzy score would do and why D50 refuses one.
    expect(normalizeName("بوش")).not.toBe(normalizeName("بوشر"));
    expect(normalizeName("Bosch")).not.toBe(normalizeName("Bosche"));
  });
});

describe("toText", () => {
  it("trims", () => {
    expect(val(toText("  Brake pad  "))).toBe("Brake pad");
  });

  it("treats an empty cell as absent", () => {
    expect(val(toText("   "))).toBeUndefined();
  });

  it("stringifies a number, because a part number is often stored as one", () => {
    // 4711130266 arrives from exceljs as a number; storing "4.71113e+9" would
    // destroy the single most-used lookup key in the catalogue.
    expect(val(toText(4711130266))).toBe("4711130266");
  });

  it("does not put a number into exponential notation", () => {
    expect(val(toText(123456789012345))).toBe("123456789012345");
  });
});

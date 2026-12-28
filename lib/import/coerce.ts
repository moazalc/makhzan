import { CURRENCIES, CURRENCY_CODES } from "@/lib/currencies";
import { COUNTRY_CODES } from "@/lib/countries";

// ---------------------------------------------------------------------------
// Coercion — turning what is in the cell into what we mean (spec §5, D43).
//
// This is where the import's promise is actually kept. Every case absorbed here
// is a row the user never has to go back to Excel and fix, and the list is not
// speculative: it is what real catalogue files contain. A price column in a file
// maintained by three people over six years holds "1,250.00", "1.250,00",
// "١٢٥٠", "$12.50", "12.50 د.ل", "(1,250)" and "غير محدد", and all seven mean
// something a person would read without hesitating.
//
// The one distinction the whole module turns on:
//
//   { ok: true, value: undefined }  the cell says nothing. NOT an error.
//   { ok: false, code }             the cell says something I cannot read.
//
// Conflating them is what makes an import report three hundred errors for a
// file whose optional columns are simply blank.
//
// Pure, and deliberately not `server-only`: the same functions run in the
// review screen. No database, no locale state, no I/O.
// ---------------------------------------------------------------------------

/** What a spreadsheet cell can hold once the reader has done its work. */
export type CellValue = string | number | boolean | Date | null | undefined;

export type Parsed<T> =
  | { ok: true; value: T | undefined }
  | { ok: false; code: string };

const ok = <T>(value: T | undefined): Parsed<T> => ({ ok: true, value });
const fail = <T>(code: string): Parsed<T> => ({ ok: false, code });
const ABSENT = { ok: true as const, value: undefined };

/**
 * Cells that hold a placeholder rather than a value. A person filling a
 * spreadsheet writes "-" where they mean "I don't know", and reading that as a
 * failure would flag half a catalogue.
 */
const ABSENT_TOKENS = new Set([
  "-",
  "--",
  "—",
  "–",
  "n/a",
  "na",
  "n\\a",
  "#n/a",
  "null",
  "none",
  "غير محدد",
  "غير معروف",
  "لا يوجد",
  "بدون",
]);

// --- digits -----------------------------------------------------------------

// Arabic-Indic (U+0660..0669) and Eastern Arabic-Indic / Persian (U+06F0..06F9).
const ARABIC_INDIC = /[٠-٩۰-۹]/g;

function asciiDigit(char: string): string {
  const code = char.codePointAt(0)!;
  const base = code >= 0x06f0 ? 0x06f0 : 0x0660;
  return String(code - base);
}

/**
 * Arabic-Indic digits to ASCII, plus the two Arabic separators that travel with
 * them: U+066B is the decimal separator and U+066C the thousands one.
 */
function normalizeDigits(input: string): string {
  return input
    .replace(ARABIC_INDIC, asciiDigit)
    .replace(/٫/g, ".")
    .replace(/٬/g, "");
}

// --- numbers ----------------------------------------------------------------

/**
 * Currency markers to strip before the number is read. Built from the app's own
 * currency table so adding a currency does not silently break its column, plus
 * the symbols and words that appear in files regardless of what the app
 * supports.
 *
 * Stripped BEFORE any decimal-separator reasoning, because "د.ل" contains a dot
 * and would otherwise be mistaken for one.
 */
const CURRENCY_MARKERS: string[] = [
  ...CURRENCY_CODES,
  ...CURRENCIES.map((c) => c.symbolAr),
  "$",
  "€",
  "£",
  "¥",
  "₪",
  "ر.س",
  "ج.م",
  "د.ت",
  "دينار",
  "دولار",
  "درهم",
  "ريال",
  "ليرة",
  "جنيه",
  "يورو",
  "يوان",
];

function stripCurrency(input: string): string {
  let out = input;
  for (const marker of CURRENCY_MARKERS) {
    // Not a regex: the markers contain "." and "$", and escaping each of them
    // buys nothing over a plain substring replace.
    while (out.includes(marker)) out = out.replace(marker, " ");
  }
  return out;
}

/** `String(n)` but never in exponential notation. */
function numberToString(value: number): string {
  if (!Number.isFinite(value)) return "";
  const plain = String(value);
  if (!plain.includes("e") && !plain.includes("E")) return plain;
  // Beyond 1e21 JS switches notation; a part number or a quantity that large is
  // not real, but writing "1e+21" into a Decimal column would be worse.
  return value.toFixed(20).replace(/\.?0+$/, "");
}

/**
 * Are these the parts of a thousands-grouped integer? "1|250|000" yes,
 * "12|5|6" no. Without this check any repeated separator would be read as
 * grouping, and "12.5.6" — which is not a number at all — would quietly become
 * 1256.
 */
function isGrouped(parts: string[]): boolean {
  if (parts.length < 2) return false;
  if (!/^\d{1,3}$/.test(parts[0])) return false;
  return parts.slice(1).every((part) => /^\d{3}$/.test(part));
}

/**
 * Resolve which of "." and "," is the decimal point, and remove the other.
 *
 * The rules, in the order a person reads them:
 *  - both present → the LAST one is the decimal, whichever it is
 *  - only commas → a single comma trailed by one or two digits is a decimal
 *    ("1,25"); otherwise it is grouping, if it groups properly
 *  - only dots → a single dot is a decimal, which is the English default and
 *    the safer guess; repeated dots are grouping, if they group properly
 *
 * Anything that fits none of them is returned UNCHANGED, so the caller's
 * validation rejects it rather than this function inventing a number.
 */
function resolveSeparators(input: string): string {
  const lastDot = input.lastIndexOf(".");
  const lastComma = input.lastIndexOf(",");

  if (lastDot >= 0 && lastComma >= 0) {
    const decimalAt = Math.max(lastDot, lastComma);
    const grouper = lastDot > lastComma ? "," : ".";
    const whole = input.slice(0, decimalAt);
    const fraction = input.slice(decimalAt + 1);
    if (!/^\d+$/.test(fraction)) return input;
    const groups = whole.split(grouper);
    if (groups.length > 1 && !isGrouped(groups)) return input;
    return `${groups.join("")}.${fraction}`;
  }

  if (lastComma >= 0) {
    const parts = input.split(",");
    if (parts.length === 2 && /^\d{1,2}$/.test(parts[1])) return parts.join(".");
    return isGrouped(parts) ? parts.join("") : input;
  }

  const dots = input.split(".");
  if (dots.length <= 2) return input;
  return isGrouped(dots) ? dots.join("") : input;
}

/**
 * A number, however it was written. Returns a plain decimal STRING rather than
 * a JS number: every numeric column downstream is a Prisma `Decimal`, and
 * routing through a float would round money on the way past.
 */
export function toNumber(raw: CellValue): Parsed<string> {
  if (raw === null || raw === undefined) return ABSENT;
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? ok(numberToString(raw)) : fail("INVALID_NUMBER");
  }
  if (typeof raw === "boolean" || raw instanceof Date) return fail("INVALID_NUMBER");

  let s = normalizeDigits(raw).trim();
  if (s === "") return ABSENT;
  if (ABSENT_TOKENS.has(s.toLowerCase())) return ABSENT;

  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }

  s = stripCurrency(s).trim();

  if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1);
  }
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }

  // Every flavour of space, including the non-breaking one Excel emits and the
  // narrow no-break space some locales group with.
  s = s.replace(/[\s   ]/g, "");
  if (s === "") return raw.trim() === "" ? ABSENT : fail("INVALID_NUMBER");

  s = resolveSeparators(s);
  if (!/^\d+(\.\d+)?$/.test(s)) return fail("INVALID_NUMBER");

  // "-0" is a number nobody means.
  if (negative && /^0(\.0+)?$/.test(s)) negative = false;
  return ok(negative ? `-${s}` : s);
}

// --- text -------------------------------------------------------------------

/**
 * Text, trimmed, with an empty cell meaning absent.
 *
 * The number branch is not incidental: `alternativeNumber` and `oemNumber` are
 * the catalogue's most-used lookup keys and they are digits, so Excel stores
 * them as numbers. Letting `String()` render one as "4.71113e+9" would destroy
 * the column quietly.
 */
export function toText(raw: CellValue): Parsed<string> {
  if (raw === null || raw === undefined) return ABSENT;
  if (raw instanceof Date) return ok(raw.toISOString().slice(0, 10));
  if (typeof raw === "number") {
    const s = numberToString(raw);
    return s === "" ? ABSENT : ok(s);
  }
  const s = String(raw).trim();
  return s === "" ? ABSENT : ok(s);
}

// --- enums ------------------------------------------------------------------

export type EnumOption = {
  value: string;
  label: { en: string; ar: string };
  /** Everything a person might type instead of the label, either language. */
  aliases?: string[];
};

/**
 * One of a fixed set, matched by its stored value, either localised label, or
 * any alias. Case- and whitespace-insensitive, and Arabic-normalised, so
 * "قطعه" finds "قطعة".
 */
export function toEnum(raw: CellValue, options: EnumOption[]): Parsed<string> {
  const text = toText(raw);
  if (!text.ok) return text;
  if (text.value === undefined) return ABSENT;
  if (ABSENT_TOKENS.has(text.value.toLowerCase())) return ABSENT;

  const needle = normalizeName(text.value);
  for (const option of options) {
    const candidates = [
      option.value,
      option.label.en,
      option.label.ar,
      ...(option.aliases ?? []),
    ];
    if (candidates.some((c) => normalizeName(c) === needle)) return ok(option.value);
  }
  return fail("INVALID_OPTION");
}

// --- booleans ---------------------------------------------------------------

const TRUE_TOKENS = new Set(["yes", "y", "true", "t", "1", "نعم", "✓", "✔", "x", "صح"]);
const FALSE_TOKENS = new Set(["no", "n", "false", "f", "0", "لا", "✗", "✘", "خطأ"]);

/**
 * A yes or a no. An empty cell is absent rather than false, which matters:
 * `forSale` defaults to true, so a blank column must fall through to the
 * default instead of switching every product off.
 */
export function toBool(raw: CellValue): Parsed<boolean> {
  if (typeof raw === "boolean") return ok(raw);
  const text = toText(raw);
  if (!text.ok) return text;
  if (text.value === undefined) return ABSENT;

  const token = normalizeName(text.value);
  if (ABSENT_TOKENS.has(token)) return ABSENT;
  if (TRUE_TOKENS.has(token)) return ok(true);
  if (FALSE_TOKENS.has(token)) return ok(false);
  return fail("INVALID_BOOLEAN");
}

// --- countries --------------------------------------------------------------

/**
 * Country names to ISO codes, in both languages.
 *
 * `lib/countries.ts` deliberately stores codes only and derives display names
 * with `Intl.DisplayNames`, so that 200+ names in two languages are never
 * hand-maintained. The reverse map is built the same way — once, lazily — which
 * keeps that decision intact rather than reintroducing the table it exists to
 * avoid.
 */
let countryIndex: Map<string, string> | null = null;

function countryNames(): Map<string, string> {
  if (countryIndex) return countryIndex;
  const index = new Map<string, string>();
  for (const locale of ["en", "ar"] as const) {
    let display: Intl.DisplayNames;
    try {
      display = new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      continue; // an ICU-less runtime; codes still work
    }
    for (const code of COUNTRY_CODES) {
      const name = display.of(code);
      if (name && name !== code) index.set(normalizeName(name), code);
    }
  }
  countryIndex = index;
  return index;
}

const COUNTRY_SET = new Set<string>(COUNTRY_CODES);

export function toCountry(raw: CellValue): Parsed<string> {
  const text = toText(raw);
  if (!text.ok) return text;
  if (text.value === undefined) return ABSENT;
  if (ABSENT_TOKENS.has(text.value.toLowerCase())) return ABSENT;

  const value = text.value.trim();
  // A code only counts if it is a real one — "XX" would otherwise sail through
  // and land a meaningless country on the product.
  if (value.length === 2 && COUNTRY_SET.has(value.toUpperCase())) {
    return ok(value.toUpperCase());
  }

  const found = countryNames().get(normalizeName(value));
  return found ? ok(found) : fail("INVALID_COUNTRY");
}

// --- name normalisation -----------------------------------------------------

// Harakat and the superscript alef (U+0670) — decoration, never identity.
const ARABIC_DIACRITICS = /[ً-ٰٟ]/g;
// Tatweel: a typographic stretch, "بـــوش" is "بوش".
const TATWEEL = /ـ/g;

/**
 * The matching key for a name (D50).
 *
 * Used to decide whether two spellings are the same manufacturer or category —
 * and for nothing else. What gets STORED is always the user's own text; this is
 * only ever the key it is looked up by.
 *
 * Normalise-then-exact rather than fuzzy-scored, deliberately. A score that
 * decides "بوش" is "بوشر" at 0.85 produces a merge the user cannot undo, and
 * failing to match simply means one extra row in the "will create" list, which
 * they can fix in a click.
 */
export function normalizeName(input: string): string {
  return input
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS, "")
    .replace(TATWEEL, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .toLowerCase()
    .replace(/[\s ]+/g, " ")
    .trim();
}

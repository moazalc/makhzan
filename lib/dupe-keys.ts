// Normalized comparison keys for duplicate detection.
//
// A duplicate in this business is almost never a misspelling — it is the same
// name typed with a different keyboard habit. `محمد علي` and `محمد  على` are
// one customer; so are `Libya Oil` and `LIBYA OIL`. Folding those differences
// into one key turns "is this a duplicate" into an indexed equality check,
// which is why there is no fuzzy matching here and no `pg_trgm`: the failures
// worth catching are exact once normalized, and similarity scoring buys false
// positives that a user learns to click past.
//
// Pure and dependency-free so it can be pinned by tests and reused by the
// backfill script. See tests/dupe-keys.test.ts for the rules, each named.

// Vowel marks, the superscript alef, and the Quranic annotation marks. All
// optional in ordinary writing, so their presence says nothing about identity.
const DIACRITICS = /[ً-ٰٟۖ-ۭ]/g;

// ـ, the keyboard stretch character. Decorative by definition.
const TATWEEL = /ـ/g;

// Letters that differ only by a mark people omit, add, or get from a different
// keyboard layout. Folding is one-way and lossy on purpose: the key is only
// ever compared to another key, never shown to anyone.
const LETTER_FOLDS: Record<string, string> = {
  "آ": "ا", // آ → ا
  "أ": "ا", // أ → ا
  "إ": "ا", // إ → ا
  "ٱ": "ا", // ٱ → ا
  "ة": "ه", // ة → ه
  "ى": "ي", // ى → ي
  "ؤ": "و", // ؤ → و
  "ئ": "ي", // ئ → ي
};

// Arabic-Indic (٠-٩) and Extended Arabic-Indic (۰-۹) digits. `مخزن ٢` and
// `مخزن 2` are the same warehouse typed on two keyboards.
const ARABIC_DIGIT_BASES = [0x0660, 0x06f0];

const CHAR_FOLDS: Record<string, string> = { ...LETTER_FOLDS };
for (const base of ARABIC_DIGIT_BASES) {
  for (let d = 0; d <= 9; d++) {
    CHAR_FOLDS[String.fromCodePoint(base + d)] = String(d);
  }
}

const FOLDABLE = new RegExp(`[${Object.keys(CHAR_FOLDS).join("")}]`, "g");

// Just the digits, without the letter foldings above. Exported because two
// unrelated jobs need exactly this and nothing else: `phoneKey` below, and
// `phoneDigits` in lib/search.ts, whose `\D` strip would otherwise DELETE an
// Arabic-Indic numeral instead of converting it — which reads as "no such
// customer" rather than as an error.
const DIGIT_FOLDS: Record<string, string> = {};
for (const base of ARABIC_DIGIT_BASES) {
  for (let d = 0; d <= 9; d++) {
    DIGIT_FOLDS[String.fromCodePoint(base + d)] = String(d);
  }
}
const DIGIT_FOLDABLE = new RegExp(`[${Object.keys(DIGIT_FOLDS).join("")}]`, "g");

/**
 * Every digit written as an ASCII digit. NFKC first, which also settles the
 * fullwidth forms (０-９) that arrive by copy-paste.
 *
 * Leaves everything that is not a digit alone — callers strip or keep the rest
 * according to what they are doing, and they do not agree about that.
 */
export function foldDigits(input: string): string {
  return input.normalize("NFKC").replace(DIGIT_FOLDABLE, (ch) => DIGIT_FOLDS[ch]);
}

/**
 * The comparison key for a name or product label. Empty string for absent
 * input, so a party with no name can never "match" another with no name.
 */
export function nameKey(input: string | null | undefined): string {
  if (!input) return "";
  return (
    input
      // NFKC first: it resolves the presentation forms and ligatures that
      // arrive by copy-paste from PDFs and old systems (ﻻ → لا) into the
      // ordinary letters every rule below is written against.
      .normalize("NFKC")
      .replace(DIACRITICS, "")
      .replace(TATWEEL, "")
      .replace(FOLDABLE, (ch) => CHAR_FOLDS[ch])
      .toLowerCase()
      // Everything that is not a letter or a digit becomes a word break —
      // hyphens, dots, slashes, both commas, and whitespace itself, collapsed
      // in one pass. `Al-Nour` and `Al Nour` are one company; the difference is
      // a typing habit, not a name.
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
  );
}

// How much of a phone number identifies the subscriber. Nine covers a Libyan
// mobile without its trunk zero (91 234 5678) and is short enough to survive a
// country code being present on one copy and absent on the other.
const PHONE_SIGNIFICANT = 9;

// Below this, a "number" is an extension or a fragment, and two parties sharing
// one is not evidence of anything.
const PHONE_MIN = 6;

/**
 * The comparison key for a phone number: its last nine digits. Empty string
 * when there are too few digits to identify anybody, which — like `nameKey` —
 * means it can never match.
 *
 * Related to but deliberately not `phoneDigits` in lib/search.ts, which strips
 * leading zeros and leaves the rest for callers to compare END-FIRST. That
 * shape suits a search box and cannot be indexed for equality; this one is a
 * fixed-length key precisely so it can be. The two share `foldDigits` and
 * nothing else — they answer different questions and should stay separate.
 */
export function phoneKey(input: string | null | undefined): string {
  if (!input) return "";
  const digits = foldDigits(input).replace(/\D/g, "");
  if (digits.length < PHONE_MIN) return "";
  return digits.slice(-PHONE_SIGNIFICANT);
}

// Below this a "code" is a placeholder somebody typed to get past a form, and
// two parts sharing it says nothing.
const CODE_MIN = 3;

/**
 * The comparison key for a part identifier — OEM number, alternative number,
 * barcode. Alphanumerics only, upper-cased. Empty when too short to identify.
 */
export function codeKey(input: string | null | undefined): string {
  if (!input) return "";
  const key = input
    .normalize("NFKC")
    .replace(FOLDABLE, (ch) => CHAR_FOLDS[ch])
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .toUpperCase();
  return key.length < CODE_MIN ? "" : key;
}

/**
 * The comparison key for an email address: trimmed and lower-cased, and
 * nothing else. It deliberately does NOT go through `nameKey` — the dots and
 * the `@` are what make an address an address, and folding them to spaces
 * would let two different mailboxes share a key.
 */
export function emailKey(input: string | null | undefined): string {
  if (!input) return "";
  return input.trim().toLowerCase();
}

// --- The encoding -----------------------------------------------------------

/**
 * What a stored key came from. `code` covers OEM numbers, alternative numbers
 * and barcodes together on purpose — the same part number gets typed into
 * whichever of the three boxes the person was looking at, so splitting them
 * into three kinds would miss the commonest duplicate there is.
 */
export type DupeKind = "name" | "phone" | "email" | "code";

const NORMALIZERS: Record<DupeKind, (input: string | null | undefined) => string> = {
  name: nameKey,
  phone: phoneKey,
  email: emailKey,
  code: codeKey,
};

/**
 * One stored key: the value normalized for its kind, prefixed with that kind.
 * Null when the value normalizes to nothing — a key that is never stored can
 * never match, which is how a party with no phone avoids matching every other
 * party with no phone.
 */
export function dupeKey(kind: DupeKind, value: string | null | undefined): string | null {
  const normalized = NORMALIZERS[kind](value);
  return normalized ? `${kind}:${normalized}` : null;
}

/**
 * The inverse, for turning a matched key back into something a warning can
 * name. Null for anything unrecognised, so a row written by a different
 * version of this file is dropped from the message rather than crashing it.
 */
export function parseDupeKey(key: string): { kind: DupeKind; value: string } | null {
  const colon = key.indexOf(":");
  if (colon < 1) return null;
  const kind = key.slice(0, colon);
  if (!(kind in NORMALIZERS)) return null;
  const value = key.slice(colon + 1);
  return value ? { kind: kind as DupeKind, value } : null;
}

/**
 * The distinct kinds among a row's stored keys that the submission also
 * produced — what turns "this row matched" into "it matched on the phone
 * number". Lives here rather than in either module because both duplicate
 * finders need exactly this and neither should import the other.
 */
export function matchedKinds(stored: string[], submitted: Set<string>): DupeKind[] {
  const kinds = stored
    .filter((key) => submitted.has(key))
    .map((key) => parseDupeKey(key)?.kind)
    .filter((kind): kind is DupeKind => kind !== undefined);
  return [...new Set(kinds)];
}

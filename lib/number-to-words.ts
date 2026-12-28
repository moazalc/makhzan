// An amount spelled out in words, for the cash voucher.
//
// Why this exists: a hand-written Libyan سند قبض always carries the amount in
// words, because digits can be altered with a pen and words cannot. If the two
// ever disagree, the words are what a dispute is settled on. Printing only the
// figures leaves the alterable half on the paper.
//
// The words are GENERATED, not translated, so this is a function and not a key
// in lib/i18n/dictionaries. It is pure — no database, no settings, no locale
// side channels — and every branch of it is pinned by tests/money/
// number-to-words.test.ts, which is the actual deliverable: a number-to-words
// that is subtly wrong produces a document that looks authoritative and states
// the wrong number.

import type { Locale } from "@/lib/i18n/config";
import { getCurrency, type CurrencyCode } from "@/lib/currencies";

/** The largest amount we will spell. Above this the scale words run out. */
const MAX = 999_999_999_999;

export class AmountOutOfRangeError extends Error {
  constructor(readonly value: number) {
    super(`AMOUNT_OUT_OF_RANGE: ${value}`);
    this.name = "AmountOutOfRangeError";
  }
}

// ---------------------------------------------------------------------------
// Currency vocabulary
// ---------------------------------------------------------------------------

type EnglishNoun = { one: string; many: string };

/**
 * A counted noun in Arabic, in every form the number in front of it can demand.
 * Which one applies is decided by `arCounted` below, not by the caller.
 */
type ArabicNoun = {
  /** دينار — the bare singular, used for 1 (as `دينار واحد`). */
  one: string;
  /** ديناران — the dual, which replaces "two" entirely. */
  dual: string;
  /** دنانير — the broken plural, for counts whose last two digits are 3–10. */
  plural: string;
  /** ديناراً — the singular accusative (تمييز), for last-two-digits 11–99. */
  accusative: string;
  /** دينار — the singular genitive, after round hundreds and thousands. */
  genitive: string;
  /** ليرة, هللة: the number in front of it takes the other gender's form. */
  feminine?: true;
};

type CurrencyWords = {
  en: { unit: EnglishNoun; sub: EnglishNoun };
  ar: { unit: ArabicNoun; sub: ArabicNoun };
};

// Note LYD's subunit: officially the dinar divides into 1000, but Makhzan
// renders it at 2 decimals by product decision and the hundredth is what people
// actually say — قرش, "piastre". Not درهم, which belongs to the AED entry below.
const WORDS: Record<CurrencyCode, CurrencyWords> = {
  LYD: {
    en: {
      unit: { one: "dinar", many: "dinars" },
      sub: { one: "piastre", many: "piastres" },
    },
    ar: {
      unit: {
        one: "دينار",
        dual: "ديناران",
        plural: "دنانير",
        accusative: "ديناراً",
        genitive: "دينار",
      },
      sub: {
        one: "قرش",
        dual: "قرشان",
        plural: "قروش",
        accusative: "قرشاً",
        genitive: "قرش",
      },
    },
  },
  USD: {
    en: {
      unit: { one: "dollar", many: "dollars" },
      sub: { one: "cent", many: "cents" },
    },
    ar: {
      unit: {
        one: "دولار",
        dual: "دولاران",
        plural: "دولارات",
        accusative: "دولاراً",
        genitive: "دولار",
      },
      sub: {
        one: "سنت",
        dual: "سنتان",
        plural: "سنتات",
        accusative: "سنتاً",
        genitive: "سنت",
      },
    },
  },
  AED: {
    en: {
      unit: { one: "dirham", many: "dirhams" },
      // "fils" is invariant in English; one fils, two fils.
      sub: { one: "fils", many: "fils" },
    },
    ar: {
      unit: {
        one: "درهم",
        dual: "درهمان",
        plural: "دراهم",
        accusative: "درهماً",
        genitive: "درهم",
      },
      sub: {
        one: "فلس",
        dual: "فلسان",
        plural: "فلوس",
        accusative: "فلساً",
        genitive: "فلس",
      },
    },
  },
  EUR: {
    en: {
      unit: { one: "euro", many: "euros" },
      sub: { one: "cent", many: "cents" },
    },
    ar: {
      unit: {
        one: "يورو",
        dual: "اثنان يورو",
        plural: "يورو",
        accusative: "يورو",
        genitive: "يورو",
      },
      sub: {
        one: "سنت",
        dual: "سنتان",
        plural: "سنتات",
        accusative: "سنتاً",
        genitive: "سنت",
      },
    },
  },
  GBP: {
    en: {
      unit: { one: "pound sterling", many: "pounds sterling" },
      sub: { one: "penny", many: "pence" },
    },
    ar: {
      unit: {
        one: "جنيه إسترليني",
        dual: "جنيهان إسترلينيان",
        plural: "جنيهات إسترلينية",
        accusative: "جنيهاً إسترلينياً",
        genitive: "جنيه إسترليني",
      },
      sub: {
        one: "بنس",
        dual: "بنسان",
        plural: "بنسات",
        accusative: "بنساً",
        genitive: "بنس",
      },
    },
  },
  SAR: {
    en: {
      unit: { one: "riyal", many: "riyals" },
      sub: { one: "halala", many: "halalas" },
    },
    ar: {
      unit: {
        one: "ريال",
        dual: "ريالان",
        plural: "ريالات",
        accusative: "ريالاً",
        genitive: "ريال",
      },
      sub: {
        one: "هللة",
        dual: "هللتان",
        plural: "هللات",
        accusative: "هللةً",
        genitive: "هللة",
        feminine: true,
      },
    },
  },
  QAR: {
    en: {
      unit: { one: "riyal", many: "riyals" },
      sub: { one: "dirham", many: "dirhams" },
    },
    ar: {
      unit: {
        one: "ريال",
        dual: "ريالان",
        plural: "ريالات",
        accusative: "ريالاً",
        genitive: "ريال",
      },
      sub: {
        one: "درهم",
        dual: "درهمان",
        plural: "دراهم",
        accusative: "درهماً",
        genitive: "درهم",
      },
    },
  },
  EGP: {
    en: {
      unit: { one: "Egyptian pound", many: "Egyptian pounds" },
      sub: { one: "piastre", many: "piastres" },
    },
    ar: {
      unit: {
        one: "جنيه مصري",
        dual: "جنيهان مصريان",
        plural: "جنيهات مصرية",
        accusative: "جنيهاً مصرياً",
        genitive: "جنيه مصري",
      },
      sub: {
        one: "قرش",
        dual: "قرشان",
        plural: "قروش",
        accusative: "قرشاً",
        genitive: "قرش",
      },
    },
  },
  TRY: {
    en: {
      unit: { one: "lira", many: "liras" },
      sub: { one: "kurus", many: "kurus" },
    },
    ar: {
      unit: {
        one: "ليرة",
        dual: "ليرتان",
        plural: "ليرات",
        accusative: "ليرةً",
        genitive: "ليرة",
        feminine: true,
      },
      sub: {
        one: "قرش",
        dual: "قرشان",
        plural: "قروش",
        accusative: "قرشاً",
        genitive: "قرش",
      },
    },
  },
  CNY: {
    en: {
      unit: { one: "yuan", many: "yuan" },
      sub: { one: "fen", many: "fen" },
    },
    ar: {
      unit: {
        one: "يوان",
        dual: "يوانان",
        plural: "يوانات",
        accusative: "يواناً",
        genitive: "يوان",
      },
      sub: {
        one: "فين",
        dual: "فينان",
        plural: "فينات",
        accusative: "فيناً",
        genitive: "فين",
      },
    },
  },
};

// Compile-time drift guard, in the spirit of the one at the foot of
// lib/currencies.ts: adding a currency to the Prisma enum without giving it
// word forms here stops the build rather than printing a blank noun onto a
// signed voucher.
type _MissingWords = Exclude<CurrencyCode, keyof typeof WORDS>;
const _noneMissing: [_MissingWords] extends [never] ? true : ["missing words:", _MissingWords] =
  true;
void _noneMissing;

// ---------------------------------------------------------------------------
// English
// ---------------------------------------------------------------------------

const EN_ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen",
];

const EN_TENS = [
  "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
];

const EN_SCALES: ReadonlyArray<readonly [number, string]> = [
  [1_000_000_000, "billion"],
  [1_000_000, "million"],
  [1_000, "thousand"],
];

/** 1–999 in words. Never called with 0. */
function enUnderThousand(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds > 0) parts.push(`${EN_ONES[hundreds]} hundred`);
  if (rest > 0) {
    if (rest < 20) parts.push(EN_ONES[rest]);
    else {
      const tens = EN_TENS[Math.floor(rest / 10)];
      const ones = rest % 10;
      // Hyphenated, per the convention every English cheque uses.
      parts.push(ones > 0 ? `${tens}-${EN_ONES[ones]}` : tens);
    }
  }
  return parts.join(" ");
}

function enInteger(n: number): string {
  if (n === 0) return EN_ONES[0];
  const parts: string[] = [];
  let rest = n;
  for (const [size, name] of EN_SCALES) {
    const count = Math.floor(rest / size);
    if (count > 0) {
      parts.push(`${enUnderThousand(count)} ${name}`);
      rest -= count * size;
    }
  }
  if (rest > 0) parts.push(enUnderThousand(rest));
  return parts.join(" ");
}

function enNoun(count: number, noun: EnglishNoun): string {
  return count === 1 ? noun.one : noun.many;
}

function englishAmount(whole: number, frac: number, words: CurrencyWords): string {
  const clauses: string[] = [];
  // The whole clause is dropped for amounts under one unit — "Fifty piastres",
  // not "Zero dinars and fifty piastres" — but a genuinely zero amount still
  // has to say something, so it keeps the clause.
  if (whole > 0 || frac === 0) {
    clauses.push(`${enInteger(whole)} ${enNoun(whole, words.en.unit)}`);
  }
  if (frac > 0) {
    clauses.push(`${enInteger(frac)} ${enNoun(frac, words.en.sub)}`);
  }
  const sentence = `${clauses.join(" and ")} only`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

// ---------------------------------------------------------------------------
// Arabic
// ---------------------------------------------------------------------------

// Index is the value: AR_ONES[3] === "ثلاثة". The 3–10 gender-polarity rule wants
// the opposite gender to the counted noun: the ـة forms for a masculine one, and
// the second table for the feminine few (ليرة, هللة). ألف, مليون and مليار are
// masculine, so only the units that touch the noun itself ever change.
const AR_ONES = [
  "", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة",
];

/** 11–19, indexed from 11. */
const AR_TEENS = [
  "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر",
  "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر",
];

const AR_ONES_F = [
  "", "واحدة", "اثنتان", "ثلاث", "أربع", "خمس", "ست", "سبع", "ثماني", "تسع", "عشر",
];

const AR_TEENS_F = [
  "إحدى عشرة", "اثنتا عشرة", "ثلاث عشرة", "أربع عشرة", "خمس عشرة",
  "ست عشرة", "سبع عشرة", "ثماني عشرة", "تسع عشرة",
];

/** Before a ten: إحدى وعشرون, ثمانٍ وعشرون. */
const AR_ONES_F_JOINED = AR_ONES_F.with(1, "إحدى").with(8, "ثمانٍ");

/** Indexed by the tens digit: AR_TENS[5] === "خمسون". */
const AR_TENS = [
  "", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون",
];

/** Indexed by the hundreds digit. These are single fused words, not compounds. */
const AR_HUNDREDS = [
  "", "مائة", "مئتان", "ثلاثمائة", "أربعمائة", "خمسمائة",
  "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة",
];

/** ألف / مليون / مليار are themselves counted nouns, so they decline too. */
const AR_SCALES: ReadonlyArray<readonly [number, ArabicNoun]> = [
  [
    1_000_000_000,
    { one: "مليار", dual: "ملياران", plural: "مليارات", accusative: "ملياراً", genitive: "مليار" },
  ],
  [
    1_000_000,
    { one: "مليون", dual: "مليونان", plural: "ملايين", accusative: "مليوناً", genitive: "مليون" },
  ],
  [1_000, { one: "ألف", dual: "ألفان", plural: "آلاف", accusative: "ألفاً", genitive: "ألف" }],
];

/**
 * The construct state (إضافة): a dual loses its nun when the noun it counts
 * follows it directly — مئتان دينار is wrong, مئتا دينار is right. Only ever
 * applied to the LAST word of the number, because that is the only one the
 * noun actually touches.
 */
const AR_CONSTRUCT: Record<string, string> = {
  مئتان: "مئتا",
  ألفان: "ألفا",
  مليونان: "مليونا",
  ملياران: "مليارا",
};

/**
 * The number alone, as the segments that get joined with و. Units come before
 * tens (واحد وعشرون), and larger scales lead.
 */
function arSegments(n: number, feminine = false): string[] {
  const segments: string[] = [];
  let rest = n;

  for (const [size, scale] of AR_SCALES) {
    const count = Math.floor(rest / size);
    if (count > 0) {
      segments.push(arScalePhrase(count, scale));
      rest -= count * size;
    }
  }

  const hundreds = Math.floor(rest / 100);
  if (hundreds > 0) segments.push(AR_HUNDREDS[hundreds]);

  const last2 = rest % 100;
  if (last2 > 0) {
    if (last2 <= 10) segments.push((feminine ? AR_ONES_F : AR_ONES)[last2]);
    else if (last2 < 20) segments.push((feminine ? AR_TEENS_F : AR_TEENS)[last2 - 11]);
    else {
      const ones = last2 % 10;
      if (ones > 0) segments.push((feminine ? AR_ONES_F_JOINED : AR_ONES)[ones]);
      segments.push(AR_TENS[Math.floor(last2 / 10)]);
    }
  }

  return segments;
}

/** "ألف", "ألفان", "ثلاثة آلاف", "أحد عشر ألفاً", "مائة ألف". */
function arScalePhrase(count: number, scale: ArabicNoun): string {
  if (count === 1) return scale.one;
  if (count === 2) return scale.dual;
  return `${arSegments(count).join(" و")} ${arNounForm(count, scale)}`;
}

/** Which form of the counted noun a given count demands. */
function arNounForm(count: number, noun: ArabicNoun): string {
  const last2 = count % 100;
  if (last2 >= 3 && last2 <= 10) return noun.plural;
  if (last2 >= 11) return noun.accusative;
  return noun.genitive;
}

/** A count and its noun together — the whole "خمسون ديناراً" phrase. */
function arCounted(n: number, noun: ArabicNoun): string {
  if (n === 0) return `صفر ${noun.genitive}`;
  // The idiom puts the noun first and the number after it: دينار واحد.
  if (n === 1) return `${noun.one} ${noun.feminine ? "واحدة" : "واحد"}`;
  // Two needs no number word at all — the noun's own dual carries it.
  if (n === 2) return noun.dual;

  const segments = arSegments(n, noun.feminine);
  if (n % 100 === 0) {
    const last = segments.length - 1;
    segments[last] = AR_CONSTRUCT[segments[last]] ?? segments[last];
  }
  return `${segments.join(" و")} ${arNounForm(n, noun)}`;
}

function arabicAmount(whole: number, frac: number, words: CurrencyWords): string {
  const clauses: string[] = [];
  if (whole > 0 || frac === 0) clauses.push(arCounted(whole, words.ar.unit));
  if (frac > 0) clauses.push(arCounted(frac, words.ar.sub));
  // فقط closes the line, sealing it so nothing can be appended after the
  // amount — the same job "only" does on the English side, and the same job the
  // traditional لا غير does, which is why that is not also printed.
  return `${clauses.join(" و")} فقط`;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Spell an amount out in words, in the given locale and currency.
 *
 * Throws rather than guessing: a negative amount (direction belongs to the
 * document, not the figure — words reading "minus" is a bug worth surfacing),
 * an unparseable value, an amount past `MAX`, or an unknown currency code
 * (via `getCurrency`).
 */
export function amountInWords(
  value: string | number,
  currencyCode: string,
  locale: Locale,
): string {
  const currency = getCurrency(currencyCode);
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) throw new AmountOutOfRangeError(n);
  if (n < 0 || n > MAX) throw new AmountOutOfRangeError(n);

  // Split on the currency's own precision, from a single rounded integer of
  // subunits, so the words can never disagree with the figure printed above
  // them by a rounding step taken in a different order.
  const scale = 10 ** currency.decimals;
  const subunits = Math.round(n * scale);
  const whole = Math.floor(subunits / scale);
  const frac = subunits % scale;

  const words = WORDS[currency.code];
  return locale === "ar"
    ? arabicAmount(whole, frac, words)
    : englishAmount(whole, frac, words);
}

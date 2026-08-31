import { describe, expect, it } from "vitest";
import {
  codeKey,
  dupeKey,
  emailKey,
  nameKey,
  parseDupeKey,
  phoneKey,
} from "@/lib/dupe-keys";

// ---------------------------------------------------------------------------
// The normalizer behind duplicate detection. Pure: no database, no dictionary.
//
// The tests ARE the deliverable, for the same reason they were on
// number-to-words: a normalizer that folds too little lets the duplicate
// through, and one that folds too much declares two real customers the same
// person. Neither failure announces itself — the first shows up months later
// as a receivable split across two accounts, the second as a warning everyone
// learns to click past. So every rule gets a named test, and every rule that
// is deliberately NOT applied gets one too.
// ---------------------------------------------------------------------------

describe("nameKey — whitespace and case", () => {
  it("trims surrounding whitespace", () => {
    expect(nameKey("  Ahmed  ")).toBe(nameKey("Ahmed"));
  });

  it("collapses runs of internal whitespace to one space", () => {
    expect(nameKey("محمد  علي")).toBe(nameKey("محمد علي"));
    expect(nameKey("Ahmed\t\nSaleh")).toBe(nameKey("Ahmed Saleh"));
  });

  it("folds Latin case", () => {
    expect(nameKey("LIBYA OIL")).toBe(nameKey("Libya Oil"));
  });

  it("returns an empty key for empty and absent input", () => {
    expect(nameKey("")).toBe("");
    expect(nameKey("   ")).toBe("");
    expect(nameKey(null)).toBe("");
    expect(nameKey(undefined)).toBe("");
  });
});

describe("nameKey — Arabic orthography", () => {
  it("strips tashkeel", () => {
    expect(nameKey("مُحَمَّد")).toBe(nameKey("محمد"));
    expect(nameKey("عَلِيّ")).toBe(nameKey("علي"));
  });

  it("strips the superscript alef", () => {
    expect(nameKey("رحمٰن")).toBe(nameKey("رحمن"));
  });

  it("strips tatweel", () => {
    expect(nameKey("محـــمد")).toBe(nameKey("محمد"));
  });

  it("folds every hamza-carrying alef onto bare alef", () => {
    expect(nameKey("أحمد")).toBe(nameKey("احمد"));
    expect(nameKey("إبراهيم")).toBe(nameKey("ابراهيم"));
    expect(nameKey("آمنة")).toBe(nameKey("امنة"));
    expect(nameKey("ٱحمد")).toBe(nameKey("احمد"));
  });

  it("folds ta marbuta onto ha", () => {
    expect(nameKey("الليبية")).toBe(nameKey("الليبيه"));
  });

  it("folds alef maqsura onto ya", () => {
    expect(nameKey("على")).toBe(nameKey("علي"));
    expect(nameKey("مصطفى")).toBe(nameKey("مصطفي"));
  });

  it("folds the remaining hamza carriers", () => {
    expect(nameKey("مؤسسة")).toBe(nameKey("موسسة"));
    expect(nameKey("قائد")).toBe(nameKey("قايد"));
  });

  it("normalizes Arabic-Indic digits to Latin ones", () => {
    expect(nameKey("مخزن ٢")).toBe(nameKey("مخزن 2"));
    expect(nameKey("۹۸۷")).toBe(nameKey("987"));
  });

  it("normalizes presentation forms and ligatures", () => {
    // U+FEFB ARABIC LIGATURE LAM WITH ALEF ISOLATED FORM decomposes to لا.
    expect(nameKey("ﻻ")).toBe(nameKey("لا"));
  });
});

describe("nameKey — punctuation", () => {
  it("treats punctuation as a word break, not as a character", () => {
    expect(nameKey("Al-Nour")).toBe(nameKey("Al Nour"));
    expect(nameKey("النور/الليبية")).toBe(nameKey("النور الليبية"));
  });

  it("drops trailing punctuation", () => {
    expect(nameKey("شركة النور.")).toBe(nameKey("شركة النور"));
    expect(nameKey("Nour Co.")).toBe(nameKey("Nour Co"));
  });

  it("folds the Arabic comma and the Latin one together", () => {
    expect(nameKey("النور، طرابلس")).toBe(nameKey("النور, طرابلس"));
  });

  it("keeps letters and digits either side of the punctuation", () => {
    expect(nameKey("ABC-123")).toBe("abc 123");
  });
});

// Two foldings that were considered and deliberately NOT applied. They are
// tested so that adding them later is a decision somebody makes on purpose
// rather than a side effect of touching the regexes.
describe("nameKey — foldings deliberately not applied", () => {
  it("keeps the definite article, so `الليبية` and `ليبية` stay distinct", () => {
    expect(nameKey("الليبية")).not.toBe(nameKey("ليبية"));
  });

  it("keeps company-form words, so `شركة النور` and `النور` stay distinct", () => {
    expect(nameKey("شركة النور")).not.toBe(nameKey("النور"));
    expect(nameKey("Nour Ltd")).not.toBe(nameKey("Nour"));
  });
});

// ---------------------------------------------------------------------------
// Phone numbers. The same handset is written half a dozen ways in a customer
// list — with the country code, without it, with the trunk zero, with spaces
// or dashes — and none of those differences means a different person.
//
// The rule is the LAST NINE DIGITS, not "strip 218 and the leading zero".
// Country-specific stripping needs to know which country the number is from,
// which nothing here does; a foreign vendor's number would be mangled by a
// Libyan rule. Taking the tail is agnostic and gets the same answer for every
// Libyan number, which is what almost all of them are.
// ---------------------------------------------------------------------------

describe("phoneKey", () => {
  it("ignores separators", () => {
    expect(phoneKey("091-234-5678")).toBe(phoneKey("0912345678"));
    expect(phoneKey("091 234 5678")).toBe(phoneKey("0912345678"));
    expect(phoneKey("(091) 2345678")).toBe(phoneKey("0912345678"));
  });

  it("matches the same number with and without the country code", () => {
    expect(phoneKey("+218912345678")).toBe(phoneKey("0912345678"));
    expect(phoneKey("00218 91 234 5678")).toBe(phoneKey("0912345678"));
  });

  it("normalizes Arabic-Indic digits", () => {
    expect(phoneKey("٠٩١٢٣٤٥٦٧٨")).toBe(phoneKey("0912345678"));
  });

  it("keeps genuinely different numbers apart", () => {
    expect(phoneKey("0912345678")).not.toBe(phoneKey("0912345679"));
    expect(phoneKey("0912345678")).not.toBe(phoneKey("0921345678"));
  });

  it("refuses a number too short to identify anyone", () => {
    // A five-digit extension is not evidence that two parties are the same,
    // and an empty key never matches — see the `nameKey` empty rule.
    expect(phoneKey("12345")).toBe("");
    expect(phoneKey("")).toBe("");
    expect(phoneKey(null)).toBe("");
    expect(phoneKey(undefined)).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Part identifiers — OEM numbers, alternative numbers, barcodes. Unlike a name
// these carry no words, so spacing and punctuation are pure noise: a catalogue
// prints `MB-123 456`, the vendor's invoice says `MB123456`, and the counter
// types whichever it is looking at.
// ---------------------------------------------------------------------------

describe("codeKey", () => {
  it("ignores separators and case", () => {
    expect(codeKey("MB-123 456")).toBe(codeKey("mb123456"));
    expect(codeKey("90.915.TB.001")).toBe(codeKey("90915TB001"));
  });

  it("normalizes Arabic-Indic digits", () => {
    expect(codeKey("MB١٢٣")).toBe(codeKey("MB123"));
  });

  it("keeps genuinely different codes apart", () => {
    expect(codeKey("MB123456")).not.toBe(codeKey("MB123457"));
  });

  it("refuses a code too short to identify a part", () => {
    expect(codeKey("A1")).toBe("");
    expect(codeKey("")).toBe("");
    expect(codeKey(null)).toBe("");
    expect(codeKey(undefined)).toBe("");
  });
});

describe("emailKey", () => {
  it("folds case and surrounding whitespace", () => {
    expect(emailKey("  Ahmed@Nour.LY ")).toBe("ahmed@nour.ly");
  });

  it("keeps the address intact", () => {
    // Deliberately NOT run through nameKey: the dots and the @ are what make
    // an address an address, and folding them would let two different
    // mailboxes share a key.
    expect(emailKey("a.b@nour.ly")).not.toBe(emailKey("ab@nour.ly"));
  });

  it("returns an empty key for absent input", () => {
    expect(emailKey("")).toBe("");
    expect(emailKey("   ")).toBe("");
    expect(emailKey(null)).toBe("");
    expect(emailKey(undefined)).toBe("");
  });
});

// ---------------------------------------------------------------------------
// The encoding. Every stored key carries the KIND of thing it came from, so
// one array column can hold a party's name, phones and email at once and an
// overlap query still knows which of them matched — that is what lets the
// warning say "same phone number" instead of "similar".
//
// Codes deliberately share ONE kind rather than splitting into oem/alt/
// barcode: the same part number is routinely typed into whichever of the three
// boxes the person was looking at, and a scheme where `oem:MB123` misses
// `alt:MB123` would fail on the single most common way a product gets
// duplicated. Message precision is the price, and it is worth paying.
// ---------------------------------------------------------------------------

describe("dupeKey", () => {
  it("prefixes the normalized value with its kind", () => {
    expect(dupeKey("name", "  Libya  Oil ")).toBe("name:libya oil");
    expect(dupeKey("phone", "+218 91 234 5678")).toBe("phone:912345678");
    expect(dupeKey("email", " Ahmed@Nour.LY ")).toBe("email:ahmed@nour.ly");
    expect(dupeKey("code", "mb-123 456")).toBe("code:MB123456");
  });

  it("normalizes with the function that kind belongs to", () => {
    // The @ survives an email and is folded out of a name — proof the kind
    // selects the normalizer rather than every kind sharing one.
    expect(dupeKey("email", "a.b@nour.ly")).toBe("email:a.b@nour.ly");
    expect(dupeKey("name", "a.b@nour.ly")).toBe("name:a b nour ly");
  });

  it("returns null when the value normalizes to nothing", () => {
    // A null key is never stored, so a party with no phone cannot match
    // another party with no phone.
    expect(dupeKey("name", "  ")).toBeNull();
    expect(dupeKey("phone", "12345")).toBeNull();
    expect(dupeKey("code", "A1")).toBeNull();
    expect(dupeKey("email", null)).toBeNull();
  });

  it("cross-matches a part number typed into a different box", () => {
    expect(dupeKey("code", "MB-123456")).toBe(dupeKey("code", "mb123456"));
  });
});

describe("parseDupeKey", () => {
  it("recovers the kind and the value", () => {
    expect(parseDupeKey("phone:912345678")).toEqual({
      kind: "phone",
      value: "912345678",
    });
  });

  it("splits on the FIRST colon, so a value may contain one", () => {
    expect(parseDupeKey("email:a@nour.ly")).toEqual({
      kind: "email",
      value: "a@nour.ly",
    });
    expect(parseDupeKey("name:a b: c")).toEqual({ kind: "name", value: "a b: c" });
  });

  it("returns null for a key it does not recognise", () => {
    // Rows written by an older or newer version of this file must not crash a
    // list; an unknown kind is dropped from the warning instead.
    expect(parseDupeKey("colour:red")).toBeNull();
    expect(parseDupeKey("nocolon")).toBeNull();
    expect(parseDupeKey("")).toBeNull();
  });
});

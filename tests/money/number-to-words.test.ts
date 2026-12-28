import { describe, expect, it } from "vitest";
import { UnknownCurrencyError } from "@/lib/currencies";
import { AmountOutOfRangeError, amountInWords } from "@/lib/number-to-words";

// ---------------------------------------------------------------------------
// The amount in words on a سند قبض — the field a dispute turns on, because
// digits can be altered with a pen and words cannot. The tests ARE the
// deliverable here (docs/gaps.md): a number-to-words that is subtly wrong
// prints a document that looks authoritative and states the wrong figure,
// which is strictly worse than printing nothing.
//
// Pure: no database, no dictionary. The words are GENERATED, not translated.
// ---------------------------------------------------------------------------

describe("amountInWords — English", () => {
  const en = (value: string, currency = "LYD") => amountInWords(value, currency, "en");

  it("spells a single unit in the singular", () => {
    expect(en("1")).toBe("One dinar only");
  });

  it("spells two", () => {
    expect(en("2")).toBe("Two dinars only");
  });

  it("spells the teens", () => {
    expect(en("11")).toBe("Eleven dinars only");
    expect(en("19")).toBe("Nineteen dinars only");
  });

  it("hyphenates compound tens", () => {
    expect(en("21")).toBe("Twenty-one dinars only");
    expect(en("99")).toBe("Ninety-nine dinars only");
  });

  it("spells round hundreds and thousands without filler words", () => {
    expect(en("100")).toBe("One hundred dinars only");
    expect(en("1000")).toBe("One thousand dinars only");
    expect(en("1000000")).toBe("One million dinars only");
    expect(en("1000000000")).toBe("One billion dinars only");
  });

  it("spells a full compound figure", () => {
    expect(en("1250")).toBe("One thousand two hundred fifty dinars only");
    expect(en("101")).toBe("One hundred one dinars only");
    expect(en("999999")).toBe(
      "Nine hundred ninety-nine thousand nine hundred ninety-nine dinars only",
    );
  });

  it("appends the fraction, spelled out", () => {
    expect(en("1250.50")).toBe("One thousand two hundred fifty dinars and fifty piastres only");
  });

  it("puts the fraction in the singular when it is one", () => {
    expect(en("100.01")).toBe("One hundred dinars and one piastre only");
  });

  it("omits the fraction clause entirely when it is zero", () => {
    expect(en("100.00")).toBe("One hundred dinars only");
  });

  it("omits the whole clause when the amount is under one unit", () => {
    expect(en("0.50")).toBe("Fifty piastres only");
  });

  it("says zero when the amount really is zero", () => {
    expect(en("0")).toBe("Zero dinars only");
  });

  it("uses each currency's own nouns", () => {
    expect(en("2.02", "USD")).toBe("Two dollars and two cents only");
    expect(en("2.02", "AED")).toBe("Two dirhams and two fils only");
  });
});

// ---------------------------------------------------------------------------
// Arabic. The counted noun changes form with the count, and the four rules
// below are where a naive implementation goes wrong. Every currency noun we
// carry is masculine, so the 3–10 gender-polarity rule always wants the ـة
// form (ثلاثة, never ثلاث) — one branch, not two.
// ---------------------------------------------------------------------------

describe("amountInWords — Arabic", () => {
  const ar = (value: string, currency = "LYD") => amountInWords(value, currency, "ar");

  it("prefixes فقط", () => {
    expect(ar("3")).toBe("ثلاثة دنانير فقط");
  });

  it("uses the dual for two, with no number word at all", () => {
    expect(ar("2")).toBe("ديناران فقط");
  });

  it("puts واحد after the noun for one", () => {
    expect(ar("1")).toBe("دينار واحد فقط");
  });

  it("takes the broken plural for 3–10", () => {
    expect(ar("3")).toBe("ثلاثة دنانير فقط");
    expect(ar("10")).toBe("عشرة دنانير فقط");
  });

  it("takes the singular accusative (تمييز) for 11–99", () => {
    expect(ar("11")).toBe("أحد عشر ديناراً فقط");
    expect(ar("12")).toBe("اثنا عشر ديناراً فقط");
    expect(ar("20")).toBe("عشرون ديناراً فقط");
    expect(ar("21")).toBe("واحد وعشرون ديناراً فقط");
    expect(ar("99")).toBe("تسعة وتسعون ديناراً فقط");
  });

  it("takes the singular genitive for round hundreds and thousands", () => {
    expect(ar("100")).toBe("مائة دينار فقط");
    expect(ar("1000")).toBe("ألف دينار فقط");
    expect(ar("300")).toBe("ثلاثمائة دينار فقط");
  });

  it("drops the nun from a dual that governs the noun directly", () => {
    // مئتان → مئتا, ألفان → ألفا in the construct state (إضافة).
    expect(ar("200")).toBe("مئتا دينار فقط");
    expect(ar("2000")).toBe("ألفا دينار فقط");
    expect(ar("1200")).toBe("ألف ومئتا دينار فقط");
  });

  it("keeps the full dual when something else governs the noun", () => {
    // Here خمسون governs دينار, so مئتان keeps its nun.
    expect(ar("1250")).toBe("ألف ومئتان وخمسون ديناراً فقط");
  });

  it("counts the scale words by the same rules", () => {
    expect(ar("3000")).toBe("ثلاثة آلاف دينار فقط");
    expect(ar("11000")).toBe("أحد عشر ألفاً دينار فقط");
    expect(ar("100000")).toBe("مائة ألف دينار فقط");
    expect(ar("1000000")).toBe("مليون دينار فقط");
    expect(ar("1000000000")).toBe("مليار دينار فقط");
  });

  it("orders units before tens, and larger scales first", () => {
    expect(ar("999999")).toBe("تسعمائة وتسعة وتسعون ألفاً وتسعمائة وتسعة وتسعون ديناراً فقط");
  });

  it("appends the fraction with its own noun form", () => {
    expect(ar("1250.50")).toBe("ألف ومئتان وخمسون ديناراً وخمسون قرشاً فقط");
    expect(ar("100.01")).toBe("مائة دينار وقرش واحد فقط");
    expect(ar("100.03")).toBe("مائة دينار وثلاثة قروش فقط");
  });

  it("omits the fraction clause when it is zero", () => {
    expect(ar("100.00")).toBe("مائة دينار فقط");
  });

  it("omits the whole clause when the amount is under one unit", () => {
    expect(ar("0.50")).toBe("خمسون قرشاً فقط");
  });

  it("says صفر when the amount really is zero", () => {
    expect(ar("0")).toBe("صفر دينار فقط");
  });

  it("uses each currency's own nouns", () => {
    expect(ar("2.02", "USD")).toBe("دولاران وسنتان فقط");
    expect(ar("2.02", "AED")).toBe("درهمان وفلسان فقط");
    expect(ar("3", "USD")).toBe("ثلاثة دولارات فقط");
    expect(ar("3", "AED")).toBe("ثلاثة دراهم فقط");
  });
});

// ---------------------------------------------------------------------------
// The function refuses rather than guessing. Everything here would otherwise
// put a plausible-looking wrong number onto a signed document.
// ---------------------------------------------------------------------------

describe("amountInWords — refusals and rounding", () => {
  it("refuses a negative amount", () => {
    // Direction lives on the voucher, not in the figure. Words reading "minus"
    // mean something upstream is wrong, and that should be loud.
    expect(() => amountInWords("-1", "LYD", "ar")).toThrow(AmountOutOfRangeError);
    expect(() => amountInWords("-1", "LYD", "en")).toThrow(AmountOutOfRangeError);
  });

  it("refuses an amount past the scale words it knows", () => {
    expect(() => amountInWords("1000000000000", "LYD", "ar")).toThrow(AmountOutOfRangeError);
  });

  it("refuses an unparseable value", () => {
    expect(() => amountInWords("not a number", "LYD", "en")).toThrow(AmountOutOfRangeError);
  });

  it("refuses an unknown currency", () => {
    expect(() => amountInWords("1", "XXX", "en")).toThrow(UnknownCurrencyError);
  });

  it("rounds to the currency's own precision before splitting", () => {
    expect(amountInWords("100.004", "LYD", "en")).toBe("One hundred dinars only");
    expect(amountInWords("100.006", "LYD", "en")).toBe("One hundred dinars and one piastre only");
  });

  it("carries a fraction that rounds up into the whole unit", () => {
    // 99.999 → 100.00. The words must not say ninety-nine and a hundred piastres.
    expect(amountInWords("99.999", "LYD", "en")).toBe("One hundred dinars only");
    expect(amountInWords("99.999", "LYD", "ar")).toBe("مائة دينار فقط");
  });
});

describe("amountInWords — every currency", () => {
  const ar = (value: string, currency: string) => amountInWords(value, currency, "ar");
  const en = (value: string, currency: string) => amountInWords(value, currency, "en");

  it("tells the pounds apart", () => {
    expect(en("2.50", "GBP")).toBe("Two pounds sterling and fifty pence only");
    expect(en("2.50", "EGP")).toBe("Two Egyptian pounds and fifty piastres only");
    expect(ar("5", "GBP")).toBe("خمسة جنيهات إسترلينية فقط");
    expect(ar("20", "EGP")).toBe("عشرون جنيهاً مصرياً فقط");
  });

  it("does not decline the euro", () => {
    expect(ar("1", "EUR")).toBe("يورو واحد فقط");
    expect(ar("2", "EUR")).toBe("اثنان يورو فقط");
    expect(ar("5.10", "EUR")).toBe("خمسة يورو وعشرة سنتات فقط");
  });

  it("agrees with a feminine currency", () => {
    expect(ar("1", "TRY")).toBe("ليرة واحدة فقط");
    expect(ar("2", "TRY")).toBe("ليرتان فقط");
    expect(ar("3", "TRY")).toBe("ثلاث ليرات فقط");
    expect(ar("12", "TRY")).toBe("اثنتا عشرة ليرةً فقط");
    expect(ar("21", "TRY")).toBe("إحدى وعشرون ليرةً فقط");
    expect(ar("28", "TRY")).toBe("ثمانٍ وعشرون ليرةً فقط");
    // The thousands count ألف, which is masculine whatever is being counted.
    expect(ar("3005", "TRY")).toBe("ثلاثة آلاف وخمس ليرات فقط");
    expect(ar("4.03", "SAR")).toBe("أربعة ريالات وثلاث هللات فقط");
  });
});

import { describe, expect, it } from "vitest";
import { productDupeKeys } from "@/modules/products/dedupe";

// ---------------------------------------------------------------------------
// Which of a product's fields are evidence that it is already in the
// catalogue. Pure — the query that USES these keys is tested against the
// database in duplicates.test.ts.
// ---------------------------------------------------------------------------

const product = (over: Partial<Parameters<typeof productDupeKeys>[0]> = {}) => ({
  label: "فلتر زيت",
  labelEn: null,
  oemNumber: null,
  alternativeNumber: null,
  barcode: null,
  ...over,
});

describe("productDupeKeys", () => {
  it("keys both labels under ONE kind", () => {
    // A part entered under its Arabic name by one person and its English name
    // by another is still one part; sharing the kind is what cross-matches
    // them when somebody later types the other language into either box.
    const keys = productDupeKeys(product({ labelEn: "Oil Filter" }));
    expect(keys).toContain("name:فلتر زيت");
    expect(keys).toContain("name:oil filter");
  });

  it("keys all three part numbers under ONE kind", () => {
    // The OEM number typed into the alternative-number box is the commonest
    // way a part gets entered twice.
    const asOem = productDupeKeys(product({ oemNumber: "MB-123456" }));
    const asAlt = productDupeKeys(product({ alternativeNumber: "mb123456" }));
    const asBarcode = productDupeKeys(product({ barcode: "MB 123 456" }));
    expect(asOem).toContain("code:MB123456");
    expect(asAlt).toContain("code:MB123456");
    expect(asBarcode).toContain("code:MB123456");
  });

  it("emits each key once when two number boxes hold the same code", () => {
    const keys = productDupeKeys(
      product({ oemNumber: "MB-123456", alternativeNumber: "mb123456" }),
    );
    expect(keys.filter((k) => k === "code:MB123456")).toHaveLength(1);
  });

  it("omits fields that normalize to nothing", () => {
    expect(productDupeKeys(product({ labelEn: "", oemNumber: "A1" }))).toEqual([
      "name:فلتر زيت",
    ]);
  });

  it("returns no keys at all for a row with nothing identifying", () => {
    expect(productDupeKeys(product({ label: "" }))).toEqual([]);
  });
});

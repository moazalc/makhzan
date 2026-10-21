import { describe, expect, it } from "vitest";
import { productInputSchema, productFormToRaw } from "@/modules/products/schema";

// ---------------------------------------------------------------------------
// A product needs A name, not specifically an Arabic one.
//
// The Arabic name used to be the required field. Products bought from abroad
// often arrive with only an English description, so people typed "1" into the
// Arabic box to get past validation — and "1" is what every list then showed.
// Either name now satisfies the rule, and an English-only product carries its
// English name in `label` too, so nothing is ever displayed as a placeholder.
// ---------------------------------------------------------------------------

function parse(names: { label?: string; labelEn?: string }) {
  const fd = new FormData();
  fd.set("label", names.label ?? "");
  fd.set("labelEn", names.labelEn ?? "");
  fd.set("currency", "LYD");
  fd.set("unit", "PIECE");
  return productInputSchema.safeParse(productFormToRaw(fd));
}

describe("product name", () => {
  it("accepts an English-only product and uses that name for both", () => {
    const parsed = parse({ labelEn: "Grille Fog lamp LH" });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.label).toBe("Grille Fog lamp LH");
    expect(parsed.data?.labelEn).toBe("Grille Fog lamp LH");
  });

  it("keeps both names when both are given", () => {
    const parsed = parse({ label: "مصباح ضباب", labelEn: "Fog lamp" });
    expect(parsed.data?.label).toBe("مصباح ضباب");
    expect(parsed.data?.labelEn).toBe("Fog lamp");
  });

  it("accepts an Arabic-only product, leaving the English name empty", () => {
    const parsed = parse({ label: "مصباح ضباب" });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.labelEn).toBeUndefined();
  });

  it("still rejects a product with no name at all, on the Arabic field", () => {
    const parsed = parse({});
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]).toMatchObject({ path: ["label"], message: "REQUIRED" });
  });
});

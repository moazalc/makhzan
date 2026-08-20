import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "./helpers/db";
import { asSuperAdmin } from "./helpers/auth";
import { listProducts } from "@/modules/products/service";
import { listThirdParties } from "@/modules/third-parties/service";
import { searchWhere, tokenize, matchesSearch } from "@/lib/search";

// ---------------------------------------------------------------------------
// The list search bar. Two real bugs it used to have:
//
//   - Searching a brand ("7BRO") returned only the products that happened to
//     repeat the brand inside their label, because the manufacturer relation
//     wasn't in the OR list at all. Six products, three results.
//   - Any two-word query returned nothing, because the whole raw string was
//     matched against one column at a time.
//
// Both are asserted below against real rows, not mocks.
// ---------------------------------------------------------------------------

const params = { page: 1, pageSize: 50, sort: null };

async function seedProducts() {
  const brand = await prisma.manufacturer.create({ data: { name: "7BRO" } });
  const other = await prisma.manufacturer.create({ data: { name: "بوش" } });

  // Only two of the six repeat "7BRO" in the label — the old behaviour found
  // exactly those and missed the rest.
  await prisma.product.createMany({
    data: [
      { ref: "P001", label: "فلتر هواء 7BRO", manufacturerId: brand.id },
      { ref: "P002", label: "فلتر زيت 7BRO", manufacturerId: brand.id },
      { ref: "P003", label: "تيل فرامل أمامي", manufacturerId: brand.id },
      { ref: "P004", label: "تيل فرامل خلفي", manufacturerId: brand.id },
      { ref: "P005", label: "دينامو", manufacturerId: brand.id },
      { ref: "P006", label: "طرمبة بنزين", manufacturerId: brand.id },
      { ref: "P007", label: "فلتر هواء", manufacturerId: other.id },
    ],
  });
}

describe("list search", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("finds every product of a manufacturer by the manufacturer's name", async () => {
    await seedProducts();
    const { rows, total } = await listProducts({ ...params, q: "7BRO" });
    expect(total).toBe(6);
    expect(rows).toHaveLength(6);
  });

  it("matches the manufacturer case-insensitively", async () => {
    await seedProducts();
    const { total } = await listProducts({ ...params, q: "7bro" });
    expect(total).toBe(6);
  });

  it("ANDs the words of a multi-word query across fields", async () => {
    await seedProducts();
    // "فلتر" is in the label, "7BRO" only in the manufacturer — no single
    // column contains the whole string, which is what used to return nothing.
    const { rows } = await listProducts({ ...params, q: "فلتر 7BRO" });
    expect(rows.map((r) => r.ref).sort()).toEqual(["P001", "P002"]);
  });

  it("ignores word order and extra whitespace", async () => {
    await seedProducts();
    const { rows } = await listProducts({ ...params, q: "  7BRO   فلتر  " });
    expect(rows.map((r) => r.ref).sort()).toEqual(["P001", "P002"]);
  });

  it("narrows rather than widens as words are added", async () => {
    await seedProducts();
    const one = await listProducts({ ...params, q: "فلتر" });
    const two = await listProducts({ ...params, q: "فلتر 7BRO" });
    expect(one.total).toBe(3); // two 7BRO filters + the بوش one
    expect(two.total).toBe(2);
  });

  it("returns nothing for a brand that doesn't exist", async () => {
    await seedProducts();
    const { total } = await listProducts({ ...params, q: "NOSUCHBRAND" });
    expect(total).toBe(0);
  });

  it("counts and pages agree — total isn't computed from a different where", async () => {
    await seedProducts();
    const page1 = await listProducts({ ...params, pageSize: 4, page: 1, q: "7BRO" });
    const page2 = await listProducts({ ...params, pageSize: 4, page: 2, q: "7BRO" });
    expect(page1.total).toBe(6);
    expect(page1.rows).toHaveLength(4);
    expect(page2.rows).toHaveLength(2);
    const ids = [...page1.rows, ...page2.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(6);
  });

  it("searches third parties by phone and city, not just name", async () => {
    await prisma.thirdParty.create({
      data: {
        code: "C0001",
        kind: "COMPANY",
        isCustomer: true,
        name: "شركة النور",
        phone: "0911234567",
        city: "طرابلس",
      },
    });

    expect((await listThirdParties({ ...params, q: "0911234567" })).total).toBe(1);
    expect((await listThirdParties({ ...params, q: "طرابلس" })).total).toBe(1);
    expect((await listThirdParties({ ...params, q: "النور طرابلس" })).total).toBe(1);
    expect((await listThirdParties({ ...params, q: "النور بنغازي" })).total).toBe(0);
  });

  it("finds a number however either side punctuates it", async () => {
    await prisma.thirdParty.create({
      data: {
        code: "C0002",
        kind: "INDIVIDUAL",
        isCustomer: true,
        name: "أحمد",
        phone: "+218 91-234 5678",
        mobile: "(092) 765.4321",
        email: "ahmed@example.ly",
      },
    });

    // The digits, however they were typed — this is the case a plain substring
    // match cannot reach, and the reason "search by phone" felt broken.
    expect((await listThirdParties({ ...params, q: "0912345678" })).total).toBe(1);
    expect((await listThirdParties({ ...params, q: "912345678" })).total).toBe(1);
    expect((await listThirdParties({ ...params, q: "091-234-5678" })).total).toBe(1);
    expect((await listThirdParties({ ...params, q: "0927654321" })).total).toBe(1);
    // Still exact about which party: a different number is a different person.
    expect((await listThirdParties({ ...params, q: "0912345679" })).total).toBe(0);
    expect((await listThirdParties({ ...params, q: "ahmed@example.ly" })).total).toBe(1);
  });

  it("does not treat a party code as a phone number", async () => {
    await prisma.thirdParty.create({
      data: { code: "C0003", kind: "COMPANY", isCustomer: true, name: "ألفا", phone: "0910003456" },
    });
    await prisma.thirdParty.create({
      data: { code: "C0004", kind: "COMPANY", isCustomer: true, name: "بيتا" },
    });

    // "C0003" reduces to "0003", which is inside ألفا's phone number. Matching
    // it by digits would answer a search for one account with somebody else's.
    const { rows } = await listThirdParties({ ...params, q: "C0003" });
    expect(rows.map((r) => r.code)).toEqual(["C0003"]);
  });

  it("ignores a number too short to identify anybody", async () => {
    await prisma.thirdParty.create({
      data: { code: "C0005", kind: "COMPANY", isCustomer: true, name: "جاما", phone: "09-15" },
    });
    // Three digits would match most of an address book, so they stay a plain
    // substring search — which "091" is not, of "09-15".
    expect((await listThirdParties({ ...params, q: "091" })).total).toBe(0);
  });
});

describe("search helpers", () => {
  it("tokenizes on any run of whitespace", () => {
    expect(tokenize("  a   b\tc ")).toEqual(["a", "b", "c"]);
    expect(tokenize("   ")).toEqual([]);
  });

  it("returns null for an empty query so callers can skip the clause", () => {
    expect(searchWhere("", () => [])).toBeNull();
    expect(searchWhere(undefined, () => [])).toBeNull();
    expect(searchWhere("   ", () => [])).toBeNull();
  });

  it("builds one OR group per word", () => {
    const w = searchWhere("a b", (t) => [{ label: t }]);
    expect(w).toEqual({ AND: [{ OR: [{ label: "a" }] }, { OR: [{ label: "b" }] }] });
  });

  it("matchesSearch ANDs words across the joined fields", () => {
    expect(matchesSearch("فلتر هواء", "فلتر هواء 7BRO")).toBe(true);
    expect(matchesSearch("7bro فلتر", "فلتر هواء", "7BRO")).toBe(true);
    expect(matchesSearch("7bro مساعد", "فلتر هواء", "7BRO")).toBe(false);
    expect(matchesSearch("", "anything")).toBe(true);
    expect(matchesSearch("x", null, undefined)).toBe(false);
  });
});

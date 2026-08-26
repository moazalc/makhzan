import { beforeEach, describe, expect, it, vi } from "vitest";

// The service logs a degraded section through `getLogger`, which reads request
// headers that do not exist outside an HTTP request. The locale read goes the
// same way — absent cookie means the default locale, which is what a test wants.
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ "x-request-id": "test-request" }),
}));

const { resetDb } = await import("../helpers/db");
const { asUser, asSuperAdmin } = await import("../helpers/auth");
const { makeProduct, makeThirdParty } = await import("../helpers/fixtures");
const { searchAll } = await import("@/modules/search/service");
const { createAccount } = await import("@/modules/banking/service");
const { postManualTransaction } = await import("@/modules/banking/manual");
const { MIN_QUERY_LENGTH } = await import("@/modules/search/types");

// ---------------------------------------------------------------------------
// The command palette's fan-out.
//
// The claim that matters is the one a palette makes easy to get wrong: it
// searches everything, so it is the one place where a record could surface to
// someone the owning page would refuse. Every test below is about that, or
// about the two rules that keep the query affordable.
// ---------------------------------------------------------------------------

/** All hits across all sections, flattened — most assertions don't care where. */
async function titles(q: string): Promise<string[]> {
  const { groups } = await searchAll(q);
  return groups.flatMap((g) => g.hits.map((h) => h.title));
}

async function sections(q: string): Promise<string[]> {
  const { groups } = await searchAll(q);
  return groups.map((g) => g.type);
}

describe("global search", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("finds a product by its reference and by its name", async () => {
    await asSuperAdmin();
    await makeProduct({ ref: "P9001", label: "فلتر زيت", labelEn: "Oil filter" });

    // The title comes back in the reader's locale, which is `en` by default
    // here — same `pick()` fallback rule as the company name in lib/org-name.ts.
    expect(await titles("P9001")).toContain("Oil filter");
    expect(await titles("زيت")).toContain("Oil filter");
  });

  it("keeps a section out entirely when the viewer may not read it", async () => {
    // Products only. The party below matches the same word, and must not appear.
    await asUser(["products:read"]);
    await makeProduct({ label: "مبروك للتجارة" });
    await makeThirdParty({ name: "مبروك للتجارة" });

    expect(await sections("مبروك")).toEqual(["product"]);
  });

  it("returns nothing at all to a viewer with no read permissions", async () => {
    await asUser([]);
    await makeProduct({ label: "فلتر زيت" });

    expect(await searchAll("فلتر")).toEqual({ groups: [] });
  });

  it("returns nothing when there is no session", async () => {
    // No `asUser` call: the mocked session returns null, as it would for a
    // signed-out caller reaching the route directly.
    await makeProduct({ label: "فلتر زيت" });

    expect(await searchAll("فلتر")).toEqual({ groups: [] });
  });

  it("refuses a query too short to be worth running", async () => {
    await asSuperAdmin();
    await makeProduct({ label: "زيت" });

    const short = "ز".repeat(MIN_QUERY_LENGTH - 1);
    expect(await searchAll(short)).toEqual({ groups: [] });
    expect(await searchAll("   ")).toEqual({ groups: [] });
  });

  it("caps each section rather than returning a result page", async () => {
    await asSuperAdmin();
    for (let i = 0; i < 8; i++) {
      await makeProduct({ label: `فلتر رقم ${i}` });
    }

    const { groups } = await searchAll("فلتر");
    expect(groups).toHaveLength(1);
    expect(groups[0].hits.length).toBeLessThanOrEqual(5);
  });

  it("matches across words in any order, like every other list", async () => {
    await asSuperAdmin();
    await makeProduct({ label: "فلتر زيت بوش", labelEn: "Bosch oil filter" });

    // Neither column contains this exact string; each word matches something.
    expect(await titles("بوش فلتر")).toContain("Bosch oil filter");
  });

  it("finds a party by a phone number punctuated differently than it was typed", async () => {
    await asSuperAdmin();
    await makeThirdParty({ name: "أحمد", mobile: "0912345678" });

    // One word, however punctuated. A number typed with spaces is several
    // words, and every word has to match something — which is the list view's
    // rule too (tests/search.test.ts), not a limitation of the palette.
    expect(await titles("091-234-5678")).toContain("أحمد");
    expect(await titles("912345678")).toContain("أحمد");
  });

  it("omits an archived record, as its own list does", async () => {
    await asSuperAdmin();
    await makeProduct({ label: "فلتر قديم", status: "ARCHIVED" });

    expect(await titles("فلتر")).toEqual([]);
  });

  // A cash movement is the one record type findable by a number WE did not
  // issue — the reference transcribed off the other side's paperwork. That is
  // the whole reason the column is searchable: someone told "the bank says
  // 88214" has no voucher number to type.
  it("finds a cash movement by the reference transcribed onto it", async () => {
    await asSuperAdmin();
    const acc = await createAccount({
      name: "الصندوق",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
    });
    const txn = await postManualTransaction({
      kind: "ADJUSTMENT",
      accountId: acc.id,
      sign: "in",
      amount: "20",
      reason: "فرق جرد",
      externalRef: "BNK-88214",
    });

    // Found by the transcribed reference AND by our own voucher number.
    expect(await titles("BNK-88214")).toContain(txn.ref);
    expect(await titles(txn.ref!)).toContain(txn.ref);
  });

  it("sends a cash-movement hit to its account ledger, filtered to the row", async () => {
    await asSuperAdmin();
    const acc = await createAccount({
      name: "الصندوق",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
    });
    const txn = await postManualTransaction({
      kind: "ADJUSTMENT",
      accountId: acc.id,
      sign: "in",
      amount: "20",
      reason: "فرق جرد",
      externalRef: "BNK-88214",
    });

    const { groups } = await searchAll("BNK-88214");
    const hit = groups.find((g) => g.type === "transaction")!.hits[0];

    // A transaction has no page of its own, so the hit lands on the account's
    // ledger with the table's own `?q=` pre-filled — which `listTransactions`
    // matches against both refs.
    expect(hit.href).toBe(`/banking/${acc.id}?q=${encodeURIComponent(txn.ref!)}`);
  });

  it("hides a cash movement from someone without banking:read", async () => {
    await asSuperAdmin();
    const acc = await createAccount({
      name: "الصندوق",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
    });
    await postManualTransaction({
      kind: "ADJUSTMENT",
      accountId: acc.id,
      sign: "in",
      amount: "20",
      reason: "فرق جرد",
      externalRef: "BNK-88214",
    });

    await asUser(["products:read"]);
    expect(await titles("BNK-88214")).toEqual([]);
  });

  it("points each hit at a page that exists", async () => {
    await asSuperAdmin();
    const product = await makeProduct({ label: "فلتر زيت" });
    const party = await makeThirdParty({ name: "فلتر للتجارة" });

    const { groups } = await searchAll("فلتر");
    const byType = Object.fromEntries(groups.map((g) => [g.type, g.hits]));

    expect(byType.product[0].href).toBe(`/products/${product.id}`);
    expect(byType.thirdParty[0].href).toBe(`/third-parties/${party.id}`);
  });
});

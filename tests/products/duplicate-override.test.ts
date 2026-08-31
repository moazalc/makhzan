import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { createProductAction } = await import("@/modules/products/actions");

// ---------------------------------------------------------------------------
// Warn, then allow — the product half. Same shape as the third-party one, with
// one difference worth stating: `createProductAction` returns `createdId`
// instead of redirecting, because the browser is still holding photos that
// have nowhere to go until the product exists. So "was it created" is read off
// that field rather than off a thrown redirect.
//
// There is no audit assertion here, unlike the third-party side: products are
// not on the command envelope yet (spec §8.1), so `createProduct` writes no
// audit row for an override to be recorded on. When products migrate, the
// override marker should move with them.
// ---------------------------------------------------------------------------

function form(over: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.set("label", "فلتر زيت");
  fd.set("currency", "LYD");
  fd.set("unit", "PIECE");
  fd.set("forSale", "on");
  for (const [k, v] of Object.entries(over)) fd.set(k, v);
  return fd;
}

describe("creating a product that looks like an existing one", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("creates the first one without complaint", async () => {
    const state = await createProductAction({}, form({ oemNumber: "MB-123456" }));

    expect(state.createdId).toBeDefined();
    expect(state.duplicates).toBeUndefined();
  });

  it("refuses to create the second one silently, and says what matched", async () => {
    await createProductAction({}, form({ oemNumber: "MB-123456" }));

    const state = await createProductAction(
      {},
      form({ label: "اسم اخر", alternativeNumber: "mb123456" }),
    );

    expect(state.createdId).toBeUndefined();
    expect(state.duplicates).toHaveLength(1);
    expect(state.duplicates?.[0].matchedOn).toEqual(["code"]);
    expect(await prisma.product.count()).toBe(1);
  });

  it("creates it on the second submit, once the warning has been seen", async () => {
    await createProductAction({}, form({ oemNumber: "MB-123456" }));

    const state = await createProductAction(
      {},
      form({ label: "اسم اخر", alternativeNumber: "mb123456", confirmDuplicate: "1" }),
    );

    expect(state.createdId).toBeDefined();
    expect(await prisma.product.count()).toBe(2);
  });

  it("still reports validation errors before it reports duplicates", async () => {
    await createProductAction({}, form({ oemNumber: "MB-123456" }));

    const state = await createProductAction({}, form({ label: "", oemNumber: "MB-123456" }));

    expect(state.errors?.label).toBeDefined();
    expect(state.duplicates).toBeUndefined();
  });
});

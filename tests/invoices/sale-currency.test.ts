import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { setupSale } from "../helpers/invoice-flow";
import { createOrder } from "@/modules/invoices/service";

// Phase 1c, Decision 9: named customers buy in dollars. The rule lives in the
// two sale-order actions; the service stays general so the LYD documents already
// written keep working.

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { createOrderAction, updateOrderAction, createPurchaseOrderAction } = await import(
  "@/modules/invoices/actions"
);
const { saleCurrencyAllowed } = await import("@/modules/invoices/service/orders");

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  for (const currency of ["USD", "AED"] as const) {
    await prisma.exchangeRate.create({
      data: { currency, type: "CASH", effectiveFrom: new Date(), rateToBase: currency === "USD" ? "7" : "2" },
    });
  }
});

const payload = (setup: { customerId: string; productId: string }, currency: "LYD" | "USD" | "AED") => ({
  customerId: setup.customerId,
  currency,
  discountPct: "0",
  lines: [
    { productId: setup.productId, description: "Part", quantity: "1", unitPrice: "100", discountPct: "0", taxRate: "0" },
  ],
});

const form = (data: unknown, documentId?: string) => {
  const f = new FormData();
  f.set("payload", JSON.stringify(data));
  if (documentId) f.set("documentId", documentId);
  return f;
};

describe("saleCurrencyAllowed", () => {
  it("allows USD, or the draft's own currency", () => {
    expect(saleCurrencyAllowed("USD", null)).toBe(true);
    expect(saleCurrencyAllowed("LYD", null)).toBe(false);
    expect(saleCurrencyAllowed("LYD", "LYD")).toBe(true);
    expect(saleCurrencyAllowed("AED", "LYD")).toBe(false);
  });
});

describe("sale order currency", () => {
  it("a new sale order must be USD", async () => {
    const setup = await setupSale();

    const refused = await createOrderAction({}, form(payload(setup, "LYD")));
    expect(refused.errors?._form?.[0]).toBe("SALE_MUST_BE_USD");
    expect(await prisma.order.count()).toBe(0);

    await expect(createOrderAction({}, form(payload(setup, "USD")))).rejects.toThrow("NEXT_REDIRECT");
    expect(await prisma.order.count()).toBe(1);
  });

  it("an existing LYD draft may keep its currency", async () => {
    const setup = await setupSale();
    const order = await createOrder(payload(setup, "LYD"));

    await expect(
      updateOrderAction({}, form({ ...payload(setup, "LYD"), note: "edited" }, order.id)),
    ).rejects.toThrow("NEXT_REDIRECT");
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.note).toBe("edited");
    expect(saved.currency).toBe("LYD");
  });

  it("an existing draft cannot move to another non-USD currency", async () => {
    const setup = await setupSale();
    const order = await createOrder(payload(setup, "LYD"));

    const state = await updateOrderAction({}, form(payload(setup, "AED"), order.id));
    expect(state.errors?._form?.[0]).toBe("SALE_MUST_BE_USD");
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).currency).toBe("LYD");
  });

  it("purchase orders are unaffected", async () => {
    const setup = await setupSale();
    await expect(
      createPurchaseOrderAction({}, form(payload(setup, "LYD"))),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(await prisma.order.count()).toBe(1);
  });
});

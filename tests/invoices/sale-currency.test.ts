import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { setupSale } from "../helpers/invoice-flow";
import { confirmOrder, createInvoiceFromOrder, createInvoiceFromPO, createOrder } from "@/modules/invoices/service";

// Phase 1c, Decision 9: named customers buy in dollars. The rule lives in the
// two sale-order actions; the service stays general so the LYD documents already
// written keep working.

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { createOrderAction, updateOrderAction, updateInvoiceAction, createPurchaseOrderAction } = await import(
  "@/modules/invoices/actions"
);
const { saleCurrencyAllowed } = await import("@/modules/invoices/service/orders");

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  for (const [currency, rate] of [["LYD", "7"], ["AED", "3.5"]] as const) {
    await prisma.currencyRate.create({
      data: { currency, effectiveFrom: new Date(), rateToMain: perMain(rate) },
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
    expect(saleCurrencyAllowed("USD", null, "USD")).toBe(true);
    expect(saleCurrencyAllowed("LYD", null, "USD")).toBe(false);
    expect(saleCurrencyAllowed("LYD", "LYD", "USD")).toBe(true);
    expect(saleCurrencyAllowed("AED", "LYD", "USD")).toBe(false);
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

  it("an order edit without permission is refused before the currency is judged", async () => {
    const setup = await setupSale();
    const order = await createOrder(payload(setup, "LYD"));
    await asUser([]);

    const state = await updateOrderAction({}, form(payload(setup, "AED"), order.id));
    expect(state.errors?._form?.[0]).toBe("FORBIDDEN");
  });

  it("a sale looked at in dinars owes dollars and keeps the rate, down to its invoice", async () => {
    const setup = await setupSale();
    const shown = { currency: "LYD", rate: "7.5" };
    await expect(createOrderAction({}, form({ ...payload(setup, "USD"), shown }))).rejects.toThrow("NEXT_REDIRECT");
    const order = await prisma.order.findFirstOrThrow();
    expect(order).toMatchObject({ currency: "USD", shownCurrency: "LYD" });
    await confirmOrder(order.id);
    const invoice = await createInvoiceFromOrder(order.id);
    expect(invoice).toMatchObject({ currency: "USD", shownCurrency: "LYD" });
    expect(invoice.shownRate?.toString()).toBe("7.5");
  });

  it("a purchase order is saved in the main currency, whatever it was looked at in", async () => {
    const setup = await setupSale();
    const refused = await createPurchaseOrderAction({}, form(payload(setup, "LYD")));
    expect(refused.errors?._form?.[0]).toBe("PURCHASE_NOT_MAIN");

    const shown = { currency: "LYD", rate: "7" };
    await expect(createPurchaseOrderAction({}, form({ ...payload(setup, "USD"), shown }))).rejects.toThrow("NEXT_REDIRECT");
    const order = await prisma.order.findFirstOrThrow({ include: { lines: true } });
    expect(order).toMatchObject({ currency: "USD", shownCurrency: "LYD" });
    expect([order.lines[0]!.unitPrice.toString(), order.shownRate?.toString()]).toEqual(["100", "7"]);

    // The bill made from it keeps both, and owes dollars.
    await confirmOrder(order.id);
    const bill = await createInvoiceFromPO(order.id);
    expect(bill).toMatchObject({ currency: "USD", shownCurrency: "LYD" });
    expect(bill.shownRate?.toString()).toBe("7");
  });
});

describe("sale invoice draft currency", () => {
  async function draftInvoice(currency: "LYD" | "USD") {
    const setup = await setupSale();
    const order = await createOrder(payload(setup, currency));
    await confirmOrder(order.id);
    return { setup, invoice: await createInvoiceFromOrder(order.id) };
  }

  it("an LYD draft cannot move to another non-USD currency", async () => {
    const { setup, invoice } = await draftInvoice("LYD");

    const state = await updateInvoiceAction({}, form(payload(setup, "AED"), invoice.id));
    expect(state.errors?._form?.[0]).toBe("SALE_MUST_BE_USD");
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).currency).toBe("LYD");
  });

  it("a USD draft stays USD", async () => {
    const { setup, invoice } = await draftInvoice("USD");

    await expect(
      updateInvoiceAction({}, form({ ...payload(setup, "USD"), note: "edited" }, invoice.id)),
    ).rejects.toThrow("NEXT_REDIRECT");
    const saved = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(saved.currency).toBe("USD");
    expect(saved.note).toBe("edited");
  });

  it("an LYD draft may keep its currency", async () => {
    const { setup, invoice } = await draftInvoice("LYD");

    await expect(
      updateInvoiceAction({}, form({ ...payload(setup, "LYD"), note: "edited" }, invoice.id)),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).currency).toBe("LYD");
  });

  it("an edit without permission is refused before the currency is judged", async () => {
    const { setup, invoice } = await draftInvoice("LYD");
    await asUser([]);

    const state = await updateInvoiceAction({}, form(payload(setup, "AED"), invoice.id));
    expect(state.errors?._form?.[0]).toBe("FORBIDDEN");
  });
});

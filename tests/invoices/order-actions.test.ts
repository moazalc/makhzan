import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { setupSale } from "../helpers/invoice-flow";
import {
  cancelOrder,
  createOrder,
  createPurchaseOrder,
  validateInvoice,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// The one-click buttons on an order. A second click, or a page left open while
// someone else moved the order on, must explain itself and never crash.

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`GO ${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const actions = await import("@/modules/invoices/actions");

const KINDS = [
  {
    kind: "sale",
    path: "/invoices/orders",
    create: createOrder,
    confirm: actions.confirmOrderAction,
    cancel: actions.cancelOrderAction,
    toInvoice: actions.createInvoiceFromOrderAction,
    issue: (id: string) => validateInvoice(id),
  },
  {
    kind: "purchase",
    path: "/invoices/purchases/orders",
    create: createPurchaseOrder,
    confirm: actions.confirmPurchaseOrderAction,
    cancel: actions.cancelPurchaseOrderAction,
    toInvoice: actions.createInvoiceFromPOAction,
    issue: (id: string) => validateVendorInvoice(id, "V-1"),
  },
];
const status = async (id: string) =>
  (await prisma.order.findUniqueOrThrow({ where: { id }, include: { invoice: true } }));
/** Where the action sent the browser, or null when it stayed on the page. */
const went = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);

describe.each(KINDS)("$kind order", ({ path, create, confirm, cancel, toInvoice, issue }) => {
  let id = "";
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    const s = await setupSale({ currency: "USD" });
    id = (
      await create({
        customerId: s.customerId,
        currency: "USD",
        discountPct: "0",
        lines: [{ productId: s.productId, description: "x", quantity: "1", unitPrice: "100", discountPct: "0", taxRate: "0" }],
      })
    ).id;
  });

  it("confirming twice is confirming once", async () => {
    expect(await went(confirm(id))).toBeNull();
    expect(await went(confirm(id))).toBeNull();
    expect((await status(id)).status).toBe("CONFIRMED");
  });

  it("two clicks on create invoice make one invoice", async () => {
    await confirm(id);
    const both = await Promise.all([went(toInvoice(id)), went(toInvoice(id))]);
    expect(await prisma.invoice.count()).toBe(1);
    expect(both).toContain(`GO ${path}/${id}?error=ALREADY_INVOICED`);
  });

  it("says why a cancelled order can't be confirmed", async () => {
    await cancel(id);
    expect(await went(confirm(id))).toBe(`GO ${path}/${id}?error=ORDER_NOT_DRAFT`);
  });

  // The money is owed by then, and a cancelled purchase could never be received.
  it("can't be cancelled once its invoice is issued", async () => {
    await confirm(id);
    await went(toInvoice(id));
    await issue((await status(id)).invoice!.id);
    expect(await went(cancel(id))).toBe(`GO ${path}/${id}?error=ORDER_INVOICE_ISSUED`);
    expect((await status(id)).status).toBe("CONFIRMED");
  });

  it("cancelling takes its draft invoice with it", async () => {
    await confirm(id);
    await went(toInvoice(id));
    await cancelOrder(id);
    const after = await status(id);
    expect([after.status, after.invoice!.status]).toEqual(["CANCELLED", "CANCELLED"]);
    await expect(issue(after.invoice!.id)).rejects.toMatchObject({ code: "INVOICE_NOT_DRAFT" });
  });
});

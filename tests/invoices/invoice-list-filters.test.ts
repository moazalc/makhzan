import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { dec } from "../helpers/fixtures";
import { asSuperAdmin } from "../helpers/auth";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { createAccount } from "@/modules/banking/service";
import {
  createCreditNote,
  getInvoiceCreditables,
  registerPayment,
  sellAtCounter,
  validateCreditNote,
} from "@/modules/invoices/service";
import { getInvoices } from "@/modules/invoices/queries";

// The sales invoice list: "Counter sales" chip, "paid to account" and
// "returns" filters, and totals (per currency) over the whole filtered list.

const base = { page: 1, pageSize: 1, q: "", sort: null };

describe("invoice list — new filters and totals", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  async function seed() {
    const s = await setupSale({ openingBalance: 0 });
    const other = await createAccount({ name: "Bank", type: "CURRENT", currency: "LYD", isDefault: false });

    // A: paid in full into the cash box. B: unpaid, then half returned.
    const { invoice: a } = await makeValidatedInvoice(s, [{ quantity: 1, unitPrice: 100 }]);
    const { invoice: b } = await makeValidatedInvoice(s, [{ quantity: 2, unitPrice: 50 }]);
    await registerPayment({
      customerId: s.customerId,
      accountId: s.accountId,
      allocations: [{ invoiceId: a.id, amount: "100" }],
    });
    const [line] = await getInvoiceCreditables(b.id);
    const note = await createCreditNote({
      invoiceId: b.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line!.lineId, quantity: "1" }],
    });
    await validateCreditNote(note.id, { returnToStock: false });

    // C: a counter sale, paid into the other account. It delivers on the spot.
    await prisma.stockLevel.create({
      data: { productId: s.productId, warehouseId: s.warehouseId, quantity: dec(5) },
    });
    const c = await sellAtCounter({
      warehouseId: s.warehouseId,
      accountId: other.id,
      rate: "1",
      discountPct: "0",
      lines: [
        { productId: s.productId, description: "Part", quantity: "1", unitPrice: "30", discountPct: "0", taxRate: "0" },
      ],
    });
    return { s, other, a, b, c };
  }

  it("shows counter sales only", async () => {
    const { c } = await seed();
    const { rows, total } = await getInvoices({ ...base, view: "counter" });
    expect(total).toBe(1);
    expect(rows[0].id).toBe(c.id);
  });

  it("filters by the account the money was paid into", async () => {
    const { s, other, a, c } = await seed();
    expect((await getInvoices({ ...base, pageSize: 10, accountIds: [s.accountId] })).rows.map((r) => r.id)).toEqual([a.id]);
    expect((await getInvoices({ ...base, pageSize: 10, accountIds: [other.id] })).rows.map((r) => r.id)).toEqual([c.id]);
  });

  it("filters invoices with returns, and without", async () => {
    const { a, b, c } = await seed();
    expect((await getInvoices({ ...base, pageSize: 10, returns: "with" })).rows.map((r) => r.id)).toEqual([b.id]);
    expect(
      (await getInvoices({ ...base, pageSize: 10, returns: "without" })).rows.map((r) => r.id).sort(),
    ).toEqual([a.id, c.id].sort());
  });

  it("totals amount and remaining per currency over the whole list", async () => {
    await seed();
    const { rows, totals } = await getInvoices(base);
    expect(rows).toHaveLength(1); // one page
    const total = (currency: string) => totals.find((t) => t.currency === currency)?.total.toString();
    expect(totals).toHaveLength(2);
    expect(total("LYD")).toBe("200"); // two old dinar invoices of 100
    expect(total("USD")).toBe("30"); // the counter sale
    expect(totals[0].remaining.toString()).toBe("50"); // B: 100 − 50 returned
  });
});

describe("returns list — filtering by what happened to the money", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("finds a fully refunded return under REFUNDED, and not under CREDIT", async () => {
    const { createReturn, getInvoiceCreditables, registerPayment } = await import(
      "@/modules/invoices/service"
    );
    const { getCreditNotes } = await import("@/modules/invoices/queries");
    const setup = await setupSale({ openingBalance: 1000 });

    // Refunded in full on the spot.
    const { invoice: a } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: a.id, amount: "100" }],
    });
    const [lineA] = await getInvoiceCreditables(a.id);
    const { note: refunded } = await createReturn({
      invoiceId: a.id,
      returnToStock: false,
      lines: [{ invoiceLineId: lineA!.lineId, quantity: "1" }],
      refundAccountId: setup.accountId,
      refundAmount: "20",
    });

    // Kept as credit.
    const { invoice: b } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: b.id, amount: "100" }],
    });
    const [lineB] = await getInvoiceCreditables(b.id);
    const { note: kept } = await createReturn({
      invoiceId: b.id,
      returnToStock: false,
      lines: [{ invoiceLineId: lineB!.lineId, quantity: "1" }],
    });

    const base = { page: 1, pageSize: 50, q: "", sort: null };
    const ids = async (returnStatus: ("REFUNDED" | "CREDIT")[]) =>
      (await getCreditNotes({ ...base, returnStatus })).rows.map((r) => r.id);
    expect(await ids(["REFUNDED"])).toEqual([refunded.id]);
    expect(await ids(["CREDIT"])).toEqual([kept.id]);
  });
});

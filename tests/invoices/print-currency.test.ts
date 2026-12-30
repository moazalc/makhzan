import { beforeEach, describe, expect, it } from "vitest";
import { perMain } from "../helpers/rates";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { applyMovement } from "@/modules/warehouses/service";
import { createAccount } from "@/modules/banking/service";
import { getInvoiceForPrint } from "@/modules/invoices/service/invoice-reads";
import { registerPayment, sellAtCounter } from "@/modules/invoices/service";
import { inPaidCurrency, paidCurrency } from "@/modules/invoices/print-currency";

// A sale paid in dinars can be printed in dinars, and says what was handed over.

async function shop() {
  await prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom: new Date(Date.now() - 3_600_000), rateToMain: perMain("11.6") },
  });
  const setup = await setupSale({ currency: "USD" });
  await applyMovement(prisma, {
    productId: setup.productId, warehouseId: setup.warehouseId, type: "ADJUSTMENT", qtyDelta: dec(50),
  });
  const lyd = await createAccount({ name: "الصندوق", type: "CASH", currency: "LYD", isDefault: false });
  return { ...setup, lyd };
}
type Shop = Awaited<ReturnType<typeof shop>>;

const sell = (s: Shop, prices: [string, string][], extra: { collected?: string; accountId?: string; rate?: string } = {}) =>
  sellAtCounter({
    warehouseId: s.warehouseId, accountId: s.lyd.id, rate: "11.6", discountPct: "0", ...extra,
    lines: prices.map(([unitPrice, quantity]) => ({
      productId: s.productId, description: "Part", quantity, unitPrice, discountPct: "0", taxRate: "0",
    })),
  });
const read = async (id: string) => (await getInvoiceForPrint(id))!.invoice;
const sum = (values: unknown[]) => Math.round(values.reduce<number>((s, v) => s + Number(v), 0) * 100) / 100;

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("printing a sale in the currency it was paid in", () => {
  it("a counter sale totals exactly what went into the drawer", async () => {
    const s = await shop();
    const invoice = await read((await sell(s, [["16.32", "1"]])).id);
    expect(paidCurrency(invoice)).toBe("LYD");
    expect(invoice.customer.isWalkIn).toBe(true);
    const printed = inPaidCurrency(invoice);
    expect(printed).toMatchObject({ currency: "LYD", total: 189.31, paidAmount: 189.31, subtotal: 189.31, rounding: 0 });
    expect(printed.lines[0]).toMatchObject({ unitPrice: 189.31, lineTotal: 189.31 });
  });

  it("several lines still add up to the total", async () => {
    const s = await shop();
    const invoice = await read((await sell(s, [["3.33", "3"], ["7.77", "1"], ["1.11", "7"], ["0.57", "1"]])).id);
    const printed = inPaidCurrency(invoice);
    expect(sum(printed.lines.map((l) => l.lineTotal))).toBe(printed.total);
    expect(printed.total).toBe(printed.paidAmount);
  });

  it("names the coins rounded off", async () => {
    const s = await shop();
    const invoice = await read((await sell(s, [["16.32", "1"]], { collected: "189" })).id);
    const printed = inPaidCurrency(invoice);
    expect(Number(printed.paidAmount)).toBe(189);
    expect(Number(printed.total)).toBeCloseTo(189.31, 2);
    expect(Number(printed.total) - Number(printed.rounding)).toBeCloseTo(189, 2);
  });

  it("is not offered for a sale paid in dollars, or one not fully paid in dinars", async () => {
    const s = await shop();
    expect(paidCurrency(await read((await sell(s, [["10", "1"]], { accountId: s.accountId, rate: undefined })).id))).toBeNull();

    const { invoice } = await makeValidatedInvoice(s, [{ quantity: 1, unitPrice: 100 }], "USD");
    expect(paidCurrency(await read(invoice.id))).toBeNull();
    const pay = (accountId: string, rate?: string) =>
      registerPayment({ customerId: s.customerId, accountId, rate, allocations: [{ invoiceId: invoice.id, amount: "50" }] });
    await pay(s.lyd.id, "11.6");
    expect(paidCurrency(await read(invoice.id))).toBeNull();
    await pay(s.accountId);
    expect(paidCurrency(await read(invoice.id))).toBeNull();
  });
});

import { perMainOf } from "@/lib/measure";
import { perMain as toRate } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty } from "../helpers/fixtures";
import { createAccount } from "@/modules/banking/service";
import {
  confirmOrder,
  createInvoiceFromPO,
  createLandedCost,
  createPurchaseOrder,
  payLandedCost,
  updateLandedCost,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Landed cost lines and their payments freeze a USD value (lib/measure.ts): a
// dollar line measures to its own amount, a dinar line at the rate typed on it
// ("1 USD = N"), and a payment at its cash movement's
// rate — except a dollar line's, which keeps the line's rate like its base.
// ---------------------------------------------------------------------------

const usdRate = (rate: string, effectiveFrom = new Date(Date.now() - 3_600_000)) =>
  prisma.currencyRate.create({ data: { currency: "LYD", effectiveFrom, rateToMain: toRate(rate) } });

const str = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));

const lineInput = (categoryId: string, customs = "1500", perMain = "10") => [
  { label: "Customs", categoryId, amount: customs, currency: "LYD" as const, perMain },
  { label: "Freight", categoryId, amount: "200", currency: "USD" as const },
];

async function setup() {
  const [vendor, product, category] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    prisma.expenseCategory.create({ data: { name: "شحن" } }),
  ]);
  const order = await createPurchaseOrder({
    customerId: vendor.id,
    currency: "USD",
    discountPct: "0",
    lines: [
      { productId: product.id, description: "Filter", quantity: "10", unitPrice: "10", discountPct: "0", taxRate: "0" },
    ],
  });
  await confirmOrder(order.id);
  const invoice = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(invoice.id, "V-1");
  const doc = await createLandedCost({ invoiceId: invoice.id, lines: lineInput(category.id) });
  const lyd = await createAccount({
    name: "الصندوق",
    type: "CASH",
    currency: "LYD",
    isDefault: false,
    openingBalance: "100000",
  });
  return { invoiceId: invoice.id, docId: doc.id, categoryId: category.id, lydId: lyd.id };
}

const lineOf = (docId: string, label: string) =>
  prisma.landedCostLine.findFirstOrThrow({ where: { landedCostId: docId, label } });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await usdRate("10");
});

describe("landed cost lines", () => {
  it("measure a dollar line at itself and a dinar line at its typed rate", async () => {
    const s = await setup();
    const customs = await lineOf(s.docId, "Customs");
    const freight = await lineOf(s.docId, "Freight");
    expect(perMainOf(customs.rateToMain!).toString()).toBe("10");
    expect(str(customs.amountMain)).toBe("150.00");
    expect(freight.rateToMain!.toString()).toBe("1");
    expect(str(freight.amountMain)).toBe("200.00");
  });

  it("take a dinar rate that is not the table's", async () => {
    const s = await setup();
    await updateLandedCost(s.docId, { invoiceId: s.invoiceId, lines: lineInput(s.categoryId, "1500", "12") });
    const customs = await lineOf(s.docId, "Customs");
    expect(perMainOf(customs.rateToMain!).toString()).toBe("12");
    expect(str(customs.amountMain)).toBe("125.00");
  });

  it("are re-measured when the document is edited", async () => {
    const s = await setup();
    await updateLandedCost(s.docId, { invoiceId: s.invoiceId, lines: lineInput(s.categoryId, "3000") });
    expect(str((await lineOf(s.docId, "Customs")).amountMain)).toBe("300.00");
  });
});

describe("landed cost payments", () => {
  it("measure at the cash movement's rate, or a dollar line's own", async () => {
    const s = await setup();
    await usdRate("12", new Date());
    const customs = await lineOf(s.docId, "Customs");
    const freight = await lineOf(s.docId, "Freight");

    await payLandedCost({
      landedCostId: s.docId,
      settlements: [
        { landedCostLineId: customs.id, amount: "1500", method: "CASH", accountId: s.lydId },
        { landedCostLineId: freight.id, amount: "200", method: "CASH", accountId: s.lydId, rate: "12" },
      ],
    });

    const paid = await prisma.landedCostPayment.findFirstOrThrow({
      where: { landedCostLineId: customs.id },
    });
    const cash = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: paid.cashTxnId! } });
    expect(perMainOf(paid.rateToMain!).toString()).toBe("12");
    expect(paid.rateToMain!.equals(cash.rateToMain!)).toBe(true);
    expect(str(paid.amountMain)).toBe("125.00");

    const paidFreight = await prisma.landedCostPayment.findFirstOrThrow({
      where: { landedCostLineId: freight.id },
    });
    expect(paidFreight.rateToMain!.toString()).toBe("1");
    expect(str(paidFreight.amountMain)).toBe("200.00");
  });
});

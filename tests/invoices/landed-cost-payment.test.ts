import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { createAccount } from "@/modules/banking/service";
import {
  confirmOrder,
  createInvoiceFromPO,
  createLandedCost,
  createPurchaseOrder,
  getLandedCost,
  payLandedCost,
  updateLandedCost,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Per-cost settlement of a landed-cost document.
//
// A shipment's costs are not one bill: the sea freight is invoiced in dollars by
// the shipping line, the customs duty in dinars by the authority, and the
// clearing agent is as often as not paid by the vendor on our behalf. The old
// dialog could express none of that — it settled the document as one base-
// currency lump — so every test here is a case that previously had no shape.
//
// The load-bearing rule: the ONLY exchange rate in play is the one frozen on the
// cost line. It is already inside `Product.costPriceBase` and inside the
// reported margin of everything sold from this stock, so a payer must not be
// able to settle at a different one.
// ---------------------------------------------------------------------------

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

async function setup() {
  const [vendor, product, warehouse, category] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
    prisma.expenseCategory.create({ data: { name: "شحن" } }),
  ]);
  await prisma.exchangeRate.create({
    data: { currency: "USD", effectiveFrom: on("2020-01-01"), rateToBase: dec("9") },
  });

  // A validated purchase invoice — the state landed costs need to exist at all.
  const order = await createPurchaseOrder({
    customerId: vendor.id,
    currency: "USD",
    discountPct: "0",
    lines: [
      {
        productId: product.id,
        description: "Filter",
        quantity: "100",
        unitPrice: "10",
        discountPct: "0",
        taxRate: "0",
      },
    ],
  });
  await confirmOrder(order.id);
  const invoice = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(invoice.id, `V-${order.ref}`);

  // Freight quoted in dollars at 9, customs quoted in dinars. Both on the same
  // حاوية, each carrying its own rate into base.
  const doc = await createLandedCost({
    invoiceId: invoice.id,
    lines: [
      {
        label: "Freight",
        categoryId: category.id,
        amount: "200",
        currency: "USD",
      },
      {
        label: "Customs",
        categoryId: category.id,
        amount: "1500",
        currency: "LYD",
        perMain: "9",
      },
    ],
  });

  const lines = await prisma.landedCostLine.findMany({
    where: { landedCostId: doc.id },
    orderBy: { label: "asc" },
  });
  // Funded, because overdraft is blocked by default and these tests are about
  // which account the money leaves, not about the floor guard.
  const [usdAcct, lydAcct] = await Promise.all([
    createAccount({
      name: "USD",
      type: "CURRENT",
      currency: "USD",
      isDefault: false,
      openingBalance: "10000",
    }),
    createAccount({
      name: "الصندوق",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
      openingBalance: "100000",
    }),
  ]);

  return {
    vendorId: vendor.id,
    invoiceId: invoice.id,
    docId: doc.id,
    categoryId: category.id,
    warehouseId: warehouse.id,
    freight: lines.find((l) => l.label === "Freight")!,
    customs: lines.find((l) => l.label === "Customs")!,
    usdAcctId: usdAcct.id,
    lydAcctId: lydAcct.id,
  };
}

const docOf = (id: string) => prisma.landedCost.findUniqueOrThrow({ where: { id } });
const lineOf = (id: string) => prisma.landedCostLine.findUniqueOrThrow({ where: { id } });
const balanceOf = async (id: string) =>
  (await prisma.bankAccount.findUniqueOrThrow({ where: { id } })).balance;

describe("landed cost — per-cost settlement", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("pays a dollar freight bill from the dollar account with no conversion at all", async () => {
    const s = await setup();

    await payLandedCost({
      landedCostId: s.docId,
      settlements: [
        { landedCostLineId: s.freight.id, amount: "200", method: "CASH", accountId: s.usdAcctId },
      ],
    });

    // $200 left the dollar account as $200 — the case the old base-currency-only
    // dialog could not express.
    expect((await balanceOf(s.usdAcctId)).equals(dec(9800))).toBe(true);
    // The line tracks its own currency; the document tracks base.
    expect((await lineOf(s.freight.id)).paidAmount.equals(dec(200))).toBe(true);
    const doc = await docOf(s.docId);
    expect(doc.paidAmount.equals(dec(1800))).toBe(true); // 200 × 9
    expect(doc.status).toBe("PARTIAL"); // customs still owed
  });

  it("pays the same freight bill from the dinar account at the rate typed, and leaves the cost alone", async () => {
    const s = await setup();
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: on("2026-01-01"), rateToBase: dec("12") },
    });

    await payLandedCost({
      landedCostId: s.docId,
      settlements: [
        { landedCostLineId: s.freight.id, amount: "200", method: "CASH", accountId: s.lydAcctId, rate: "12.5" },
      ],
    });

    // 200 × 12.5 left the till; the document still counts the cost at the 9 it
    // went into stock at.
    expect((await balanceOf(s.lydAcctId)).equals(dec(97500))).toBe(true);
    expect((await docOf(s.docId)).paidAmount.equals(dec(1800))).toBe(true);

    const payment = await prisma.landedCostPayment.findFirstOrThrow({
      where: { landedCostId: s.docId },
    });
    expect(payment.exchangeRate.equals(dec(9))).toBe(true);
    expect(payment.lineAmount.equals(dec(200))).toBe(true);
    expect(payment.lineCurrency).toBe("USD");
    // Two hundred dollars were owed and two hundred were paid.
    const cash = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: payment.cashTxnId! } });
    expect(payment.amountMain!.toFixed(2)).toBe("200.00");
    expect(cash.amountDeltaMain!.toFixed(2)).toBe("-200.00");
  });

  it("settles every cost its own way in one submission, and closes the document", async () => {
    const s = await setup();

    await payLandedCost({
      landedCostId: s.docId,
      settlements: [
        { landedCostLineId: s.freight.id, amount: "200", method: "CASH", accountId: s.usdAcctId },
        { landedCostLineId: s.customs.id, amount: "1500", method: "CASH", accountId: s.lydAcctId },
      ],
    });

    expect((await balanceOf(s.usdAcctId)).equals(dec(9800))).toBe(true);
    expect((await balanceOf(s.lydAcctId)).equals(dec(98500))).toBe(true);

    const doc = await docOf(s.docId);
    expect(doc.paidAmount.equals(dec(3300))).toBe(true); // 1,800 + 1,500
    expect(doc.status).toBe("PAID");
  });

  it("puts a vendor-fronted cost onto their آجل instead of moving cash", async () => {
    const s = await setup();

    await payLandedCost({
      landedCostId: s.docId,
      settlements: [
        { landedCostLineId: s.freight.id, amount: "200", method: "VENDOR" },
      ],
    });

    // No cash moved anywhere…
    expect((await balanceOf(s.usdAcctId)).equals(dec(10000))).toBe(true);
    expect((await balanceOf(s.lydAcctId)).equals(dec(100000))).toBe(true);

    // …but we now owe the vendor $200 MORE. In DOLLARS — they paid the shipping
    // line in dollars, so that is the position we're carrying. The invoice
    // itself already put $1,000 on this balance when it was validated, so the
    // freight sits on top of it: one vendor, one running balance per currency.
    const balance = await prisma.creditBalance.findUniqueOrThrow({
      where: {
        counterpartyId_currency_direction: {
          counterpartyId: s.vendorId,
          currency: "USD",
          direction: "PAYABLE",
        },
      },
    });
    expect(balance.balance.equals(dec(1200))).toBe(true);

    const entry = await prisma.creditEntry.findFirstOrThrow({
      where: { sourceType: "LANDED_COST", sourceId: s.docId },
    });
    expect(entry.type).toBe("ACCRUED");
    expect(entry.exchangeRate.equals(dec(9))).toBe(true);

    // The cost itself is settled all the same — the obligation moved, it didn't
    // vanish.
    expect((await lineOf(s.freight.id)).paidAmount.equals(dec(200))).toBe(true);
    expect((await docOf(s.docId)).paidAmount.equals(dec(1800))).toBe(true);
  });

  it("settles one cost in instalments, in that cost's own currency", async () => {
    const s = await setup();
    const pay = (amount: string) =>
      payLandedCost({
        landedCostId: s.docId,
        settlements: [
          { landedCostLineId: s.freight.id, amount, method: "CASH", accountId: s.usdAcctId },
        ],
      });

    await pay("120");
    expect((await lineOf(s.freight.id)).paidAmount.equals(dec(120))).toBe(true);
    await pay("80");
    expect((await lineOf(s.freight.id)).paidAmount.equals(dec(200))).toBe(true);

    // And not a dollar more.
    await expect(pay("1")).rejects.toThrow("OVER_PAYMENT");
  });

  it("refuses more than the cost still owes, and refuses the same cost twice in one go", async () => {
    const s = await setup();

    await expect(
      payLandedCost({
        landedCostId: s.docId,
        settlements: [
          { landedCostLineId: s.freight.id, amount: "201", method: "CASH", accountId: s.usdAcctId },
        ],
      }),
    ).rejects.toThrow("OVER_PAYMENT");

    // Two rows against one line would each be checked against the same stale
    // paidAmount and could jointly overshoot.
    await expect(
      payLandedCost({
        landedCostId: s.docId,
        settlements: [
          { landedCostLineId: s.freight.id, amount: "150", method: "CASH", accountId: s.usdAcctId },
          { landedCostLineId: s.freight.id, amount: "150", method: "CASH", accountId: s.usdAcctId },
        ],
      }),
    ).rejects.toThrow("DUPLICATE_LINE");

    // Nothing was written by either attempt.
    expect((await docOf(s.docId)).paidAmount.equals(dec(0))).toBe(true);
  });

  it("pays from an account in a third currency, but not without a rate", async () => {
    const s = await setup();
    await prisma.exchangeRate.create({
      data: { currency: "AED", effectiveFrom: on("2026-01-01"), rateToBase: dec("2.5") },
    });
    const aed = await createAccount({
      name: "AED",
      type: "CURRENT",
      currency: "AED",
      isDefault: false,
      openingBalance: "1000",
    });
    const pay = (rate?: string) =>
      payLandedCost({
        landedCostId: s.docId,
        settlements: [
          { landedCostLineId: s.freight.id, amount: "200", method: "CASH", accountId: aed.id, rate },
        ],
      });

    await expect(pay()).rejects.toThrow("RATE_REQUIRED");
    await pay("3.67");
    expect((await balanceOf(aed.id)).equals(dec(266))).toBe(true);
  });

  it("locks the document against edits once anything has been paid", async () => {
    const s = await setup();
    await payLandedCost({
      landedCostId: s.docId,
      settlements: [
        { landedCostLineId: s.customs.id, amount: "500", method: "CASH", accountId: s.lydAcctId },
      ],
    });

    // Lines are replaced wholesale on edit, and payments now name the line they
    // settled — so a replace would either orphan that link or move a paid
    // settlement onto whatever cost took its place.
    await expect(
      updateLandedCost(s.docId, {
        invoiceId: s.invoiceId,
        lines: [
          {
            label: "Freight",
            categoryId: s.categoryId,
            amount: "999",
            currency: "USD",
          },
        ],
      }),
    ).rejects.toThrow("LANDED_COST_PAID");
  });

  it("reports each cost's own remaining, and says how each was paid", async () => {
    const s = await setup();
    await payLandedCost({
      landedCostId: s.docId,
      settlements: [
        { landedCostLineId: s.freight.id, amount: "50", method: "CASH", accountId: s.usdAcctId },
        { landedCostLineId: s.customs.id, amount: "1500", method: "VENDOR" },
      ],
    });

    const view = (await getLandedCost(s.docId))!;
    const freight = view.lines.find((l) => l.label === "Freight")!;
    const customs = view.lines.find((l) => l.label === "Customs")!;
    // Per cost, in that cost's own currency — $150 of freight left, customs done.
    expect(Number(freight.remaining)).toBe(150);
    expect(Number(customs.remaining)).toBe(0);

    const cash = view.payments.find((p) => p.paidBy === "CASH")!;
    expect(cash.lineLabel).toBe("Freight");
    expect(cash.lineCurrency).toBe("USD");
    expect(Number(cash.cashAmount)).toBe(50);

    const credit = view.payments.find((p) => p.paidBy === "VENDOR")!;
    expect(credit.lineLabel).toBe("Customs");
    expect(credit.cashAmount).toBeNull();
    expect(credit.vendorName).toBeTruthy();
  });
});

import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { setupSale } from "../helpers/invoice-flow";
import { applyMovement } from "@/modules/warehouses/service";
import { createAccount } from "@/modules/banking/service";
import { getInvoiceForPrint } from "@/modules/invoices/service/invoice-reads";
import {
  createReturn,
  getReturnContext,
  refundAtCounter,
  sellAtCounter,
  undoDiscount,
} from "@/modules/invoices/service";
import { runChecks } from "@/lib/reconcile/run";

// The counter: every sale is in dollars, and a customer may hand over dinars at
// the rate agreed at that moment.

const str = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));
const failures = async () => (await runChecks(prisma)).filter((r) => !r.ok);
const drawerOf = (id: string) => prisma.bankAccount.findUniqueOrThrow({ where: { id } });

async function counter() {
  await prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom: new Date(Date.now() - 60_000), rateToMain: perMain(7) },
  });
  const setup = await setupSale({ currency: "USD" });
  await applyMovement(prisma, {
    productId: setup.productId,
    warehouseId: setup.warehouseId,
    type: "ADJUSTMENT",
    qtyDelta: dec(5),
  });
  const lyd = await createAccount({ name: "الصندوق", type: "CASH", currency: "LYD", isDefault: false });
  return { ...setup, lyd };
}

const sell = (
  s: Awaited<ReturnType<typeof counter>>,
  unitPrice: string,
  extra: { rate?: string; collected?: string; accountId?: string },
) =>
  sellAtCounter({
    warehouseId: s.warehouseId,
    accountId: s.lyd.id,
    discountPct: "0",
    ...extra,
    lines: [
      { productId: s.productId, description: "Part", quantity: "1", unitPrice, discountPct: "0", taxRate: "0" },
    ],
  });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("a counter sale paid in dinars", () => {
  it("is a dollar sale, and the drawer takes the dinars at that rate", async () => {
    const s = await counter();
    const sale = await sell(s, "100", { rate: "7" });

    expect(sale.currency).toBe("USD");
    expect(sale.status).toBe("PAID");
    expect(str(sale.total)).toBe("100.00");
    const drawer = await drawerOf(s.lyd.id);
    expect(str(drawer.balance)).toBe("700.00");
    expect(str(drawer.bookWorthMain)).toBe("100.00");
    expect(await failures()).toEqual([]);
  });

  it("takes the typed rate over the list's, and needs one", async () => {
    const s = await counter();
    await expect(sell(s, "100", {})).rejects.toMatchObject({ code: "RATE_REQUIRED" });
    await sell(s, "100", { rate: "7.2" });

    const drawer = await drawerOf(s.lyd.id);
    expect(str(drawer.balance)).toBe("720.00");
    expect(str(drawer.bookWorthMain)).toBe("100.00");
    expect(await failures()).toEqual([]);
  });

  it("dollars need no rate", async () => {
    const s = await counter();
    const sale = await sell(s, "100", { accountId: s.accountId });
    expect(sale.status).toBe("PAID");
    expect(str((await drawerOf(s.accountId)).balance)).toBe("100.00");
    expect(await failures()).toEqual([]);
  });

  it("rounds the coins off, and the invoice says so", async () => {
    const s = await counter();
    // $100.33 at 7 is 702.31; he hands over 700.
    const sale = await sell(s, "100.33", { rate: "7", collected: "700" });

    expect(sale.status).toBe("PAID");
    expect(str(sale.paidAmount)).toBe("100.00");
    expect(str(sale.lateDiscount)).toBe("0.33");
    expect(str((await drawerOf(s.lyd.id)).balance)).toBe("700.00");
    expect((await getInvoiceForPrint(sale.id))!.invoice.rounding.toString()).toBe("0.33");
    // Part of the sale, not a favour somebody can take back later.
    const row = await prisma.invoiceDiscount.findFirstOrThrow({ where: { invoiceId: sale.id } });
    expect(row.rounding).toBe(true);
    await expect(undoDiscount(row.id)).rejects.toMatchObject({ code: "NOT_DISCOUNTABLE" });
    expect(await failures()).toEqual([]);
  });

  it("rounds up too", async () => {
    const s = await counter();
    // $99.66 at 7 is 697.62; he hands over 700 and waves the change away.
    const sale = await sell(s, "99.66", { rate: "7", collected: "700" });

    expect(sale.status).toBe("PAID");
    expect(str(sale.paidAmount)).toBe("100.00");
    expect(str(sale.lateDiscount)).toBe("-0.34");
    expect(await failures()).toEqual([]);
  });

  it("refuses more than 1% as rounding", async () => {
    const s = await counter();
    await expect(sell(s, "100", { rate: "7", collected: "690" })).rejects.toMatchObject({
      code: "ROUNDING_TOO_LARGE",
    });
    expect(await prisma.invoice.count()).toBe(0);
  });
});

describe("taking it back", () => {
  const lineOf = (invoiceId: string) => prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId } });

  it("hands back the same dinars though the rate has moved", async () => {
    const s = await counter();
    const sale = await sell(s, "100", { rate: "7" });
    await prisma.currencyRate.create({
      data: { currency: "LYD", effectiveFrom: new Date(), rateToMain: perMain(9) },
    });

    expect(await getReturnContext(sale.id)).toMatchObject({
      takenAt: { currency: "LYD", rate: "7", accountId: s.lyd.id },
    });
    await refundAtCounter({
      invoiceId: sale.id,
      accountId: s.lyd.id,
      returnToStock: true,
      lines: [{ invoiceLineId: (await lineOf(sale.id)).id, quantity: "1", warehouseId: s.warehouseId }],
    });

    const drawer = await drawerOf(s.lyd.id);
    expect(str(drawer.balance)).toBe("0.00");
    expect(str(drawer.bookWorthMain)).toBe("0.00");
    expect(await failures()).toEqual([]);
  });

  it("gives back what he paid, rounding included", async () => {
    const s = await counter();
    const sale = await sell(s, "100.33", { rate: "7", collected: "700" });
    const { note } = await createReturn({
      invoiceId: sale.id,
      returnToStock: false,
      lines: [{ invoiceLineId: (await lineOf(sale.id)).id, quantity: "1" }],
      refundAccountId: s.lyd.id,
      refundAmount: "100",
    });

    expect(str(note.total)).toBe("100.00");
    expect(str((await drawerOf(s.lyd.id)).balance)).toBe("0.00");
    expect(await failures()).toEqual([]);
  });
});

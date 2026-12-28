import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { makeProduct, makeThirdParty } from "../helpers/fixtures";
import { makeValidatedInvoice } from "../helpers/invoice-flow";
import {
  confirmOrder,
  createPurchaseOrder,
  listOpenOrders,
} from "@/modules/invoices/service";
import { getSalesPulse, sameDaysLastMonth } from "@/modules/invoices/sales-pulse";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// The dashboard's "how are we doing" numbers (2026-09-22 redesign).
//
// What is worth testing is the comparison WINDOW: "September so far" against
// the whole of August makes every month look like a collapse until the 30th,
// so the comparison is the same days of last month — clamped when last month
// is shorter, so 31 March compares against all of February rather than
// spilling into March.
// ---------------------------------------------------------------------------

const on = (day: string) => new Date(`${day}T10:00:00.000Z`);

describe("sameDaysLastMonth", () => {
  it.each([
    ["2026-09-22", "2026-08-01", "2026-08-22"],
    ["2026-01-15", "2025-12-01", "2025-12-15"],
    ["2026-03-31", "2026-02-01", "2026-02-28"],
    ["2028-03-30", "2028-02-01", "2028-02-29"],
    ["2026-05-01", "2026-04-01", "2026-04-01"],
  ])("%s compares against %s – %s", (today, from, to) => {
    expect(sameDaysLastMonth(today)).toEqual({ from, to });
  });
});

describe("getSalesPulse", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  async function sell(unitPrice: number, day: string) {
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    const { invoice } = await makeValidatedInvoice(
      { customerId: customer.id, productId: product.id },
      [{ quantity: 1, unitPrice }],
      "LYD",
    );
    await prisma.invoice.update({ where: { id: invoice.id }, data: { date: on(day) } });
  }

  it("compares this month so far with the same days of last month", async () => {
    await sell(1000, "2026-05-10");
    await sell(500, "2026-04-05");
    // After the 20th of April: in April's bar, but NOT in the comparison.
    await sell(700, "2026-04-25");

    const pulse = await getSalesPulse(on("2026-05-20"));

    // In dollars, at the seeded rate of 5.
    expect(Number(pulse.month.revenue)).toBe(200);
    expect(Number(pulse.previous.revenue)).toBe(100);
  });

  it("returns a chronological trend with empty months filled and leading ones trimmed", async () => {
    await sell(300, "2026-02-10");
    await sell(1000, "2026-05-10");

    const pulse = await getSalesPulse(on("2026-05-20"));

    expect(pulse.trend.map((p) => p.month)).toEqual([
      "2026-02",
      "2026-03",
      "2026-04",
      "2026-05",
    ]);
    expect(pulse.trend.map((p) => p.revenue)).toEqual([60, 0, 0, 200]);
  });

  it("the dashboard tiles read dollars", async () => {
    await prisma.currencyRate.create({
      data: { currency: "LYD", effectiveFrom: on("2020-01-01"), rateToMain: perMain("10") },
    });
    await sell(1000, "2026-05-10");

    const pulse = await getSalesPulse(on("2026-05-20"));

    expect(pulse.currency).toBe("USD");
    expect(pulse.month.revenue).toBe("100");
  });

  it("a month with no rate reads unknown, not zero", async () => {
    await sell(1000, "2026-05-10");
    await prisma.invoice.updateMany({ data: { rateToMain: null } });

    const pulse = await getSalesPulse(on("2026-05-20"));

    expect(pulse.month.revenue).toBeNull();
    expect(pulse.month.margin).toBeNull();
    expect(pulse.trend.at(-1)).toMatchObject({ month: "2026-05", revenue: null, margin: null });
  });

  it("is refused without the sales report permission", async () => {
    await asUser(["invoices:read"]);
    await expect(getSalesPulse(on("2026-05-20"))).rejects.toThrow(ForbiddenError);
  });
});

describe("listOpenOrders", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("lists confirmed orders only, oldest first", async () => {
    const [vendor, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    const order = () =>
      createPurchaseOrder({
        customerId: vendor.id,
        currency: "LYD",
        discountPct: "0",
        lines: [
          {
            productId: product.id,
            description: "Part",
            quantity: "1",
            unitPrice: "10",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

    const newer = await order();
    const older = await order();
    await order(); // stays DRAFT — nothing committed, nothing to move
    await confirmOrder(newer.id);
    await confirmOrder(older.id);
    await prisma.order.update({ where: { id: older.id }, data: { date: on("2026-01-01") } });

    const rows = await listOpenOrders(10);

    expect(rows.map((r) => r.id)).toEqual([older.id, newer.id]);
    expect(rows[0]).toMatchObject({ direction: "PURCHASE", partyId: vendor.id });
  });
});

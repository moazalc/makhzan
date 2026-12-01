import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice } from "../helpers/invoice-flow";
import { getBeforeAfter } from "@/modules/reports/before-after";
import { runSalesMargin, type SalesMarginExtra } from "@/modules/invoices/reports";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { resolvePeriod, type PeriodSettings } from "@/lib/reports/period";
import type { ReportParams } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// The before/after page: the old (dinar) and new (dollar) figures side by side,
// printed for the client before the switch goes live.
//
// The one property that matters is that both columns come from the SAME runs
// the reports use — a page that computed its own "before" would be a second
// definition of margin, and the client would be comparing two queries rather
// than two measures.
// ---------------------------------------------------------------------------

const SETTINGS: PeriodSettings = { fiscalYearStartMonth: 1, timezone: "Africa/Tripoli", weekStartDay: 0 };
const on = (day: string) => new Date(`${day}T10:00:00.000Z`);

const may = resolvePeriod({ period: "custom", from: "2026-05-01", to: "2026-05-31" }, SETTINGS, on("2026-05-15"));

/**
 * A validated LYD sale of one unit, its cost frozen on the line as the
 * reports' first dollar test has it: 600 dinars, 60 dollars.
 */
async function sell(unitPrice: number, day: string, { cost = true }: { cost?: boolean } = {}) {
  const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
  const { invoice } = await makeValidatedInvoice(
    { customerId: customer.id, productId: product.id },
    [{ quantity: 1, unitPrice }],
    "LYD",
  );
  if (cost) {
    await prisma.invoiceLine.updateMany({
      where: { invoiceId: invoice.id },
      data: { expectedUnitCostBase: dec("600"), expectedUnitCostUsd: dec("60") },
    });
  }
  await prisma.invoice.update({ where: { id: invoice.id }, data: { date: on(day) } });
  return invoice;
}

/** Params for the sales report itself, sliced by customer as its screen defaults to. */
function reportParams(): ReportParams<SalesMarginExtra> {
  return {
    baseCurrency: "LYD",
    measureCurrency: "USD",
    period: may,
    previous: null,
    compare: "none",
    dimension: { key: "party", label: { en: "Customer", ar: "الزبون" }, chart: "grouped-bar" },
    filters: {},
    extra: { direction: "sale" },
    search: new URLSearchParams(),
    q: "",
  };
}

describe("before/after", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: on("2020-01-01"), rateToBase: dec("10") },
    });
  });

  it("puts the old and new figures side by side", async () => {
    await sell(1000, "2026-05-10");

    const result = await getBeforeAfter(may);

    expect(result.months).toHaveLength(1);
    const [month] = result.months;
    expect(month.month).toBe("2026-05");
    expect(month.lyd.revenue).toBe("1000");
    expect(month.usd.revenue).toBe("100");
    expect(month.lyd.margin).toBe("400");
    expect(month.usd.margin).toBe("40");
    expect(month.lyd.marginPct).toBe("40");
    expect(month.usd.marginPct).toBe("40");
    expect(result.total).toEqual({ lyd: month.lyd, usd: month.usd });
  });

  it("comes from the same runs as the reports", async () => {
    await sell(1000, "2026-05-10");
    await sell(450, "2026-05-12", { cost: false });
    const unmeasured = await sell(500, "2026-05-20");
    await prisma.invoice.update({ where: { id: unmeasured.id }, data: { usdRate: null } });

    const [result, report] = await Promise.all([getBeforeAfter(may), runSalesMargin(reportParams())]);

    expect(result.total.usd.revenue).toBe(report.totals!.revenueUsd);
    expect(result.total.lyd.revenue).toBe(report.totals!.revenueBase);
    expect(result.total.lyd.margin).toBe(report.totals!.marginBase);
    expect(result.total.usd.margin).toBe(report.totals!.marginUsd);
    expect(result.unmeasured.documents).toBe(report.meta.unmeasured);
    expect(result.unmeasured.documents).toBe(1);
  });

  it("shows sales coverage for each side, from the same run", async () => {
    await sell(1000, "2026-05-10");
    await sell(450, "2026-05-12", { cost: false });
    const unmeasured = await sell(500, "2026-05-20");
    await prisma.invoice.update({ where: { id: unmeasured.id }, data: { usdRate: null } });

    const [result, report] = await Promise.all([getBeforeAfter(may), runSalesMargin(reportParams())]);

    // Dinars: all three lines, two costed. Dollars: the unmeasured one is out.
    expect(result.coverage).toEqual({ lyd: { costed: 2, total: 3 }, usd: { costed: 1, total: 2 } });
    expect(result.coverage.lyd.costed).toBe(report.meta.coverageBase!.costed);
    expect(result.coverage.usd.costed).toBe(report.meta.coverage!.costed);
  });

  it("labels each month the way the sales report does, keyed by its id", async () => {
    await sell(1000, "2026-05-10");

    const [month] = (await getBeforeAfter(may)).months;
    expect(month.month).toBe("2026-05");
    expect(month.label).toBe("2026-05");
  });

  it("an expense period with nothing measured has unknown dollar figures", async () => {
    const rent = await prisma.expenseCategory.create({ data: { name: "Rent", nameEn: "Rent" } });
    await prisma.expense.create({
      data: {
        ref: "E-unmeasured",
        categoryId: rent.id,
        amount: dec(50),
        amountBase: dec(50),
        amountUsd: null,
        exchangeRate: dec(1),
        currency: "LYD",
        status: "PAID",
        date: on("2026-05-04"),
      },
    });
    await sell(1000, "2026-05-10");

    const result = await getBeforeAfter(may);
    expect(result.expenses).toEqual({ lyd: "50", usd: null, marginLessLyd: "350", marginLessUsd: null });
  });

  it("stock today in both measures", async () => {
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: on("2021-01-01"), rateToBase: dec("7.2") },
    });
    const warehouse = await makeWarehouse();
    const product = await makeProduct({ costPriceBase: dec(70), costPriceUsd: dec(10) });
    await prisma.stockLevel.create({ data: { productId: product.id, warehouseId: warehouse.id, quantity: dec(10) } });

    const result = await getBeforeAfter(may);

    expect(result.stock).toEqual({
      lyd: "700",
      usd: "100",
      usdInLydToday: "720",
      cashRateToday: "7.2",
      // The rate in force today may be an old one: its date travels with it.
      cashRateDate: "2021-01-01",
    });
    expect(result.uncosted).toEqual({ lyd: 0, usd: 0 });
  });

  it("counts uncosted stock in each measure", async () => {
    const warehouse = await makeWarehouse();
    const dinarOnly = await makeProduct({ costPriceBase: dec(50), costPriceUsd: null });
    const uncosted = await makeProduct();
    await prisma.stockLevel.create({ data: { productId: dinarOnly.id, warehouseId: warehouse.id, quantity: dec(1) } });
    await prisma.stockLevel.create({ data: { productId: uncosted.id, warehouseId: warehouse.id, quantity: dec(1) } });

    const result = await getBeforeAfter(may);

    // Unknown, never zero.
    expect(result.stock?.lyd).toBeNull();
    expect(result.stock?.usd).toBeNull();
    expect(result.stock?.usdInLydToday).toBeNull();
    expect(result.uncosted).toEqual({ lyd: 1, usd: 2 });
  });

  it("sections follow permissions", async () => {
    await asUser(["reports:sales", "invoices:read"]);

    const result = await getBeforeAfter(may);

    expect(result.expenses).toBeNull();
    expect(result.stock).toBeNull();
    // Stock coverage is a stock figure: unknown to this viewer, not zero.
    expect(result.uncosted).toBeNull();
  });

  it("needs reports:sales", async () => {
    await asUser(["invoices:read", "expenses:manage", "stock:read", "reports:inventory"]);

    await expect(getBeforeAfter(may)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

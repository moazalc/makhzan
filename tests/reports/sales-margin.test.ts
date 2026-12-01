import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { createAccount } from "@/modules/banking/service";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice, makeDraftInvoice, setupSale } from "../helpers/invoice-flow";
import { applyMovement } from "@/modules/warehouses/service";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromPO,
  createPurchaseOrder,
  deliverInvoice,
  getOrderReceivables,
  receivePurchaseOrder,
  validateCreditNote,
  validateVendorInvoice,
  sellAtCounter,
  giveDiscount,
  refundAtCounter,
} from "@/modules/invoices/service";
import { runSalesMargin, salesMarginFilters } from "@/modules/invoices/reports";
import { registerPayment } from "@/modules/invoices/service";
import { summarizeSalesMargin } from "@/modules/invoices/sales-margin-summary";
import type { SalesMarginExtra, SalesMarginRow } from "@/modules/invoices/reports";
import type { ReportParams } from "@/modules/reports/types";
import { comparisonFor, resolvePeriod, type PeriodSettings } from "@/lib/reports/period";

// ---------------------------------------------------------------------------
// Sales and margin — the report the whole phase exists to produce, and the only
// one whose definition the client can disagree with.
//
// Every correctness rule in the design gets a test here, because each of them
// is a way the number can be confidently wrong:
//
//   R2  revenue counts VALIDATED documents only, and credit notes subtract in
//       the period of the NOTE, not of the invoice it credits.
//   R3  a cost that is not known is NOT zero. Coercing it renders as 100%
//       margin — the single most dangerous number this module could print.
//   R4  profit counts from the day the invoice is issued. Until the goods are
//       delivered, the cost is the product's cost frozen at validation; the
//       delivery's actual cost replaces it for whatever has been delivered.
//   R1  measurements are base currency, always.
// ---------------------------------------------------------------------------

const SETTINGS: PeriodSettings = { fiscalYearStartMonth: 1, timezone: "Africa/Tripoli", weekStartDay: 0 };
const on = (day: string) => new Date(`${day}T10:00:00.000Z`);

/** Params for a whole-month window, as the engine would produce them. */
function params(
  month: string,
  over: Partial<ReportParams<SalesMarginExtra>> = {},
): ReportParams<SalesMarginExtra> {
  const period = resolvePeriod(
    { period: "custom", from: `${month}-01`, to: `${month}-28` },
    SETTINGS,
    on(`${month}-15`),
  );
  return {
    baseCurrency: "LYD",
    measureCurrency: "USD",
    period,
    previous: null,
    compare: "none",
    dimension: { key: "party", label: { en: "Customer", ar: "الزبون" }, chart: "grouped-bar" },
    filters: {},
    extra: { direction: "sale" },
    search: new URLSearchParams(),
    q: "",
    ...over,
  };
}

const by = (key: string, over: Partial<ReportParams<SalesMarginExtra>> = {}) =>
  params("2026-05", {
    dimension: { key, label: { en: key, ar: key }, chart: "grouped-bar" },
    ...over,
  });

async function setup() {
  const [vendor, customer, product, warehouse] = await Promise.all([
    makeThirdParty(),
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
  ]);
  return {
    vendorId: vendor.id,
    customerId: customer.id,
    productId: product.id,
    warehouseId: warehouse.id,
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** Buy and receive, which is the only way stock acquires a cost. */
async function buyAndReceive(
  s: Pick<Setup, "vendorId" | "productId" | "warehouseId">,
  { unitPrice, quantity }: { unitPrice: string; quantity: string },
) {
  const order = await createPurchaseOrder({
    customerId: s.vendorId,
    currency: "LYD",
    discountPct: "0",
    lines: [
      {
        productId: s.productId,
        description: "Part",
        quantity,
        unitPrice,
        discountPct: "0",
        taxRate: "0",
      },
    ],
  });
  await confirmOrder(order.id);
  const invoice = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(invoice.id, `V-${order.ref}`);
  const outstanding = (await getOrderReceivables(order.id)).filter((r) => Number(r.remaining) > 0);
  await receivePurchaseOrder({
    orderId: order.id,
    lines: outstanding.map((r) => ({
      productId: r.productId,
      warehouseId: s.warehouseId,
      quantity: r.remaining,
    })),
  });
  return order;
}

/** Moves a document into the month under test — service calls stamp `now`. */
async function dateInvoice(invoiceId: string, day: string) {
  await prisma.invoice.update({ where: { id: invoiceId }, data: { date: on(day) } });
}

async function sell(
  s: Pick<Setup, "customerId" | "productId" | "warehouseId">,
  {
    quantity,
    unitPrice,
    day,
    deliver = true,
    currency = "LYD",
  }: { quantity: number; unitPrice: number; day: string; deliver?: boolean; currency?: "LYD" | "USD" },
) {
  const { invoice } = await makeValidatedInvoice(
    s,
    [{ quantity, unitPrice }],
    currency,
  );
  if (deliver) {
    await deliverInvoice({
      invoiceId: invoice.id,
      lines: [{ productId: s.productId, warehouseId: s.warehouseId, quantity: String(quantity) }],
    });
  }
  await dateInvoice(invoice.id, day);
  return invoice;
}

/**
 * A counter sale, which is the ONLY way the walk-in party gets an invoice:
 * `sellAtCounter` invoices, delivers and takes the cash in one transaction, and
 * the service refuses to leave that shared party holding a balance.
 */
async function sellOverCounter(
  s: Pick<Setup, "productId" | "warehouseId">,
  { quantity, unitPrice, day }: { quantity: number; unitPrice: number; day: string },
) {
  const account = await createAccount({
    name: `till-${day}`,
    type: "CASH",
    currency: "LYD",
    isDefault: false,
  });
  const invoice = await sellAtCounter({
    warehouseId: s.warehouseId,
    accountId: account.id,
    currency: "LYD",
    rateType: "CASH",
    discountPct: "0",
    lines: [
      {
        productId: s.productId,
        description: "Part",
        quantity: String(quantity),
        unitPrice: String(unitPrice),
        discountPct: "0",
        taxRate: "0",
      },
    ],
  });
  await dateInvoice(invoice.id, day);
  return invoice;
}

const num = (value: string | null) => (value === null ? null : Number(value));

describe("sales margin — R2: only validated sales documents count", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("counts a validated, delivered sale at its base revenue and frozen cost", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });

    const result = await runSalesMargin(params("2026-05"));

    expect(result.rows).toHaveLength(1);
    expect(num(result.rows[0].revenueBase)).toBe(1000);
    expect(num(result.rows[0].cogsBase)).toBe(600);
    expect(num(result.rows[0].marginBase)).toBe(400);
    expect(num(result.rows[0].marginPct)).toBe(40);
    expect(result.rows[0].documents).toBe(1);
  });

  it("excludes a draft invoice entirely", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const { invoice } = await makeDraftInvoice(s, [{ quantity: 5, unitPrice: 100 }]);
    await dateInvoice(invoice.id, "2026-05-10");

    const result = await runSalesMargin(params("2026-05"));
    expect(result.rows).toHaveLength(0);
    expect(result.meta.rowCount).toBe(0);
  });

  it("excludes a cancelled invoice", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const invoice = await sell(s, { quantity: 5, unitPrice: 100, day: "2026-05-10" });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { status: "CANCELLED" } });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.rows).toHaveLength(0);
  });

  it("excludes purchase documents from the sale direction", async () => {
    const s = await setup();
    // A purchase in the same window must not appear as revenue.
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await prisma.invoice.updateMany({
      where: { direction: "PURCHASE" },
      data: { date: on("2026-05-05") },
    });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.rows).toHaveLength(0);
  });

  it("excludes a sale outside the window at both ends", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "200" });
    await sell(s, { quantity: 1, unitPrice: 100, day: "2026-04-30" });
    await sell(s, { quantity: 1, unitPrice: 100, day: "2026-05-10" });
    await sell(s, { quantity: 1, unitPrice: 100, day: "2026-06-01" });

    const result = await runSalesMargin(params("2026-05"));
    expect(num(result.rows[0].revenueBase)).toBe(100);
  });
});

describe("sales margin — R2: credit notes subtract, in their own period", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  /** Credits `quantity` off an invoice, dated into `day`'s month. */
  async function credit(
    invoiceId: string,
    quantity: number,
    day: string,
    warehouseId: string,
    returnToStock = true,
  ) {
    const lines = await prisma.invoiceLine.findMany({ where: { invoiceId } });
    const note = await createCreditNote({
      invoiceId,
      returnToStock,
      lines: lines.map((l) => ({
        invoiceLineId: l.id,
        quantity: String(quantity),
        warehouseId,
      })),
    });
    await validateCreditNote(note.id);
    await dateInvoice(note.id, day);
    return note;
  }

  it("subtracts a credit note from revenue", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const invoice = await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await credit(invoice.id, 2, "2026-05-20", s.warehouseId);

    const result = await runSalesMargin(params("2026-05"));
    // 1000 sold, 200 returned.
    expect(num(result.rows[0].revenueBase)).toBe(800);
  });

  it("books the credit in the NOTE's period, not the invoice's", async () => {
    // A return in June is June's event. Backdating it into May would restate a
    // month someone has already read and possibly acted on.
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const invoice = await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await credit(invoice.id, 2, "2026-06-05", s.warehouseId);

    const may = await runSalesMargin(params("2026-05"));
    expect(num(may.rows[0].revenueBase)).toBe(1000);

    const june = await runSalesMargin(params("2026-06"));
    expect(num(june.rows[0].revenueBase)).toBe(-200);
  });

  it("by invoice: the sale and its return are two rows, the return naming its invoice", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const first = await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    const second = await sell(s, { quantity: 1, unitPrice: 100, day: "2026-05-12" });
    const note = await credit(first.id, 2, "2026-05-20", s.warehouseId);

    const result = await runSalesMargin(
      params("2026-05", { dimension: { key: "invoice", label: { en: "Invoice", ar: "الفاتورة" }, chart: "none" } }),
    );
    const sale = await prisma.invoice.findUniqueOrThrow({ where: { id: first.id } });

    // Newest first: the return (20th), then the second sale (12th), then the first (10th).
    expect(result.rows.map((r) => r.id)).toEqual([note.id, second.id, first.id]);

    const [ret, , original] = result.rows;
    expect(num(original.revenueBase)).toBe(1000);
    expect(num(original.marginBase)).toBe(400);
    expect(original.document).toMatchObject({ date: "2026-05-10", isReturn: false, credits: null });

    expect(num(ret.revenueBase)).toBe(-200);
    expect(num(ret.cogsBase)).toBe(-120);
    expect(ret.document).toMatchObject({ date: "2026-05-20", isReturn: true, credits: sale.number });

    // Same totals as any other view of the same window.
    const byParty = await runSalesMargin(params("2026-05"));
    expect(result.totals).toEqual(byParty.totals);
  });

  it("reverses the cost of returned goods, not just the revenue", async () => {
    // Crediting revenue without crediting cost reports a loss on every return.
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const invoice = await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await credit(invoice.id, 2, "2026-05-20", s.warehouseId);

    const result = await runSalesMargin(params("2026-05"));
    expect(num(result.rows[0].cogsBase)).toBe(480); // 8 units at 60
    expect(num(result.rows[0].marginBase)).toBe(320);
  });

  it("keeps the cost of goods that did NOT come back to stock", async () => {
    // Damaged goods, or a price credit: the customer gets money back but the
    // goods are gone, so their cost stays a cost and the loss shows.
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const invoice = await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await credit(invoice.id, 2, "2026-05-20", s.warehouseId, false);

    const result = await runSalesMargin(params("2026-05"));
    expect(num(result.rows[0].revenueBase)).toBe(800);
    expect(num(result.rows[0].cogsBase)).toBe(600); // all 10 units still cost
    expect(num(result.rows[0].marginBase)).toBe(200);
  });

  it("reverses the estimated cost when undelivered goods are credited", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const invoice = await sell(s, {
      quantity: 10,
      unitPrice: 100,
      day: "2026-05-10",
      deliver: false,
    });
    await credit(invoice.id, 2, "2026-05-20", s.warehouseId);

    const result = await runSalesMargin(params("2026-05"));
    expect(num(result.rows[0].revenueBase)).toBe(800);
    expect(num(result.rows[0].cogsBase)).toBe(480);
    expect(num(result.rows[0].marginBase)).toBe(320);
  });
});

describe("sales margin — R3: unknown cost is never zero", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("leaves margin blank and counts the line as uncosted", async () => {
    const s = await setup();
    // Stock with no purchase behind it: an opening count. There is no cost.
    await prisma.stockLevel.create({
      data: { productId: s.productId, warehouseId: s.warehouseId, quantity: dec(50) },
    });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });

    const result = await runSalesMargin(params("2026-05"));

    expect(num(result.rows[0].revenueBase)).toBe(1000);
    // NOT 0, and NOT a 100% margin. Blank means "not known".
    expect(result.rows[0].cogsBase).toBeNull();
    expect(result.rows[0].marginBase).toBeNull();
    expect(result.rows[0].marginPct).toBeNull();
    expect(result.meta.coverage).toEqual({ costed: 0, uncosted: 1 });
  });

  it("reports the costed part and says how much of the answer it is", async () => {
    const s = await setup();
    const uncosted = await makeProduct();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await prisma.stockLevel.create({
      data: { productId: uncosted.id, warehouseId: s.warehouseId, quantity: dec(50) },
    });

    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell(
      { ...s, productId: uncosted.id },
      { quantity: 5, unitPrice: 200, day: "2026-05-11" },
    );

    const result = await runSalesMargin(by("product"));

    expect(result.meta.coverage).toEqual({ costed: 1, uncosted: 1 });
    const rows = Object.fromEntries(result.rows.map((r) => [r.id, r]));
    expect(num(rows[s.productId].marginBase)).toBe(400);
    expect(rows[uncosted.id].marginBase).toBeNull();
    // Revenue is known for both, and the total revenue is complete.
    expect(num(result.totals!.revenueBase)).toBe(2000);
  });

  it("shows profit on the costed lines when a row mixes costed and uncosted", async () => {
    // One uncosted product used to blank the whole customer — and the totals,
    // and the dashboard tile. Its revenue still counts; only its profit is left
    // out, and the row says how many lines that is.
    const s = await setup();
    const uncosted = await makeProduct();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await prisma.stockLevel.create({
      data: { productId: uncosted.id, warehouseId: s.warehouseId, quantity: dec(50) },
    });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell({ ...s, productId: uncosted.id }, { quantity: 5, unitPrice: 200, day: "2026-05-11" });

    const result = await runSalesMargin(params("2026-05")); // by customer: one row
    const row = result.rows[0];
    expect(num(row.revenueBase)).toBe(2000);
    expect(num(row.cogsBase)).toBe(600);
    expect(num(row.marginBase)).toBe(400);
    expect(num(row.marginPct)).toBe(40); // of the 1000 that has a cost
    expect(row.uncostedLines).toBe(1);
    expect(num(result.totals!.marginBase)).toBe(400);
  });

  it("reports no coverage caveat when every line is costed", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.meta.coverage).toEqual({ costed: 1, uncosted: 0 });
  });
});

describe("sales margin — R4: profit counts from the day the invoice is issued", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("shows profit on an undelivered invoice, at the cost frozen when it was issued", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10", deliver: false });

    const result = await runSalesMargin(params("2026-05"));
    expect(num(result.rows[0].revenueBase)).toBe(1000);
    expect(num(result.rows[0].cogsBase)).toBe(600);
    expect(num(result.rows[0].marginBase)).toBe(400);
    expect(result.meta.coverage).toEqual({ costed: 1, uncosted: 0 });
  });

  it("replaces the estimate with the delivery's actual cost once delivered", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const invoice = await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10", deliver: false });

    // The average cost moves to 100 before the goods leave: 100 @ 60 + 100 @ 140.
    await buyAndReceive(s, { unitPrice: "140", quantity: "100" });
    await deliverInvoice({
      invoiceId: invoice.id,
      lines: [{ productId: s.productId, warehouseId: s.warehouseId, quantity: "10" }],
    });

    const result = await runSalesMargin(params("2026-05"));
    expect(num(result.rows[0].cogsBase)).toBe(1000); // 10 × 100, not 10 × 60
  });

  it("does not restate an earlier month's margin when the cost moves later", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });

    // A dearer container lands afterwards and re-averages the product's cost.
    await buyAndReceive(s, { unitPrice: "140", quantity: "100" });

    const result = await runSalesMargin(params("2026-05"));
    // Still 600. THIS is what the frozen line cost exists for.
    expect(num(result.rows[0].cogsBase)).toBe(600);
  });

  it("leaves profit blank for an undelivered product that has no cost at all", async () => {
    const s = await setup();
    await prisma.stockLevel.create({
      data: { productId: s.productId, warehouseId: s.warehouseId, quantity: dec(50) },
    });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10", deliver: false });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.rows[0].cogsBase).toBeNull();
    expect(result.rows[0].marginBase).toBeNull();
    expect(result.meta.coverage).toEqual({ costed: 0, uncosted: 1 });
  });
});

describe("sales margin — R1: every measure is base currency", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: on("2020-01-01"), rateToBase: dec("5") },
    });
  });

  it("converts a foreign-currency sale at the rate frozen on the document", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    // $200 of goods at rate 5 → 1000 base.
    await sell(s, { quantity: 10, unitPrice: 20, day: "2026-05-10", currency: "USD" });

    const result = await runSalesMargin(params("2026-05"));
    expect(num(result.rows[0].revenueBase)).toBe(1000);
    expect(num(result.rows[0].cogsBase)).toBe(600);
  });

  it("sums two currencies into one base total", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "200" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell(s, { quantity: 10, unitPrice: 20, day: "2026-05-11", currency: "USD" });

    const result = await runSalesMargin(params("2026-05"));
    expect(num(result.totals!.revenueBase)).toBe(2000);
    expect(result.meta.baseCurrency).toBe("LYD");
  });
});

describe("sales margin — dimensions", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("groups by party", async () => {
    const s = await setup();
    const other = await makeThirdParty();
    await buyAndReceive(s, { unitPrice: "60", quantity: "200" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell({ ...s, customerId: other.id }, { quantity: 5, unitPrice: 100, day: "2026-05-11" });

    const result = await runSalesMargin(by("party"));
    expect(result.rows).toHaveLength(2);
    // Ranked by revenue, biggest first — the order anyone would act on.
    expect(result.rows[0].id).toBe(s.customerId);
    expect(num(result.rows[0].revenueBase)).toBe(1000);
    expect(num(result.rows[1].revenueBase)).toBe(500);
  });

  it("groups by product", async () => {
    const s = await setup();
    const second = await makeProduct();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await buyAndReceive({ ...s, productId: second.id }, { unitPrice: "10", quantity: "100" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell({ ...s, productId: second.id }, { quantity: 4, unitPrice: 50, day: "2026-05-11" });

    const result = await runSalesMargin(by("product"));
    const rows = Object.fromEntries(result.rows.map((r) => [r.id, r]));
    expect(num(rows[s.productId].revenueBase)).toBe(1000);
    expect(num(rows[second.id].revenueBase)).toBe(200);
    expect(num(rows[second.id].cogsBase)).toBe(40);
  });

  it("groups by month, in the business timezone", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "200" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell(s, { quantity: 5, unitPrice: 100, day: "2026-06-10" });

    const period = resolvePeriod(
      { period: "custom", from: "2026-05-01", to: "2026-06-30" },
      SETTINGS,
      on("2026-06-15"),
    );
    const result = await runSalesMargin({
      ...params("2026-05"),
      period,
      dimension: { key: "time", label: { en: "Over time", ar: "عبر الزمن" }, chart: "line" },
      extra: { direction: "sale", grain: "month" },
    });

    expect(result.rows).toHaveLength(2);
    // Chronological, not ranked: a time series read biggest-first is unreadable.
    expect(result.rows[0].id).toBe("2026-05");
    expect(result.rows[1].id).toBe("2026-06");
  });

  it("groups by day and by week, weeks starting on the configured day", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "200" });
    // Thu 7 May, Sat 9 May, Sun 10 May 2026.
    await sell(s, { quantity: 1, unitPrice: 100, day: "2026-05-07" });
    await sell(s, { quantity: 2, unitPrice: 100, day: "2026-05-09" });
    await sell(s, { quantity: 3, unitPrice: 100, day: "2026-05-10" });

    const run = (grain: "day" | "week") =>
      runSalesMargin({
        ...params("2026-05"),
        dimension: { key: "time", label: { en: "Over time", ar: "عبر الزمن" }, chart: "line" },
        extra: { direction: "sale", grain },
      });

    const days = await run("day");
    expect(days.rows.map((r) => r.id)).toEqual(["2026-05-07", "2026-05-09", "2026-05-10"]);

    // Default week starts Sunday: Thu + Sat fall in the week of 3 May, Sun opens the next.
    const weeks = await run("week");
    expect(weeks.rows.map((r) => [r.id, num(r.revenueBase)])).toEqual([
      ["2026-05-03", 300],
      ["2026-05-10", 300],
    ]);
    expect(weeks.rows[0].label).toBe("2026-05-03 → 2026-05-09");

    // A Saturday start moves Saturday's sale into the following week.
    await prisma.appSettings.upsert({
      where: { id: "app" },
      update: { weekStartDay: 6 },
      create: { id: "app", weekStartDay: 6 },
    });
    const saturdayWeeks = await run("week");
    expect(saturdayWeeks.rows.map((r) => [r.id, num(r.revenueBase)])).toEqual([
      ["2026-05-02", 100],
      ["2026-05-09", 500],
    ]);
  });

  it("groups by manufacturer, and keeps products without one visible", async () => {
    const s = await setup();
    const maker = await prisma.manufacturer.create({ data: { name: "بوش", nameEn: "Bosch" } });
    await prisma.product.update({
      where: { id: s.productId },
      data: { manufacturerId: maker.id },
    });
    const orphan = await makeProduct();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await buyAndReceive({ ...s, productId: orphan.id }, { unitPrice: "10", quantity: "100" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell({ ...s, productId: orphan.id }, { quantity: 1, unitPrice: 50, day: "2026-05-11" });

    const result = await runSalesMargin(by("manufacturer"));
    // Two rows: the maker, and one for "no manufacturer". Dropping the second
    // would make the rows disagree with the total.
    expect(result.rows).toHaveLength(2);
    expect(num(result.totals!.revenueBase)).toBe(1050);
  });
});

describe("sales margin — the walk-in row is split out of the ranking", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("marks counter sales as their own row, pinned above the customers", async () => {
    // Every counter sale books against one shared party. Ranked among customers
    // it is an enormous row labelled with the till; marked and pinned, it can
    // never be mistaken for the biggest customer, and the table still adds up.
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "200" });
    await sell(s, { quantity: 5, unitPrice: 100, day: "2026-05-10" });

    await sellOverCounter(s, { quantity: 1, unitPrice: 100, day: "2026-05-11" });

    const result = await runSalesMargin(by("party"));

    expect(result.rows).toHaveLength(2);
    // Pinned first though it is the smaller.
    expect(result.rows[0].counter).toBe(true);
    expect(num(result.rows[0].revenueBase)).toBe(100);
    expect(result.rows[1]).toMatchObject({ id: s.customerId });
    expect(result.rows[1].counter).toBeUndefined();
    expect(result.asides ?? []).toHaveLength(0);
    expect(num(result.totals!.revenueBase)).toBe(600);
  });

  it("keeps the walk-in party inside the ranking on other dimensions", async () => {
    // By product, the walk-in party is not a row at all — nothing to split.
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await sellOverCounter(s, { quantity: 10, unitPrice: 100, day: "2026-05-11" });

    const result = await runSalesMargin(by("product"));
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].counter).toBeUndefined();
  });
});

describe("sales margin — the purchase direction", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("reports spend by vendor and carries no margin", async () => {
    // You do not earn margin on a supplier. The same report, flipped, answers
    // the mirror question instead of a second page answering it differently.
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await prisma.invoice.updateMany({
      where: { direction: "PURCHASE" },
      data: { date: on("2026-05-04") },
    });

    const result = await runSalesMargin(
      by("party", { extra: { direction: "purchase" } }),
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].id).toBe(s.vendorId);
    expect(num(result.rows[0].revenueBase)).toBe(6000);
    expect(result.rows[0].cogsBase).toBeNull();
    expect(result.rows[0].marginBase).toBeNull();
  });

  it("excludes sales from the purchase direction", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await prisma.invoice.updateMany({ where: { direction: "PURCHASE" }, data: { date: on("2026-05-04") } });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });

    const result = await runSalesMargin(by("party", { extra: { direction: "purchase" } }));
    expect(result.rows).toHaveLength(1);
    expect(num(result.rows[0].revenueBase)).toBe(6000);
  });
});

describe("sales margin — comparison", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  /** May, compared against April. */
  function comparing(): ReportParams<SalesMarginExtra> {
    const period = resolvePeriod(
      { period: "custom", from: "2026-05-01", to: "2026-05-31" },
      SETTINGS,
      on("2026-05-15"),
    );
    return {
      ...params("2026-05"),
      period,
      compare: "previous-period",
      previous: comparisonFor(period, "previous-period", SETTINGS),
    };
  }

  it("runs the same query over the previous window", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "200" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell(s, { quantity: 4, unitPrice: 100, day: "2026-04-10" });

    const result = await runSalesMargin(comparing());

    expect(num(result.rows[0].revenueBase)).toBe(1000);
    expect(result.previous).toBeTruthy();
    expect(num(result.previous!.rows[0].revenueBase)).toBe(400);
    expect(num(result.previous!.totals!.revenueBase)).toBe(400);
  });

  it("returns no previous block when no comparison was asked for", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.previous ?? null).toBeNull();
  });

  it("keeps a row that exists in only one of the two windows", async () => {
    // A customer who bought last month and not this one must not vanish from
    // the comparison — "down to nothing" is the most useful row on the page.
    const s = await setup();
    const lapsed = await makeThirdParty();
    await buyAndReceive(s, { unitPrice: "60", quantity: "200" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell({ ...s, customerId: lapsed.id }, { quantity: 5, unitPrice: 100, day: "2026-04-10" });

    const result = await runSalesMargin(comparing());
    expect(result.rows.map((r) => r.id)).toEqual([s.customerId]);
    expect(result.previous!.rows.map((r) => r.id)).toContain(lapsed.id);
  });
});

describe("sales margin — totals", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("sums exactly the rows it shows, plus anything split out beside them", async () => {
    const s = await setup();
    const other = await makeThirdParty();
    await buyAndReceive(s, { unitPrice: "60", quantity: "200" });
    await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    await sell({ ...s, customerId: other.id }, { quantity: 5, unitPrice: 100, day: "2026-05-11" });

    const result = await runSalesMargin(by("party"));
    const summed = result.rows.reduce((sum, row) => sum + Number(row.revenueBase), 0);
    expect(num(result.totals!.revenueBase)).toBe(summed);
    expect(num(result.totals!.marginBase)).toBe(600);
    expect(result.totals!.documents).toBe(2);
  });

  it("computes the total margin percentage from the totals, not by averaging rows", async () => {
    // Averaging two rows' percentages weights a 10-dinar sale the same as a
    // 10,000-dinar one, which is how a report shows a margin nobody earned.
    const s = await setup();
    const other = await makeThirdParty();
    await buyAndReceive(s, { unitPrice: "50", quantity: "200" });
    await sell(s, { quantity: 1, unitPrice: 100, day: "2026-05-10" }); // 50% margin
    await sell({ ...s, customerId: other.id }, { quantity: 100, unitPrice: 55, day: "2026-05-11" }); // ~9%

    const result = await runSalesMargin(by("party"));
    // Revenue 5600, cost 5050 → 9.82%, not the 29.5% a row average would give.
    expect(num(result.totals!.marginPct)).toBeCloseTo(9.82, 1);
  });
});

describe("sales margin — filters", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  /** Params for May with the given filter values, as the URL would carry them. */
  const filtered = (filters: Record<string, string[]>, key = "invoice") =>
    params("2026-05", {
      dimension: { key, label: { en: key, ar: key }, chart: "none" },
      filters: Object.fromEntries(Object.entries(filters).map(([id, values]) => [id, { values }])),
    });

  /** Two customers, two products of different brands and cars, all sold in May. */
  async function twoOfEverything() {
    const s = await setup();
    const [other, maker] = await Promise.all([
      makeThirdParty(),
      prisma.manufacturer.create({ data: { name: "Bosch" } }),
    ]);
    const second = await makeProduct({ carName: "Hilux", manufacturer: { connect: { id: maker.id } } });
    await prisma.product.update({ where: { id: s.productId }, data: { carName: "Corolla" } });
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await buyAndReceive({ ...s, productId: second.id }, { unitPrice: "10", quantity: "100" });
    const a = await sell(s, { quantity: 10, unitPrice: 100, day: "2026-05-10" });
    const b = await sell({ ...s, customerId: other.id, productId: second.id }, { quantity: 4, unitPrice: 50, day: "2026-05-12" });
    return { s, other, second, maker, a, b };
  }

  it("by customer: only that customer's documents count, cards and all", async () => {
    const { other, b } = await twoOfEverything();
    const result = await runSalesMargin(filtered({ party: [other.id] }));
    expect(result.rows.map((r) => r.id)).toEqual([b.id]);
    expect(num(result.totals!.revenueBase)).toBe(200);
  });

  it("by product, brand or car: narrows the LINES, revenue and cost together", async () => {
    const { second, maker } = await twoOfEverything();
    const filters: Record<string, string[]>[] = [{ product: [second.id] }, { brand: [maker.id] }, { car: ["Hilux"] }];
    for (const filter of filters) {
      const result = await runSalesMargin(filtered(filter));
      expect(num(result.totals!.revenueBase)).toBe(200);
      expect(num(result.totals!.cogsBase)).toBe(40);
    }
  });

  it("an invoice with several products shows only the matching part under a product filter", async () => {
    const s = await setup();
    const second = await makeProduct();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await buyAndReceive({ ...s, productId: second.id }, { unitPrice: "10", quantity: "100" });
    const { invoice } = await makeValidatedInvoice({ ...s }, [{ quantity: 2, unitPrice: 100 }]);
    const lines = await prisma.invoiceLine.findMany({ where: { invoiceId: invoice.id } });
    await prisma.invoiceLine.create({
      data: {
        invoiceId: invoice.id,
        productId: second.id,
        description: "Second",
        quantity: dec("1"),
        unitPrice: dec("50"),
        discountPct: dec("0"),
        taxRate: dec("0"),
        lineSubtotal: dec("50"),
        lineTax: dec("0"),
        lineTotal: dec("50"),
        expectedUnitCostBase: dec("10"),
      },
    });
    await dateInvoice(invoice.id, "2026-05-10");
    expect(lines).toHaveLength(1);

    const all = await runSalesMargin(filtered({}));
    expect(num(all.rows[0].revenueBase)).toBe(250);
    const only = await runSalesMargin(filtered({ product: [second.id] }));
    expect(only.rows).toHaveLength(1);
    expect(num(only.rows[0].revenueBase)).toBe(50);
    expect(num(only.rows[0].cogsBase)).toBe(10);
  });

  it("by payment status; a return follows the invoice it returns against", async () => {
    const s = await setup();
    const account = await createAccount({ name: "till", type: "CASH", currency: "LYD", isDefault: false });
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    const paid = await sell(s, { quantity: 1, unitPrice: 100, day: "2026-05-10" });
    const unpaid = await sell(s, { quantity: 2, unitPrice: 100, day: "2026-05-11" });
    await registerPayment({
      customerId: s.customerId,
      accountId: account.id,
      allocations: [{ invoiceId: paid.id, amount: "100" }],
    });
    const [line] = await prisma.invoiceLine.findMany({ where: { invoiceId: unpaid.id } });
    const note = await createCreditNote({
      invoiceId: unpaid.id,
      returnToStock: true,
      lines: [{ invoiceLineId: line.id, quantity: "1", warehouseId: s.warehouseId }],
    });
    await validateCreditNote(note.id);
    await dateInvoice(note.id, "2026-05-20");

    const onlyPaid = await runSalesMargin(filtered({ paid: ["paid"] }));
    expect(onlyPaid.rows.map((r) => r.id)).toEqual([paid.id]);

    // The note itself is not "unpaid"; its invoice is, so it lands here.
    const onlyUnpaid = await runSalesMargin(filtered({ paid: ["unpaid"] }));
    expect(onlyUnpaid.rows.map((r) => r.id).sort()).toEqual([unpaid.id, note.id].sort());
    expect(num(onlyUnpaid.totals!.revenueBase)).toBe(100);
  });

  it("counter only, or named customers only", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60", quantity: "100" });
    await sell(s, { quantity: 5, unitPrice: 100, day: "2026-05-10" });
    await sellOverCounter(s, { quantity: 1, unitPrice: 100, day: "2026-05-11" });

    const counter = await runSalesMargin(filtered({ counter: ["counter"] }, "party"));
    expect(counter.rows).toHaveLength(1);
    expect(counter.rows[0].counter).toBe(true);
    const named = await runSalesMargin(filtered({ counter: ["named"] }, "party"));
    expect(named.rows.map((r) => r.id)).toEqual([s.customerId]);
  });

  it("offers only what the period actually holds", async () => {
    const { s, other, second, maker } = await twoOfEverything();
    const outside = await makeThirdParty();
    await sell({ ...s, customerId: outside.id }, { quantity: 1, unitPrice: 100, day: "2026-07-01" });

    const defs = await salesMarginFilters(params("2026-05"));
    const ids = (id: string) => defs.find((d) => d.id === id)!;
    const values = (id: string) => {
      const def = ids(id);
      return "options" in def ? def.options.map((o) => o.value).sort() : [];
    };
    expect(values("party")).toEqual([s.customerId, other.id].sort());
    expect(values("product")).toEqual([s.productId, second.id].sort());
    expect(values("brand")).toEqual([maker.id]);
    expect(values("car")).toEqual(["Corolla", "Hilux"]);
    expect(ids("counter")).toBeDefined();

    const purchase = await salesMarginFilters(params("2026-05", { extra: { direction: "purchase" } }));
    expect(purchase.find((d) => d.id === "counter")).toBeUndefined();
    expect(purchase.find((d) => d.id === "party")!.label.en).toBe("Vendor");
  });

  it("the client-side totals match the query's own, so a searched table cannot drift", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "60.37", quantity: "100" });
    await sell(s, { quantity: 3, unitPrice: 99.99, day: "2026-05-10" });
    await sell(s, { quantity: 7, unitPrice: 101.13, day: "2026-05-11" });
    const result = await runSalesMargin(filtered({}));
    expect(summarizeSalesMargin(result.rows)).toEqual(result.totals);
  });
});

// ---------------------------------------------------------------------------
// Phase 1d: every figure is also measured in dollars, in the same statement.
// A USD figure divides by the document's cash `usdRate`, except a bank-priced
// counter line, which divides by its `priceRate` so the bank part stays out of
// sales (Decision 5). A document with no dollar rate is left out and counted.
// ---------------------------------------------------------------------------

describe("sales margin — measured in dollars", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: on("2020-01-01"), rateToBase: dec("10") },
    });
  });

  it("measures revenue and margin in dollars", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "600", quantity: "1" });
    await sell(s, { quantity: 1, unitPrice: 1000, day: "2026-05-10" });

    const [row] = (await runSalesMargin(params("2026-05"))).rows;
    expect(row.revenueBase).toBe("1000");
    expect(row.revenueUsd).toBe("100");
    expect(row.cogsUsd).toBe("60");
    expect(row.marginUsd).toBe("40");
    expect(row.marginPctUsd).toBe("40");
  });

  it("a USD invoice measures to its own amount", async () => {
    const s = await setup();
    const invoice = await sell(s, { quantity: 1, unitPrice: 250, day: "2026-05-10", deliver: false, currency: "USD" });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { exchangeRate: dec("7"), usdRate: dec("7") } });

    const [row] = (await runSalesMargin(params("2026-05"))).rows;
    expect(row.revenueUsd).toBe("250");
  });

  it("an undelivered line uses its expected USD cost", async () => {
    const s = await setup();
    const invoice = await sell(s, { quantity: 1, unitPrice: 1000, day: "2026-05-10", deliver: false });
    await prisma.invoiceLine.updateMany({
      where: { invoiceId: invoice.id },
      data: { expectedUnitCostUsd: dec("45") },
    });

    const [row] = (await runSalesMargin(params("2026-05"))).rows;
    expect(row.cogsUsd).toBe("45");
  });

  it("a delivery with no LYD cost can still be costed in USD", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "600", quantity: "1" });
    await sell(s, { quantity: 1, unitPrice: 1000, day: "2026-05-10" });
    await prisma.deliveryLine.updateMany({ data: { unitCostBase: null, unitCostUsd: dec("50") } });

    const [row] = (await runSalesMargin(params("2026-05"))).rows;
    expect(row.cogsBase).toBeNull();
    expect(row.cogsUsd).toBe("50");
  });

  // The coverage caveat follows the margin it qualifies: the dollar one.
  it("dollar coverage: a line with a dinar cost but no dollar cost is uncosted", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "600", quantity: "1" });
    await sell(s, { quantity: 1, unitPrice: 1000, day: "2026-05-10" });
    await prisma.deliveryLine.updateMany({ data: { unitCostUsd: null } });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.rows[0].cogsBase).toBe("600");
    expect(result.rows[0].cogsUsd).toBeNull();
    expect(result.meta.coverage).toEqual({ costed: 0, uncosted: 1 });
    expect(result.meta.coverageBase).toEqual({ costed: 1, uncosted: 0 });
    expect(result.rows[0].uncostedLines).toBe(1);
    expect(result.totals!.uncostedLines).toBe(1);
    expect(summarizeSalesMargin(result.rows)).toEqual(result.totals);
  });

  it("dollar coverage: a line with a dollar cost but no dinar cost is costed", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "600", quantity: "1" });
    await sell(s, { quantity: 1, unitPrice: 1000, day: "2026-05-10" });
    await prisma.deliveryLine.updateMany({ data: { unitCostBase: null, unitCostUsd: dec("50") } });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.meta.coverage).toEqual({ costed: 1, uncosted: 0 });
    expect(result.meta.coverageBase).toEqual({ costed: 0, uncosted: 1 });
    expect(result.rows[0].uncostedLines).toBe(0);
    expect(summarizeSalesMargin(result.rows)).toEqual(result.totals);
  });

  it("dollar coverage leaves out the lines of a document with no dollar rate", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "600", quantity: "2" });
    await sell(s, { quantity: 1, unitPrice: 1000, day: "2026-05-10" });
    const unmeasured = await sell(s, { quantity: 1, unitPrice: 1000, day: "2026-05-11" });
    await prisma.invoice.update({ where: { id: unmeasured.id }, data: { usdRate: null } });
    // Uncosted in dollars too, so a count that let it in would show it.
    await prisma.deliveryLine.updateMany({
      where: { delivery: { invoiceId: unmeasured.id } },
      data: { unitCostUsd: null },
    });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.meta.coverage).toEqual({ costed: 1, uncosted: 0 });
    expect(result.meta.coverageBase).toEqual({ costed: 2, uncosted: 0 });
    expect(result.totals!.uncostedLines).toBe(0);
  });

  it("an invoice with no dollar rate is left out and counted", async () => {
    const s = await setup();
    await sell(s, { quantity: 1, unitPrice: 1000, day: "2026-05-10", deliver: false });
    const unmeasured = await sell(s, { quantity: 1, unitPrice: 500, day: "2026-05-11", deliver: false });
    await prisma.invoice.update({ where: { id: unmeasured.id }, data: { usdRate: null } });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.totals!.revenueBase).toBe("1500");
    expect(result.totals!.revenueUsd).toBe("100");
    expect(result.meta.unmeasured).toBe(1);
  });

  it("by invoice: an invoice with no dollar rate has an unknown dollar revenue, never zero", async () => {
    const s = await setup();
    await sell(s, { quantity: 1, unitPrice: 1000, day: "2026-05-10", deliver: false });
    const unmeasured = await sell(s, { quantity: 1, unitPrice: 500, day: "2026-05-11", deliver: false });
    await prisma.invoice.update({ where: { id: unmeasured.id }, data: { usdRate: null } });

    const result = await runSalesMargin(by("invoice"));
    const row = result.rows.find((r) => r.id === unmeasured.id)!;
    expect(row.revenueBase).toBe("500");
    expect(row.revenueUsd).toBeNull();
    expect(row.costedRevenueUsd).toBeNull();
    expect(row.marginUsd).toBeNull();
    expect(row.marginPctUsd).toBeNull();
    // The footer covers the measured invoice only.
    expect(result.totals!.revenueUsd).toBe("100");
    expect(summarizeSalesMargin(result.rows)).toEqual(result.totals);
  });

  it("a ranking puts a row with an unknown dollar revenue last", async () => {
    const s = await setup();
    const other = await makeThirdParty();
    await sell(s, { quantity: 1, unitPrice: 100, day: "2026-05-10", deliver: false });
    // Bigger in dinars, but not measurable in dollars.
    const unmeasured = await sell({ ...s, customerId: other.id }, { quantity: 1, unitPrice: 5000, day: "2026-05-11", deliver: false });
    await prisma.invoice.update({ where: { id: unmeasured.id }, data: { usdRate: null } });

    const result = await runSalesMargin(by("party"));
    expect(result.rows.map((r) => r.id)).toEqual([s.customerId, other.id]);
    expect(result.rows[1].revenueUsd).toBeNull();
  });

  it("a window with no measured document has unknown dollar totals", async () => {
    const s = await setup();
    const unmeasured = await sell(s, { quantity: 1, unitPrice: 500, day: "2026-05-11", deliver: false });
    await prisma.invoice.update({ where: { id: unmeasured.id }, data: { usdRate: null } });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.totals!.revenueBase).toBe("500");
    expect(result.totals!.revenueUsd).toBeNull();
    expect(result.totals!.costedRevenueUsd).toBeNull();
    expect(result.totals!.marginUsd).toBeNull();
    expect(result.meta.unmeasured).toBe(1);
  });

  it("counts an unmeasured invoice once though it spans several rows", async () => {
    const s = await setup();
    const second = await makeProduct();
    const { invoice } = await makeValidatedInvoice(s, [{ quantity: 1, unitPrice: 100 }]);
    const [line] = await prisma.invoiceLine.findMany({ where: { invoiceId: invoice.id } });
    // A second line, on another product, of the same document.
    const { id: _id, ...copy } = line;
    void _id;
    await prisma.invoiceLine.create({ data: { ...copy, productId: second.id, description: "Second part" } });
    await dateInvoice(invoice.id, "2026-05-10");
    await prisma.invoice.update({ where: { id: invoice.id }, data: { usdRate: null } });

    const result = await runSalesMargin(by("product"));
    expect(result.rows).toHaveLength(2);
    expect(result.meta.unmeasured).toBe(1);
  });

  it("a late discount reduces USD revenue", async () => {
    const s = await setup();
    const invoice = await sell(s, { quantity: 1, unitPrice: 200, day: "2026-05-10", deliver: false, currency: "USD" });
    await giveDiscount({ invoiceId: invoice.id, amount: "20", note: "Loyal customer" });

    const result = await runSalesMargin(params("2026-05"));
    expect(result.totals!.revenueUsd).toBe("180");
  });

  it("purchases are measured in dollars", async () => {
    const s = await setup();
    await buyAndReceive(s, { unitPrice: "2000", quantity: "1" });
    await prisma.invoice.updateMany({ where: { direction: "PURCHASE" }, data: { date: on("2026-05-05") } });

    const result = await runSalesMargin(params("2026-05", { extra: { direction: "purchase" } }));
    expect(result.totals!.revenueBase).toBe("2000");
    expect(result.totals!.revenueUsd).toBe("200");
  });

  it("summarize sums the dollar fields", () => {
    const row = (over: Partial<SalesMarginRow>): SalesMarginRow => ({
      id: "x",
      label: "x",
      revenueBase: "0",
      cogsBase: null,
      marginBase: null,
      marginPct: null,
      costedRevenueBase: "0",
      revenueUsd: "0",
      cogsUsd: null,
      marginUsd: null,
      marginPctUsd: null,
      costedRevenueUsd: "0",
      quantity: "1",
      documents: 1,
      uncostedLines: 0,
      ...over,
    });
    const total = summarizeSalesMargin([
      row({ revenueUsd: "100.10", costedRevenueUsd: "100.10", cogsUsd: "50", marginUsd: "50.1" }),
      // As the query spells a row with no known dollar cost: its revenue is
      // not part of the costed revenue.
      row({ revenueUsd: "0.20", costedRevenueUsd: "0", cogsUsd: null }),
    ])!;
    expect(total.revenueUsd).toBe("100.3");
    expect(total.cogsUsd).toBe("50");
    expect(total.marginUsd).toBe("50.1");
    expect(total.costedRevenueUsd).toBe("100.1");
    expect(total.marginPctUsd).toBe("50.05");
  });

  it("summarize skips a row with an unknown dollar revenue", () => {
    const row = (over: Partial<SalesMarginRow>): SalesMarginRow => ({
      id: "x",
      label: "x",
      revenueBase: "500",
      cogsBase: null,
      marginBase: null,
      marginPct: null,
      costedRevenueBase: "0",
      revenueUsd: null,
      cogsUsd: null,
      marginUsd: null,
      marginPctUsd: null,
      costedRevenueUsd: null,
      quantity: "1",
      documents: 1,
      uncostedLines: 0,
      ...over,
    });
    const measured = row({ revenueUsd: "100", costedRevenueUsd: "100", cogsUsd: "60", marginUsd: "40" });
    const total = summarizeSalesMargin([measured, row({})])!;
    expect(total.revenueUsd).toBe("100");
    expect(total.costedRevenueUsd).toBe("100");
    expect(total.marginUsd).toBe("40");
    expect(total.marginPctUsd).toBe("40");
    // Nothing measured at all: unknown, not zero.
    const none = summarizeSalesMargin([row({}), row({})])!;
    expect(none.revenueUsd).toBeNull();
    expect(none.costedRevenueUsd).toBeNull();
    expect(none.marginUsd).toBeNull();
  });
});

describe("sales margin — a transfer counter sale in dollars", () => {
  // Cash 7, bank 7.5: a part listed at $100 sells for 750 LYD by transfer.
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "CASH", effectiveFrom: new Date(), rateToBase: dec("7") },
    });
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "BANK", effectiveFrom: new Date(Date.now() - 1000), rateToBase: dec("7.5") },
    });
  });

  async function transferSale() {
    const s = await setupSale();
    await prisma.product.update({
      where: { id: s.productId },
      // A known dollar cost, so the refund has a cost to reverse.
      data: { currency: "USD", retailPrice: dec("100"), sellPrice: dec("90"), costPriceUsd: dec("60") },
    });
    await applyMovement(prisma, {
      productId: s.productId,
      warehouseId: s.warehouseId,
      type: "ADJUSTMENT",
      qtyDelta: dec(5),
      unitCost: dec(10),
      sourceType: "ADJUSTMENT",
      sourceId: null,
      userId: null,
    });
    const invoice = await sellAtCounter({
      warehouseId: s.warehouseId,
      accountId: s.accountId,
      currency: "LYD",
      rateType: "BANK",
      discountPct: "0",
      lines: [
        {
          productId: s.productId,
          description: "Part",
          quantity: "1",
          unitPrice: "750",
          discountPct: "0",
          taxRate: "0",
        },
      ],
    });
    await dateInvoice(invoice.id, "2026-05-10");
    return { s, invoice };
  }

  it("a transfer counter sale counts at its USD price", async () => {
    await transferSale();

    const result = await runSalesMargin(params("2026-05"));
    expect(result.totals!.revenueBase).toBe("750");
    expect(result.totals!.revenueUsd).toBe("100");
  });

  it("a refunded transfer counter sale nets to zero", async () => {
    const { s, invoice } = await transferSale();
    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    const note = await refundAtCounter({
      invoiceId: invoice.id,
      accountId: s.accountId,
      returnToStock: true,
      lines: [{ invoiceLineId: line.id, quantity: "1", warehouseId: s.warehouseId }],
    });
    await dateInvoice(note.id, "2026-05-12");

    const result = await runSalesMargin(params("2026-05"));
    expect(result.totals!.revenueUsd).toBe("0");
    // The goods came back: their dollar cost is reversed with the revenue.
    expect(result.totals!.cogsUsd).toBe("0");
    expect(result.totals!.marginUsd).toBe("0");
  });
});

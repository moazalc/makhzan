import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice } from "../helpers/invoice-flow";
import {
  confirmOrder,
  createInvoiceFromPO,
  createPurchaseOrder,
  deliverInvoice,
  getOrderReceivables,
  receivePurchaseOrder,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import { findExportable } from "@/lib/export/registry";
import { resolveReport, runReport } from "@/modules/reports/resolve";
import { allRunnableReports, getReport } from "@/modules/reports/registry";
import { parseReportParams } from "@/modules/reports/engine";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// Export, reflected from the catalogue rather than written per report.
//
// A report already declares columns, a localized title and a permission — which
// is the whole ExportResource contract. So the adapter is one loop, and the
// property that matters is the ROUND TRIP: the file re-parses the same URL and
// calls the same `run`, so what lands in the spreadsheet is exactly what was on
// the screen.
//
// The alternative — a second query shaped like the first — is how an export
// comes to disagree with the page it was downloaded from, which is the worst
// possible place to find a discrepancy because nobody is looking at both.
// ---------------------------------------------------------------------------

const SETTINGS = {
  fiscalYearStartMonth: 1,
  timezone: "Africa/Tripoli",
  weekStartDay: 0,
  baseCurrency: "LYD",
  measureCurrency: "USD",
};
const on = (day: string) => new Date(`${day}T10:00:00.000Z`);

async function aSale() {
  const [vendor, customer, product, warehouse] = await Promise.all([
    makeThirdParty(),
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
  ]);

  const po = await createPurchaseOrder({
    customerId: vendor.id,
    currency: "LYD",
    discountPct: "0",
    lines: [
      {
        productId: product.id,
        description: "Part",
        quantity: "100",
        unitPrice: "60",
        discountPct: "0",
        taxRate: "0",
      },
    ],
  });
  await confirmOrder(po.id);
  const bill = await createInvoiceFromPO(po.id);
  await validateVendorInvoice(bill.id, `V-${po.ref}`);
  const outstanding = (await getOrderReceivables(po.id)).filter((r) => Number(r.remaining) > 0);
  await receivePurchaseOrder({
    orderId: po.id,
    lines: outstanding.map((r) => ({
      productId: r.productId,
      warehouseId: warehouse.id,
      quantity: r.remaining,
    })),
  });

  const { invoice } = await makeValidatedInvoice(
    { customerId: customer.id, productId: product.id },
    [{ quantity: 10, unitPrice: 100 }],
  );
  await deliverInvoice({
    invoiceId: invoice.id,
    lines: [{ productId: product.id, warehouseId: warehouse.id, quantity: "10" }],
  });
  await prisma.invoice.update({ where: { id: invoice.id }, data: { date: on("2026-05-10") } });

  return { customerId: customer.id, productId: product.id };
}

const QUERY = { period: "custom", from: "2026-05-01", to: "2026-05-31" };
const raw = (over: Record<string, string> = {}) => ({ ...QUERY, ...over });

describe("every report is exportable, from its catalogue entry alone", () => {
  it("registers one export resource per report", () => {
    for (const report of allRunnableReports()) {
      const resource = findExportable(`report-${report.key}`);
      expect(resource, `missing export for ${report.key}`).toBeTruthy();
      expect(resource!.permission).toBe(report.permission);
      expect(resource!.title.en).toBe(report.title.en);
      expect(resource!.title.ar).toBe(report.title.ar);
    }
  });

  it("parses the sort itself, because a report's columns depend on the view", () => {
    // The resource cannot list sortable columns up front; `load` parses the
    // sort against the view's own columns, so the file keeps the screen's order.
    for (const report of allRunnableReports()) {
      expect(findExportable(`report-${report.key}`)!.sortable).toEqual([]);
    }
  });
});

describe("the export is what the screen showed", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("produces the same figures as the report, from the same URL", async () => {
    await aSale();

    const report = getReport("sales-margin")!;
    const onScreen = await report.run(
      parseReportParams(report, new URLSearchParams(QUERY), SETTINGS, on("2026-05-15")),
    );

    const resource = findExportable("report-sales-margin")!;
    const exported = await resource.load({
      raw: raw(),
      params: { page: 1, pageSize: 1000, q: "", sort: null },
    });

    expect(exported.total).toBe(onScreen.rows.length);
    expect(exported.rows).toEqual(onScreen.rows);
  });

  it("carries the report's own parameters through, not just the period", async () => {
    const s = await aSale();

    const resource = findExportable("report-sales-margin")!;
    const byProduct = await resource.load({
      raw: raw({ by: "product" }),
      params: { page: 1, pageSize: 1000, q: "", sort: null },
    });

    expect(byProduct.rows.map((r) => (r as { id: string }).id)).toEqual([s.productId]);
  });

  it("gives the file the columns the screen had, including the dimension's name", async () => {
    await aSale();
    const resource = findExportable("report-sales-margin")!;
    const columns = await resource.columns(raw({ by: "product" }));

    expect(columns[0].header.en).toBe("Product");
    // Every column carries an export value, or the file loses a column the
    // screen showed.
    for (const column of columns) expect(column.exportValue).toBeTypeOf("function");
  });

  it("drops the margin columns on the purchase side, as the screen does", async () => {
    await aSale();
    const resource = findExportable("report-sales-margin")!;
    const columns = await resource.columns(raw({ direction: "purchase" }));
    expect(columns.map((c) => c.id)).not.toContain("marginMain");
  });
});

describe("exporting a report is gated exactly as the report is", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("refuses someone who cannot open the report itself", async () => {
    // The endpoint enforces the resource's `permission` and `data:export`; the
    // report's OWN enforce() inside `run` is what covers the rest, so a
    // download can never be a way around a page.
    await asUser(["reports:read", "reports:sales", "data:export"]);
    const resource = findExportable("report-sales-margin")!;

    await expect(
      resource.load({ raw: raw(), params: { page: 1, pageSize: 100, q: "", sort: null } }),
    ).rejects.toThrow(ForbiddenError);
  });
});

describe("the export follows the table: filters, search and sort", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  const load = (over: Record<string, string>) =>
    findExportable("report-sales-margin")!.load({
      raw: raw(over),
      params: { page: 1, pageSize: 1000, q: "", sort: null },
    });

  it("narrows by a filter and by the search box, as the screen does", async () => {
    const a = await aSale();
    const b = await aSale();
    const ids = async (over: Record<string, string>) =>
      (await load({ by: "party", ...over })).rows.map((r) => (r as { id: string }).id);

    expect((await ids({})).sort()).toEqual([a.customerId, b.customerId].sort());
    expect(await ids({ party: b.customerId })).toEqual([b.customerId]);
    const name = (await prisma.thirdParty.findUniqueOrThrow({ where: { id: a.customerId } })).name;
    expect(await ids({ q: name })).toEqual([a.customerId]);
  });

  it("drops a filter value the period does not offer rather than trusting the URL", async () => {
    const a = await aSale();
    // An id that exists nowhere in May: kept, it would empty the file.
    const rows = (await load({ by: "party", party: "not-a-real-id" })).rows;
    expect(rows.map((r) => (r as { id: string }).id)).toEqual([a.customerId]);
  });

  it("comes out in the order the screen is sorted in", async () => {
    await aSale();
    await aSale();
    const asc = (await load({ by: "party", sort: "revenueMain.asc" })).rows as { revenueMain: string }[];
    const desc = (await load({ by: "party", sort: "label.desc" })).rows as { label: string }[];
    expect(asc).toHaveLength(2);
    expect(Number(asc[0].revenueMain)).toBeLessThanOrEqual(Number(asc[1].revenueMain));
    expect(desc[0].label.localeCompare(desc[1].label)).toBeGreaterThanOrEqual(0);
  });

  it("search recomputes the totals from what is left, so the cards follow the table", async () => {
    const a = await aSale();
    await aSale();
    const report = getReport("sales-margin")!;
    const name = (await prisma.thirdParty.findUniqueOrThrow({ where: { id: a.customerId } })).name;
    const search = new URLSearchParams({ ...QUERY, by: "party", q: name });
    const { params } = await resolveReport(report, search);
    const result = await runReport(report, params);
    expect(result.rows).toHaveLength(1);
    expect(result.totals).toMatchObject({ revenueBase: "1000" });
    expect(result.meta.rowCount).toBe(1);
  });
});

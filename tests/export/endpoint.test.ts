import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

// `getLocale()` reads cookies and the audit row reads request headers, neither
// of which exists outside an HTTP request. This is the only thing stubbed here:
// the registry, the services, Prisma and Postgres below it are all real, so
// what this file proves is that a URL in, a correct file out.
let cookieLocale: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "makhzan_locale" && cookieLocale ? { value: cookieLocale } : undefined,
  }),
  headers: async () => new Headers({ "x-request-id": "test-request" }),
}));

const { prisma, finishSetup, resetDb } = await import("../helpers/db");
const { asSuperAdmin, asUser } = await import("../helpers/auth");
const { makeProduct } = await import("../helpers/fixtures");
const { GET } = await import("@/app/api/export/[resource]/route");

function call(resource: string, query = "") {
  return GET(new Request(`http://localhost/api/export/${resource}${query}`), {
    params: Promise.resolve({ resource }),
  });
}

describe("GET /api/export/[resource]", () => {
  beforeEach(async () => {
    await resetDb();
    await finishSetup();
  });

  it("404s an unknown resource", async () => {
    await asSuperAdmin();
    expect((await call("nope")).status).toBe(404);
  });

  it("400s an unsupported format", async () => {
    await asSuperAdmin();
    expect((await call("products", "?format=pdf")).status).toBe(400);
  });

  it("403s a user holding the resource's :read but not data:export", async () => {
    // The whole reason `data:export` exists: bulk extraction is grantable
    // separately from paging through the same list in the UI.
    await asUser(["products:read"]);
    expect((await call("products", "?format=csv")).status).toBe(403);
  });

  it("403s a user holding data:export but not the resource's :read", async () => {
    await asUser(["data:export"]);
    expect((await call("products", "?format=csv")).status).toBe(403);
  });

  it("400s a parent-scoped resource asked for without its parent", async () => {
    await asSuperAdmin();
    expect((await call("account-transactions", "?format=csv")).status).toBe(400);
  });

  it("streams a CSV that opens correctly in Excel and carries Arabic", async () => {
    await asSuperAdmin();
    await makeProduct({ ref: "P-EXP-1", label: "مفتاح ربط", sellPrice: "125.5" });

    const response = await call("products", "?format=csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/csv");
    expect(response.headers.get("Content-Disposition")).toContain("attachment;");
    // RFC 5987, so an Arabic file name survives the trip.
    expect(response.headers.get("Content-Disposition")).toContain("filename*=UTF-8''");

    // Checked on the bytes, not on `text()`: the Fetch decoder strips the BOM,
    // which is precisely the byte Excel on Windows needs to see.
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);

    const body = await response.text();
    expect(body).toContain("P-EXP-1");
    expect(body).toContain("مفتاح ربط");
    // Money leaves as a bare number, with its currency in its own column.
    expect(body).toContain("125.5");
    expect(body.trimEnd().split("\r\n")).toHaveLength(2);
  });

  it("reflects the URL's filters, exactly as the page does", async () => {
    await asSuperAdmin();
    await makeProduct({ ref: "P-ACTIVE" });
    await makeProduct({ ref: "P-GONE", status: "ARCHIVED" });

    const active = await (await call("products", "?format=csv")).text();
    expect(active).toContain("P-ACTIVE");
    expect(active).not.toContain("P-GONE");

    const archived = await (
      await call("products", "?format=csv&status=archived")
    ).text();
    expect(archived).toContain("P-GONE");
    expect(archived).not.toContain("P-ACTIVE");
  });

  it("reflects the URL's search and sort", async () => {
    await asSuperAdmin();
    await makeProduct({ ref: "AAA-1", label: "alpha" });
    await makeProduct({ ref: "BBB-2", label: "beta" });

    const searched = await (
      await call("products", "?format=csv&q=alpha")
    ).text();
    expect(searched).toContain("AAA-1");
    expect(searched).not.toContain("BBB-2");

    const sorted = await (await call("products", "?format=csv&sort=ref.asc")).text();
    expect(sorted.indexOf("AAA-1")).toBeLessThan(sorted.indexOf("BBB-2"));
  });

  it("leaves out the columns hidden on screen (?hide=)", async () => {
    // The file is what the person is looking at: a column they hid is not in it.
    await asSuperAdmin();
    cookieLocale = "en";
    await makeProduct({ ref: "P-1", label: "فلتر", labelEn: "Filter" });

    const all = (await (await call("products", "?format=csv")).text()).split("\n")[0];
    const hidden = (
      await (await call("products", "?format=csv&hide=labelEn,barcode")).text()
    ).split("\n")[0];

    expect(all).toContain("Name (English)");
    expect(hidden).not.toContain("Name (English)");
    expect(hidden.split(",").length).toBe(all.split(",").length - 2);
    cookieLocale = undefined;
  });

  it("exports one invoice's items, following the brand filter and without tax", async () => {
    await asSuperAdmin();
    cookieLocale = "en";
    const { makeThirdParty } = await import("../helpers/fixtures");
    const { makeValidatedInvoice } = await import("../helpers/invoice-flow");
    const customer = await makeThirdParty();
    const mopar = await prisma.manufacturer.create({ data: { name: "Mopar" } });
    const depo = await prisma.manufacturer.create({ data: { name: "Depo" } });
    const kept = await makeProduct({ ref: "P-KEEP", manufacturer: { connect: { id: mopar.id } }, oemNumber: "68262531AH" });
    const other = await makeProduct({ ref: "P-OTHER", manufacturer: { connect: { id: depo.id } }, oemNumber: "DEPO-1" });
    const { invoice } = await makeValidatedInvoice(
      { customerId: customer.id, productId: kept.id },
      [{ quantity: 2, unitPrice: 100 }],
    );
    // A second line, on another brand, so the filter has something to exclude.
    await prisma.invoiceLine.create({
      data: {
        invoiceId: invoice.id,
        productId: other.id,
        description: "Other part",
        quantity: 1,
        unitPrice: 50,
        lineSubtotal: 50,
        lineTax: 0,
        lineTotal: 50,
      },
    });

    const all = await (await call("invoice-lines", `?format=csv&invoiceId=${invoice.id}`)).text();
    expect(all).toContain("68262531AH");
    expect(all).toContain("DEPO-1");
    expect(all.split("\n")[0]).toContain("OEM");
    expect(all.split("\n")[0]).not.toContain("Tax");

    const mopars = await (
      await call("invoice-lines", `?format=csv&invoiceId=${invoice.id}&brand=Mopar`)
    ).text();
    expect(mopars).toContain("68262531AH");
    expect(mopars).not.toContain("DEPO-1");

    expect((await call("invoice-lines", "?format=csv")).status).toBe(400);
    cookieLocale = undefined;
  });

  it("exports a bank account's movements following its type filter", async () => {
    await asSuperAdmin();
    const { createAccount, postTransaction } = await import("@/modules/banking/service");
    const { dec } = await import("../helpers/fixtures");
    const account = await createAccount({ name: "Bank", type: "CURRENT", currency: "LYD", isDefault: false });
    for (const [type, amount, note] of [
      ["EXPENSE", -120, "rent-row"],
      ["MANUAL_IN", 500, "deposit-row"],
    ] as const) {
      await prisma.$transaction((tx) =>
        postTransaction(tx, { accountId: account.id, type, amountDelta: dec(amount), description: note, allowNegative: true }),
      );
    }

    const file = await (
      await call("account-transactions", `?format=csv&accountId=${account.id}&type=EXPENSE`)
    ).text();
    expect(file).toContain("rent-row");
    expect(file).not.toContain("deposit-row");
  });

  it("exports the sales invoices following the counter-sales chip", async () => {
    await asSuperAdmin();
    const { setupSale, makeValidatedInvoice } = await import("../helpers/invoice-flow");
    const { sellAtCounter } = await import("@/modules/invoices/service");
    const { dec } = await import("../helpers/fixtures");
    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s, [{ quantity: 1, unitPrice: 100 }]);
    await prisma.stockLevel.create({
      data: { productId: s.productId, warehouseId: s.warehouseId, quantity: dec(5) },
    });
    const counter = await sellAtCounter({
      warehouseId: s.warehouseId,
      accountId: s.accountId,
      rate: "1",
      discountPct: "0",
      lines: [
        { productId: s.productId, description: "Part", quantity: "1", unitPrice: "30", discountPct: "0", taxRate: "0" },
      ],
    });

    const file = await (await call("invoices", "?format=csv&view=counter")).text();
    expect(file).toContain(counter.number!);
    expect(file).not.toContain(invoice.number!);
  });

  it("exports the products following the stock filter", async () => {
    await asSuperAdmin();
    const { dec, makeWarehouse } = await import("../helpers/fixtures");
    const warehouse = await makeWarehouse();
    const stocked = await makeProduct({ ref: "P-STOCKED" });
    await makeProduct({ ref: "P-EMPTY" });
    await prisma.stockLevel.create({
      data: { productId: stocked.id, warehouseId: warehouse.id, quantity: dec(3) },
    });

    const file = await (await call("products", "?format=csv&stock=out")).text();
    expect(file).toContain("P-EMPTY");
    expect(file).not.toContain("P-STOCKED");
  });

  it("exports a warehouse's stock following its Low / Out chip", async () => {
    await asSuperAdmin();
    const { dec, makeWarehouse } = await import("../helpers/fixtures");
    const warehouse = await makeWarehouse();
    const plenty = await makeProduct({ ref: "P-PLENTY", minStock: dec(2) });
    const empty = await makeProduct({ ref: "P-EMPTY", minStock: dec(2) });
    await prisma.stockLevel.create({ data: { productId: plenty.id, warehouseId: warehouse.id, quantity: dec(10) } });
    await prisma.stockLevel.create({ data: { productId: empty.id, warehouseId: warehouse.id, quantity: dec(0) } });

    const file = await (
      await call("stock-levels", `?format=csv&warehouseId=${warehouse.id}&state=out`)
    ).text();
    expect(file).toContain("P-EMPTY");
    expect(file).not.toContain("P-PLENTY");
  });

  it("exports a purchase invoice's items, sorted as asked", async () => {
    await asSuperAdmin();
    const { makeThirdParty } = await import("../helpers/fixtures");
    const svc = await import("@/modules/invoices/service");
    const vendor = await makeThirdParty();
    const cheap = await makeProduct({ ref: "P-CHEAP", oemNumber: "OEM-CHEAP" });
    const dear = await makeProduct({ ref: "P-DEAR", oemNumber: "OEM-DEAR" });
    const line = (productId: string, unitPrice: string) => ({
      productId, description: "Part", quantity: "1", unitPrice, discountPct: "0", taxRate: "0",
    });
    const order = await svc.createPurchaseOrder({
      customerId: vendor.id,
      currency: "LYD",
      discountPct: "0",
      lines: [line(cheap.id, "10"), line(dear.id, "90")],
    });
    await svc.confirmOrder(order.id);
    const invoice = await svc.createInvoiceFromPO(order.id);
    await svc.validateVendorInvoice(invoice.id, "V-1");

    const file = await (
      await call("purchase-invoice-lines", `?format=csv&invoiceId=${invoice.id}&sort=totalCost.desc`)
    ).text();
    expect(file.indexOf("OEM-DEAR")).toBeGreaterThan(-1);
    expect(file.indexOf("OEM-DEAR")).toBeLessThan(file.indexOf("OEM-CHEAP"));
  });

  it("exports an order's lines with OEM numbers, filtered by brand", async () => {
    await asSuperAdmin();
    const { makeThirdParty } = await import("../helpers/fixtures");
    const { createOrder } = await import("@/modules/invoices/service");
    const customer = await makeThirdParty();
    const mopar = await prisma.manufacturer.create({ data: { name: "Mopar" } });
    const a = await makeProduct({ oemNumber: "OEM-MOPAR", manufacturer: { connect: { id: mopar.id } } });
    const b = await makeProduct({ oemNumber: "OEM-OTHER" });
    const line = (productId: string) => ({
      productId, description: "Part", quantity: "2", unitPrice: "10", discountPct: "0", taxRate: "0",
    });
    const order = await createOrder({ customerId: customer.id, currency: "LYD", discountPct: "0", lines: [line(a.id), line(b.id)] });

    const all = await (await call("order-lines", `?format=csv&orderId=${order.id}`)).text();
    expect(all).toContain("OEM-MOPAR");
    expect(all).toContain("OEM-OTHER");
    const mopars = await (await call("order-lines", `?format=csv&orderId=${order.id}&brand=Mopar`)).text();
    expect(mopars).toContain("OEM-MOPAR");
    expect(mopars).not.toContain("OEM-OTHER");
  });

  it("ignores the page's paging — a file is never one screen", async () => {
    await asSuperAdmin();
    for (let i = 0; i < 3; i++) await makeProduct({ ref: `P-PAGE-${i}` });

    const body = await (
      await call("products", "?format=csv&page=2&pageSize=20")
    ).text();
    for (let i = 0; i < 3; i++) expect(body).toContain(`P-PAGE-${i}`);
  });

  it("reads past the first chunk — the whole list, not the first page of it", async () => {
    await asSuperAdmin();
    // One more than EXPORT_CHUNK_SIZE, so the endpoint must fetch a second page.
    const count = 1_100;
    await prisma.product.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        ref: `P-BULK-${String(i).padStart(5, "0")}`,
        label: `صنف ${i}`,
        currency: "LYD",
      })),
    });

    const body = await (await call("products", "?format=csv")).text();
    // Header + one line per product.
    expect(body.trimEnd().split("\r\n")).toHaveLength(count + 1);
    expect(body).toContain("P-BULK-00000");
    expect(body).toContain("P-BULK-01099");
  });

  it("streams a real XLSX workbook", async () => {
    await asSuperAdmin();
    await makeProduct({ ref: "P-XLSX" });

    const response = await call("products", "?format=xlsx");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("spreadsheetml");

    const bytes = new Uint8Array(await response.arrayBuffer());
    // A .xlsx is a zip: "PK\x03\x04".
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(bytes.byteLength).toBeGreaterThan(1000);
  });

  it("writes an Arabic, right-to-left sheet a spreadsheet can actually read back", async () => {
    cookieLocale = "ar";
    try {
      await asSuperAdmin();
      await makeProduct({ ref: "P-AR", label: "مفتاح ربط", sellPrice: "125.5" });

      const response = await call("products", "?format=xlsx");
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await response.arrayBuffer());

      const sheet = workbook.worksheets[0];
      expect(sheet.name).toBe("المنتجات");
      expect(sheet.views[0]).toMatchObject({ rightToLeft: true, state: "frozen", ySplit: 1 });

      const header = sheet.getRow(1);
      // The IMPORT TEMPLATE's header, not the page's: the products file is the
      // one that goes back in.
      expect(header.getCell(1).value).toBe("الرمز");
      expect(header.font?.bold).toBe(true);

      const first = sheet.getRow(2);
      expect(first.getCell(1).value).toBe("P-AR");
      expect(first.getCell(2).value).toBe("مفتاح ربط");
      // Money arrives as a NUMBER, not "LYD 125.50" — otherwise nothing sums.
      const price = first.values as unknown[];
      expect(price).toContain(125.5);
    } finally {
      cookieLocale = undefined;
    }
  });

  it("writes an export.run audit row — bulk egress is an audit event", async () => {
    const user = await asSuperAdmin();
    await makeProduct();
    await (await call("products", "?format=csv&status=active")).text();

    const rows = await prisma.auditLog.findMany({ where: { action: "export.run" } });
    expect(rows).toHaveLength(1);
    expect(rows[0].result).toBe("OK");
    expect(rows[0].userId).toBe(user.id);
    expect(rows[0].entityRef).toBe("products");
    expect(rows[0].meta).toMatchObject({
      resource: "products",
      format: "csv",
      rowCount: 1,
      filters: { status: "active" },
    });
  });

  it("records the denial too", async () => {
    await asUser(["products:read"]);
    await call("products", "?format=csv");

    const rows = await prisma.auditLog.findMany({ where: { action: "export.run" } });
    expect(rows).toHaveLength(1);
    expect(rows[0].result).toBe("FORBIDDEN");
  });

  it("refuses rather than silently truncating above the row cap", async () => {
    await asSuperAdmin();
    await makeProduct();
    await makeProduct();

    const { EXPORTABLES } = await import("@/lib/export/registry");
    const original = EXPORTABLES.products.maxRows;
    EXPORTABLES.products.maxRows = 1;
    try {
      const response = await call("products", "?format=csv");
      // A short file that looks complete is the worst outcome; 413 says so.
      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({ total: 2, maxRows: 1 });
    } finally {
      EXPORTABLES.products.maxRows = original;
    }
  });
});

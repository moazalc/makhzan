import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import {
  confirmOrder,
  createInvoiceFromPO,
  createLandedCost,
  createPurchaseOrder,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import { getVendorInvoices } from "@/modules/invoices/queries";
import { containerHref, containerNumbers } from "@/modules/invoices/vendor-invoice-columns";

// ---------------------------------------------------------------------------
// The container column reads a ONE-TO-MANY relation into one cell: an invoice
// carries `landedCosts[]`, each with an optional `containerNo`. Everything the
// cell and the export share lives in `containerNumbers`, so the none / one /
// many cases are asserted here rather than through a rendered table.
// ---------------------------------------------------------------------------

const lc = (containerNo: string | null, id = `lc-${containerNo}`) => ({ id, containerNo });

const numbers = (row: { landedCosts: { id: string; containerNo: string | null }[] }) =>
  containerNumbers(row).map((c) => c.no);

describe("containerNumbers", () => {
  it("is empty for a domestic purchase with no landed costs", () => {
    expect(containerNumbers({ landedCosts: [] })).toEqual([]);
  });

  it("reads the container off a single shipment", () => {
    expect(numbers({ landedCosts: [lc("MSCU1234567")] })).toEqual(["MSCU1234567"]);
  });

  it("keeps every container when one bill covers several", () => {
    expect(numbers({ landedCosts: [lc("MSCU1234567"), lc("TGHU9988776")] })).toEqual([
      "MSCU1234567",
      "TGHU9988776",
    ]);
  });

  // Freight and customs are routinely two landed-cost documents against the
  // same container. Listing it twice would read as two shipments.
  it("names a container once, however many cost documents cite it", () => {
    expect(
      numbers({ landedCosts: [lc("MSCU1234567", "a"), lc("MSCU1234567", "b")] }),
    ).toEqual(["MSCU1234567"]);
  });

  // The link has to know which documents it collapsed — see containerHref.
  it("remembers every cost document that named a container", () => {
    expect(
      containerNumbers({ landedCosts: [lc("MSCU1234567", "a"), lc("MSCU1234567", "b")] }),
    ).toEqual([{ no: "MSCU1234567", ids: ["a", "b"] }]);
  });

  // `containerNo` is nullable: costs can be recorded before the container is
  // known, or for a shipment that never had one.
  it("drops costs recorded without a container", () => {
    expect(
      numbers({ landedCosts: [lc(null, "a"), lc("MSCU1234567"), lc(null, "b")] }),
    ).toEqual(["MSCU1234567"]);
  });

  it("is empty when no cost on the bill names a container", () => {
    expect(containerNumbers({ landedCosts: [lc(null, "a"), lc(null, "b")] })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Where a container number points. One cost document is the document itself.
// Several are a shipment with no single document to open, so the link goes to
// the landed-cost register searched by the container — which already matches on
// containerNo — and the reader sees all of them.
// ---------------------------------------------------------------------------

describe("containerHref", () => {
  it("opens the cost document when only one names the container", () => {
    expect(containerHref({ no: "MSCU1234567", ids: ["lc1"] })).toBe(
      "/invoices/purchases/landed-costs/lc1",
    );
  });

  it("opens the register on that container when several name it", () => {
    expect(containerHref({ no: "MSCU1234567", ids: ["lc1", "lc2"] })).toBe(
      "/invoices/purchases/landed-costs?q=MSCU1234567",
    );
  });

  it("escapes a container number that is not URL-safe", () => {
    expect(containerHref({ no: "MSCU 123/456", ids: ["a", "b"] })).toBe(
      "/invoices/purchases/landed-costs?q=MSCU+123%2F456",
    );
  });
});

// ---------------------------------------------------------------------------
// The wiring, not the arithmetic: the register can only show a container if
// `invoiceInclude` actually carries the landed costs down to the row. This is
// the half a pure test cannot reach.
// ---------------------------------------------------------------------------

// The whole (tiny) register, unsorted and unsearched.
const listAll = { page: 1, pageSize: 20, q: "", sort: null };

describe("the purchases register carries containers", () => {
  beforeEach(resetDb);
  beforeEach(asSuperAdmin);

  async function validatedPurchase() {
    const [vendor, product, category] = await Promise.all([
      makeThirdParty(),
      makeProduct(),
      prisma.expenseCategory.create({ data: { name: "شحن" } }),
    ]);
    await makeWarehouse();
    const order = await createPurchaseOrder({
      customerId: vendor.id,
      currency: "LYD",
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
    return { invoiceId: invoice.id, categoryId: category.id };
  }

  const freight = (categoryId: string) => [
    { label: "Freight", categoryId, amount: "200", currency: "LYD" as const, exchangeRate: "1" },
  ];

  it("names the container of a bill that arrived in one", async () => {
    const { invoiceId, categoryId } = await validatedPurchase();
    await createLandedCost({
      invoiceId,
      containerNo: "MSCU1234567",
      lines: freight(categoryId),
    });

    const { rows } = await getVendorInvoices(listAll);
    expect(containerNumbers(rows[0]).map((c) => c.no)).toEqual(["MSCU1234567"]);
  });

  // Freight and customs booked separately against the same container — the
  // case the dedupe exists for, reached through the real query.
  it("names a container once when two cost documents cite it", async () => {
    const { invoiceId, categoryId } = await validatedPurchase();
    await createLandedCost({ invoiceId, containerNo: "MSCU1234567", lines: freight(categoryId) });
    await createLandedCost({ invoiceId, containerNo: "MSCU1234567", lines: freight(categoryId) });

    const { rows } = await getVendorInvoices(listAll);
    const [container] = containerNumbers(rows[0]);
    expect(container.no).toBe("MSCU1234567");
    // Both documents collapsed into the one number, so the link is the register
    // searched by it rather than an arbitrary pick between the two.
    expect(container.ids).toHaveLength(2);
    expect(containerHref(container)).toBe("/invoices/purchases/landed-costs?q=MSCU1234567");
  });

  it("leaves a domestic purchase with no container", async () => {
    await validatedPurchase();
    const { rows } = await getVendorInvoices(listAll);
    expect(containerNumbers(rows[0])).toEqual([]);
  });
});

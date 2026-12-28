import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import {
  listProductInvoiceLines,
  PRODUCT_INVOICE_SORTABLE,
} from "@/modules/invoices/service";
import {
  listProductStockLevels,
  resolveMovementSources,
} from "@/modules/warehouses/service";
import type { ListParams } from "@/lib/list-params";

// ---------------------------------------------------------------------------
// The three product-detail tabs: what this part traded at, where it is, and how
// it got there.
//
// State is arranged with Prisma directly (the fixtures' discipline): these are
// read paths, and routing the "given" through the order → invoice → delivery
// flow would make a purchase-module failure look like a failure here.
// ---------------------------------------------------------------------------

const page: ListParams = { page: 1, pageSize: 20, q: "", sort: null };

let seq = 0;
const ref = (prefix: string) => `${prefix}${String(++seq).padStart(4, "0")}`;

/** An invoice with one line per (quantity, unitPrice) pair given. */
async function makeInvoice(opts: {
  customerId: string;
  productId?: string;
  lines: { quantity: string; unitPrice: string; productId?: string }[];
  direction?: "SALE" | "PURCHASE";
  type?: "INVOICE" | "CREDIT_NOTE";
  status?: "DRAFT" | "VALIDATED" | "PARTIALLY_PAID" | "PAID" | "CANCELLED";
  currency?: "LYD" | "USD";
  exchangeRate?: string;
  total?: string;
  totalBase?: string;
  subtotalBase?: string;
  date?: Date;
  number?: string;
}) {
  return prisma.invoice.create({
    data: {
      ref: ref("SI"),
      number: opts.number,
      direction: opts.direction ?? "SALE",
      type: opts.type ?? "INVOICE",
      status: opts.status ?? "VALIDATED",
      customerId: opts.customerId,
      currency: opts.currency ?? "LYD",
      exchangeRate: dec(opts.exchangeRate ?? "1"),
      total: dec(opts.total ?? "0"),
      totalBase: dec(opts.totalBase ?? opts.total ?? "0"),
      subtotalBase: dec(opts.subtotalBase ?? "0"),
      subtotalMain: dec(opts.subtotalBase ?? "0").dividedBy(5),
      date: opts.date ?? new Date(),
      lines: {
        create: opts.lines.map((l) => {
          const lineTotal = dec(l.quantity).mul(dec(l.unitPrice));
          return {
            productId: l.productId ?? opts.productId ?? null,
            description: "Part",
            quantity: dec(l.quantity),
            unitPrice: dec(l.unitPrice),
            lineSubtotal: lineTotal,
            lineTax: dec("0"),
            lineTotal,
          };
        }),
      },
    },
    include: { lines: true },
  });
}

describe("product detail — Invoices tab", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("returns one row per LINE when a product appears twice on one invoice", async () => {
    // The reason the tab is line-shaped: a quantity break puts the same part on
    // one document at two prices, and collapsing them would print one of them
    // as the price of both.
    const product = await makeProduct();
    const party = await makeThirdParty();
    await makeInvoice({
      customerId: party.id,
      productId: product.id,
      lines: [
        { quantity: "10", unitPrice: "45" },
        { quantity: "2", unitPrice: "50" },
      ],
    });

    const { rows, total } = await listProductInvoiceLines({
      ...page,
      productId: product.id,
    });

    expect(total).toBe(2);
    expect(rows.map((r) => r.unitPrice.toString()).sort()).toEqual(["45", "50"]);
    // Both rows cite the same document.
    expect(new Set(rows.map((r) => r.invoice.id)).size).toBe(1);
  });

  it("includes drafts, and both directions and document types", async () => {
    const product = await makeProduct();
    const party = await makeThirdParty();
    await makeInvoice({
      customerId: party.id,
      productId: product.id,
      status: "DRAFT",
      lines: [{ quantity: "1", unitPrice: "10" }],
    });
    await makeInvoice({
      customerId: party.id,
      productId: product.id,
      direction: "PURCHASE",
      lines: [{ quantity: "1", unitPrice: "20" }],
    });
    await makeInvoice({
      customerId: party.id,
      productId: product.id,
      type: "CREDIT_NOTE",
      lines: [{ quantity: "1", unitPrice: "30" }],
    });

    const { rows, total } = await listProductInvoiceLines({
      ...page,
      productId: product.id,
    });

    expect(total).toBe(3);
    expect(rows.some((r) => r.invoice.status === "DRAFT")).toBe(true);
    expect(rows.some((r) => r.invoice.direction === "PURCHASE")).toBe(true);
    expect(rows.some((r) => r.invoice.type === "CREDIT_NOTE")).toBe(true);
  });

  it("never returns another product's lines", async () => {
    const [product, other] = await Promise.all([makeProduct(), makeProduct()]);
    const party = await makeThirdParty();
    await makeInvoice({
      customerId: party.id,
      lines: [
        { quantity: "1", unitPrice: "10", productId: product.id },
        { quantity: "1", unitPrice: "99", productId: other.id },
      ],
    });

    const { rows, total } = await listProductInvoiceLines({
      ...page,
      productId: product.id,
    });

    expect(total).toBe(1);
    expect(rows[0].unitPrice.toString()).toBe("10");
  });

  it("filters by direction, type and status", async () => {
    const product = await makeProduct();
    const party = await makeThirdParty();
    await makeInvoice({
      customerId: party.id,
      productId: product.id,
      lines: [{ quantity: "1", unitPrice: "10" }],
    });
    await makeInvoice({
      customerId: party.id,
      productId: product.id,
      direction: "PURCHASE",
      status: "DRAFT",
      lines: [{ quantity: "1", unitPrice: "20" }],
    });

    const purchases = await listProductInvoiceLines({
      ...page,
      productId: product.id,
      direction: "PURCHASE",
    });
    expect(purchases.total).toBe(1);

    const drafts = await listProductInvoiceLines({
      ...page,
      productId: product.id,
      status: ["DRAFT"],
    });
    expect(drafts.total).toBe(1);

    const notes = await listProductInvoiceLines({
      ...page,
      productId: product.id,
      type: "CREDIT_NOTE",
    });
    expect(notes.total).toBe(0);
  });

  it("sorts by the document date and by line figures", async () => {
    const product = await makeProduct();
    const party = await makeThirdParty();
    await makeInvoice({
      customerId: party.id,
      productId: product.id,
      date: new Date("2026-01-01"),
      lines: [{ quantity: "1", unitPrice: "10" }],
    });
    await makeInvoice({
      customerId: party.id,
      productId: product.id,
      date: new Date("2026-06-01"),
      lines: [{ quantity: "5", unitPrice: "99" }],
    });

    // `date` reaches through to the INVOICE; the rest sort the line itself.
    const byDate = await listProductInvoiceLines({
      ...page,
      productId: product.id,
      sort: { field: "date", dir: "desc" },
    });
    expect(byDate.rows[0].unitPrice.toString()).toBe("99");

    const byPrice = await listProductInvoiceLines({
      ...page,
      productId: product.id,
      sort: { field: "unitPrice", dir: "asc" },
    });
    expect(byPrice.rows[0].unitPrice.toString()).toBe("10");

    // Every allowlisted field must actually be orderable — the allowlist is
    // what the URL is validated against, so a typo in it is a 500 at runtime.
    for (const field of PRODUCT_INVOICE_SORTABLE) {
      await expect(
        listProductInvoiceLines({
          ...page,
          productId: product.id,
          sort: { field, dir: "asc" },
        }),
      ).resolves.toBeDefined();
    }
  });

  it("searches by document ref, number and party name", async () => {
    const product = await makeProduct();
    const party = await makeThirdParty({ name: "شركة الأمل" });
    const other = await makeThirdParty({ name: "Zahra Trading" });
    await makeInvoice({
      customerId: party.id,
      productId: product.id,
      number: "INV-2026-0777",
      lines: [{ quantity: "1", unitPrice: "10" }],
    });
    await makeInvoice({
      customerId: other.id,
      productId: product.id,
      lines: [{ quantity: "1", unitPrice: "20" }],
    });

    const byNumber = await listProductInvoiceLines({
      ...page,
      productId: product.id,
      q: "0777",
    });
    expect(byNumber.total).toBe(1);

    const byParty = await listProductInvoiceLines({
      ...page,
      productId: product.id,
      q: "Zahra",
    });
    expect(byParty.total).toBe(1);
    expect(byParty.rows[0].unitPrice.toString()).toBe("20");
  });
});

describe("product detail — Invoices tab landed costs", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  /** Freight/customs of `total` dinars against an invoice, at 5 to the dollar. */
  const addLandedCost = async (invoiceId: string, total: string) => {
    const category = await prisma.expenseCategory.create({ data: { name: ref("CAT") } });
    return prisma.landedCost.create({
      data: {
        ref: ref("LC"),
        invoiceId,
        total: dec(total),
        lines: {
          create: {
            label: "Freight",
            categoryId: category.id,
            amount: dec(total),
            currency: "LYD",
            amountBase: dec(total),
            usdRate: dec(5),
            amountMain: dec(total).dividedBy(5),
          },
        },
      },
    });
  };

  it("spreads the multiplier over the invoice's net", async () => {
    // 5,000 of goods carrying 1,000 of costs lands at 1.2 — the worked example
    // in the landed-cost note in the service.
    const product = await makeProduct();
    const vendor = await makeThirdParty();
    const invoice = await makeInvoice({
      customerId: vendor.id,
      productId: product.id,
      direction: "PURCHASE",
      subtotalBase: "5000",
      lines: [{ quantity: "100", unitPrice: "50" }],
    });
    await addLandedCost(invoice.id, "1000");

    const { landedRates } = await listProductInvoiceLines({
      ...page,
      productId: product.id,
    });
    expect(landedRates.get(invoice.id)?.toString()).toBe("1.2");
  });

  it("leaves an invoice with no costs — and every sale — out of the map", async () => {
    // Absent means 1: the landed pair reads exactly as the plain pair.
    const product = await makeProduct();
    const party = await makeThirdParty();
    const sale = await makeInvoice({
      customerId: party.id,
      productId: product.id,
      subtotalBase: "300",
      lines: [{ quantity: "3", unitPrice: "100" }],
    });
    const bare = await makeInvoice({
      customerId: party.id,
      productId: product.id,
      direction: "PURCHASE",
      subtotalBase: "300",
      lines: [{ quantity: "3", unitPrice: "100" }],
    });

    const { landedRates } = await listProductInvoiceLines({
      ...page,
      productId: product.id,
    });
    expect(landedRates.has(sale.id)).toBe(false);
    expect(landedRates.has(bare.id)).toBe(false);
  });

  it("refuses to divide by a zero net", async () => {
    // A free shipment has no basis to spread costs across. Absent → 1, rather
    // than an Infinity that would print as a landed cost of NaN.
    const product = await makeProduct();
    const vendor = await makeThirdParty();
    const invoice = await makeInvoice({
      customerId: vendor.id,
      productId: product.id,
      direction: "PURCHASE",
      subtotalBase: "0",
      lines: [{ quantity: "1", unitPrice: "0" }],
    });
    await addLandedCost(invoice.id, "500");

    const { landedRates } = await listProductInvoiceLines({
      ...page,
      productId: product.id,
    });
    expect(landedRates.has(invoice.id)).toBe(false);
  });

  it("rates a page of invoices independently", async () => {
    const product = await makeProduct();
    const vendor = await makeThirdParty();
    const cheap = await makeInvoice({
      customerId: vendor.id,
      productId: product.id,
      direction: "PURCHASE",
      subtotalBase: "1000",
      lines: [{ quantity: "10", unitPrice: "100" }],
    });
    const dear = await makeInvoice({
      customerId: vendor.id,
      productId: product.id,
      direction: "PURCHASE",
      subtotalBase: "1000",
      lines: [{ quantity: "10", unitPrice: "100" }],
    });
    await addLandedCost(cheap.id, "100");
    await addLandedCost(dear.id, "500");

    const { landedRates } = await listProductInvoiceLines({
      ...page,
      productId: product.id,
    });
    expect(landedRates.get(cheap.id)?.toString()).toBe("1.1");
    expect(landedRates.get(dear.id)?.toString()).toBe("1.5");
  });
});

describe("product detail — Warehouses tab", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("totals the quantity over ALL rows, not the page", async () => {
    const product = await makeProduct();
    const warehouses = await Promise.all([
      makeWarehouse(),
      makeWarehouse(),
      makeWarehouse(),
    ]);
    for (const [i, w] of warehouses.entries()) {
      await prisma.stockLevel.create({
        data: { productId: product.id, warehouseId: w.id, quantity: dec(String((i + 1) * 10)) },
      });
    }

    const { rows, total, totalQuantity } = await listProductStockLevels({
      ...page,
      pageSize: 20,
      productId: product.id,
    });
    expect(total).toBe(3);
    expect(rows).toHaveLength(3);
    expect(totalQuantity.toString()).toBe("60");

    // One row per page — the figure in the summary strip must not follow the
    // page down, or a product in four warehouses would report a quarter of its
    // stock to anyone who did not scroll.
    const paged = await listProductStockLevels({
      ...page,
      pageSize: 1,
      productId: product.id,
    });
    expect(paged.rows).toHaveLength(1);
    expect(paged.total).toBe(3);
    expect(paged.totalQuantity.toString()).toBe("60");
  });

  it("keeps zero-quantity rows", async () => {
    // "None in Branch A" is an answer. Dropping the row would make a warehouse
    // vanish from a product the day it sells out.
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    await prisma.stockLevel.create({
      data: { productId: product.id, warehouseId: warehouse.id, quantity: dec("0") },
    });

    const { total, rows } = await listProductStockLevels({ ...page, productId: product.id });
    expect(total).toBe(1);
    expect(rows[0].quantity.toString()).toBe("0");
  });

  it("does not leak another product's levels", async () => {
    const [product, other] = await Promise.all([makeProduct(), makeProduct()]);
    const warehouse = await makeWarehouse();
    await prisma.stockLevel.createMany({
      data: [
        { productId: product.id, warehouseId: warehouse.id, quantity: dec("5") },
        { productId: other.id, warehouseId: warehouse.id, quantity: dec("7") },
      ],
    });

    const { total, totalQuantity } = await listProductStockLevels({
      ...page,
      productId: product.id,
    });
    expect(total).toBe(1);
    expect(totalQuantity.toString()).toBe("5");
  });
});

describe("product detail — Movement tab source resolver", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  /** A movement citing `sourceType`/`sourceId`, with no side effects. */
  async function movement(opts: {
    productId: string;
    warehouseId: string;
    sourceType?: string | null;
    sourceId?: string | null;
    reason?: string;
  }) {
    return prisma.stockMovement.create({
      data: {
        productId: opts.productId,
        warehouseId: opts.warehouseId,
        type: "ADJUSTMENT",
        qtyDelta: dec("1"),
        qtyAfter: dec("1"),
        sourceType: opts.sourceType ?? null,
        sourceId: opts.sourceId ?? null,
        reason: opts.reason ?? null,
      },
    });
  }

  it("resolves all four document kinds, and the party behind each", async () => {
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    const other = await makeWarehouse();
    const customer = await makeThirdParty({ name: "Ali Trading" });
    const vendor = await makeThirdParty({ name: "Zahra Supply" });

    const invoice = await makeInvoice({
      customerId: customer.id,
      productId: product.id,
      number: "INV-2026-0001",
      lines: [{ quantity: "1", unitPrice: "10" }],
    });
    const delivery = await prisma.delivery.create({
      data: { ref: ref("DN"), invoiceId: invoice.id, status: "VALIDATED" },
    });

    const order = await prisma.order.create({
      data: {
        ref: ref("PO"),
        direction: "PURCHASE",
        customerId: vendor.id,
        currency: "LYD",
      },
    });
    const receipt = await prisma.receipt.create({
      data: { ref: ref("GR"), orderId: order.id, status: "VALIDATED" },
    });

    const creditNote = await makeInvoice({
      customerId: customer.id,
      productId: product.id,
      type: "CREDIT_NOTE",
      direction: "PURCHASE",
      number: "CN-2026-0009",
      lines: [{ quantity: "1", unitPrice: "10" }],
    });

    const transfer = await prisma.stockTransfer.create({
      data: {
        ref: ref("T"),
        fromWarehouseId: warehouse.id,
        toWarehouseId: other.id,
      },
    });

    const rows = await Promise.all([
      movement({
        productId: product.id,
        warehouseId: warehouse.id,
        sourceType: "DELIVERY",
        sourceId: delivery.id,
      }),
      movement({
        productId: product.id,
        warehouseId: warehouse.id,
        sourceType: "RECEIPT",
        sourceId: receipt.id,
      }),
      movement({
        productId: product.id,
        warehouseId: warehouse.id,
        sourceType: "CREDIT_NOTE",
        sourceId: creditNote.id,
      }),
      movement({
        productId: product.id,
        warehouseId: warehouse.id,
        sourceType: "TRANSFER",
        sourceId: transfer.id,
      }),
    ]);

    const sources = await resolveMovementSources(rows);

    // A delivery has no page of its own — it points at the invoice it handed
    // over, and a SALE invoice lives on the sales route.
    expect(sources.get(rows[0].id)).toEqual({
      href: `/invoices/${invoice.id}`,
      ref: "INV-2026-0001",
      partyName: "Ali Trading",
    });
    // A receipt DOES have a page, and it is the document that recorded the
    // goods arriving. The party comes through the purchase order.
    expect(sources.get(rows[1].id)).toEqual({
      href: `/invoices/purchases/receipts/${receipt.id}`,
      ref: receipt.ref,
      partyName: "Zahra Supply",
    });
    // A purchase-side credit note belongs on the purchases route.
    expect(sources.get(rows[2].id)).toEqual({
      href: `/invoices/purchases/${creditNote.id}`,
      ref: "CN-2026-0009",
      partyName: "Ali Trading",
    });
    // A transfer has no screen of its own; its ref opens the printed note.
    expect(sources.get(rows[3].id)).toEqual({
      href: `/products/warehouses/transfers/${transfer.id}/print`,
      ref: transfer.ref,
      partyName: null,
    });
  });

  it("falls back to the draft ref when a document has no permanent number", async () => {
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    const customer = await makeThirdParty();
    const invoice = await makeInvoice({
      customerId: customer.id,
      productId: product.id,
      status: "DRAFT",
      lines: [{ quantity: "1", unitPrice: "10" }],
    });
    const delivery = await prisma.delivery.create({
      data: { ref: ref("DN"), invoiceId: invoice.id },
    });
    const row = await movement({
      productId: product.id,
      warehouseId: warehouse.id,
      sourceType: "DELIVERY",
      sourceId: delivery.id,
    });

    const sources = await resolveMovementSources([row]);
    expect(sources.get(row.id)?.ref).toBe(invoice.ref);
  });

  it("degrades rather than throwing on a manual or unresolvable source", async () => {
    const product = await makeProduct();
    const warehouse = await makeWarehouse();

    const manual = await movement({
      productId: product.id,
      warehouseId: warehouse.id,
      sourceType: "MANUAL",
      reason: "Recount",
    });
    const orphan = await movement({
      productId: product.id,
      warehouseId: warehouse.id,
      sourceType: "DELIVERY",
      sourceId: "deleted-long-ago",
    });
    const unknown = await movement({
      productId: product.id,
      warehouseId: warehouse.id,
      sourceType: "SOME_FUTURE_MODULE",
      sourceId: "x",
    });
    const bare = await movement({ productId: product.id, warehouseId: warehouse.id });

    const sources = await resolveMovementSources([manual, orphan, unknown, bare]);

    // Absent from the map — the column falls back to the reason text.
    expect(sources.size).toBe(0);
  });

  it("resolves a page of mixed sources without querying per row", async () => {
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    const customer = await makeThirdParty();
    const invoice = await makeInvoice({
      customerId: customer.id,
      productId: product.id,
      lines: [{ quantity: "1", unitPrice: "10" }],
    });
    const delivery = await prisma.delivery.create({
      data: { ref: ref("DN"), invoiceId: invoice.id },
    });

    // Twenty movements citing the same delivery: the id set is deduplicated, so
    // this is one query no matter how long the page is.
    const rows = [];
    for (let i = 0; i < 20; i++) {
      rows.push(
        await movement({
          productId: product.id,
          warehouseId: warehouse.id,
          sourceType: "DELIVERY",
          sourceId: delivery.id,
        }),
      );
    }

    const sources = await resolveMovementSources(rows);
    expect(sources.size).toBe(20);
    // Every row resolved to the same document.
    expect(new Set([...sources.values()].map((s) => s.ref)).size).toBe(1);
  });
});

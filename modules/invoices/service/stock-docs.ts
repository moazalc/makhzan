import "server-only";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { getMainCurrency, MEASURE_CURRENCY } from "@/lib/fx";
import { decimalToString } from "@/lib/format";
import { contains, searchWhere } from "@/lib/search";
import { ZERO, money, partySelect } from "./shared";


// ===========================================================================
// Stock documents — deliveries (إذن تسليم) and goods receipts (استلام).
//
// Both are the PHYSICAL leg of a flow whose money leg lives on an Invoice, and
// both hold LOOSE product/warehouse ids (snapshot discipline — no FK), so their
// display names can't be joined and are resolved here in one extra round.
// The two are normalized onto one shape (`PrintableStockDoc`) so a single
// document component prints a delivery note and a goods receipt note alike.
// Everything is serialized to strings: no Decimal crosses the RSC boundary.
// ===========================================================================

export const RECEIPT_SORTABLE = ["ref", "receivedAt", "createdAt"] as const;

const receiptInclude = {
  lines: true,
  order: {
    select: {
      id: true,
      ref: true,
      currency: true,
      customer: { select: { id: true, code: true, name: true } },
    },
  },
} satisfies Prisma.ReceiptInclude;

export type ReceiptRow = Prisma.ReceiptGetPayload<{ include: typeof receiptInclude }>;
// The list row adds the computed line count and value (qty · unitCost), as
// strings — the same treatment OrderListRow gives its total.
export type ReceiptListRow = ReceiptRow & {
  itemCount: number;
  totalQty: string;
  // In the main currency, not `order.currency` — the lines it sums were converted
  // and landed-uplifted at receipt time. "" when a line has no known cost.
  totalValue: string;
  mainCurrency: Currency;
};

/** Σ quantity × dollar unit cost; null when any line's cost is unknown. */
function receiptValue(lines: ReceiptRow["lines"]): Prisma.Decimal | null {
  let sum = ZERO;
  for (const l of lines) {
    if (l.unitCostMain == null) return null;
    sum = sum.plus(l.quantity.times(l.unitCostMain));
  }
  return money(sum);
}

export async function listReceipts(
  params: ListParams & {
    status?: ("DRAFT" | "VALIDATED")[];
    dateFrom?: Date;
    dateTo?: Date;
    /** One vendor's receipts — the vendor on the purchase order received. */
    customerId?: string;
  },
) {
  await enforce("invoices:read");
  const where: Prisma.ReceiptWhereInput = {};
  if (params.status?.length) where.status = { in: params.status };
  if (params.customerId) where.order = { customerId: params.customerId };
  if (params.dateFrom || params.dateTo) {
    where.receivedAt = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { order: { ref: contains(t) } },
    { order: { customer: { name: contains(t) } } },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.ReceiptOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [raw, total] = await Promise.all([
    prisma.receipt.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: receiptInclude,
    }),
    prisma.receipt.count({ where }),
  ]);
  const mainCurrency = await getMainCurrency();
  const rows: ReceiptListRow[] = raw.map((r) => ({
    ...r,
    itemCount: r.lines.length,
    totalQty: r.lines.reduce((s, l) => s.plus(l.quantity), ZERO).toString(),
    totalValue: decimalToString(receiptValue(r.lines)),
    mainCurrency,
  }));
  return { rows, total };
}

// Names for the loose product/warehouse ids on a stock document's lines.
export async function resolveLabels(productIds: string[], warehouseIds: string[]) {
  const [products, warehouses] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: [...new Set(productIds)] } },
      select: {
        id: true,
        ref: true,
        label: true,
        // The part's own markings, printed beside our ref on paper.
        alternativeNumber: true,
        oemNumber: true,
        manufacturer: { select: { name: true, nameEn: true } },
      },
    }),
    prisma.warehouse.findMany({
      where: { id: { in: [...new Set(warehouseIds)] } },
      select: { id: true, ref: true, name: true },
    }),
  ]);
  return {
    product: new Map(products.map((p) => [p.id, p])),
    warehouse: new Map(warehouses.map((w) => [w.id, w])),
  };
}

/**
 * The numbers stamped on the box and the brand, for a print column. Empty when
 * the line has no catalogue product (a free-text line).
 */
export function productMarkings(
  product: { alternativeNumber: string | null; oemNumber: string | null; manufacturer: { name: string; nameEn: string | null } | null } | undefined,
): PrintProductMarkings {
  return {
    alternativeNumber: product?.alternativeNumber ?? null,
    oemNumber: product?.oemNumber ?? null,
    manufacturer: product?.manufacturer?.name ?? null,
    manufacturerEn: product?.manufacturer?.nameEn ?? null,
  };
}

/** A product's own markings, as the print documents show them. */
export type PrintProductMarkings = {
  alternativeNumber: string | null;
  oemNumber: string | null;
  manufacturer: string | null;
  manufacturerEn: string | null;
};

// One line of a stock document, fully denormalized for display.
export type StockDocLine = {
  id: string;
  productId: string;
  productRef: string;
  description: string;
  warehouseId: string;
  warehouse: string;
  quantity: string;
  unitCost: string | null; // receipts only, in the main currency; null = unknown
};

export type ReceiptDetail = {
  id: string;
  ref: string;
  status: "DRAFT" | "VALIDATED";
  receivedAt: Date | null;
  createdAt: Date;
  note: string | null;
  // ---------------------------------------------------------------------------
  // TWO currencies, and they are not interchangeable.
  //
  // `orderCurrency` is what the PO and vendor invoice are denominated in.
  // `mainCurrency` is what `unitCost` and `totalValue` below are actually IN:
  // `receivePurchaseOrder` converts and applies the landed uplift before storing.
  // ---------------------------------------------------------------------------
  orderCurrency: Currency;
  mainCurrency: Currency;
  // Both frozen at receipt time. Together they explain the whole distance
  // between the invoice figure and the cost booked to stock:
  //   unitCost = orderNetUnit ÷ perMain × landedRate
  // `perMain` is this many of the order's currency to one dollar; "" when unknown.
  perMain: string;
  landedRate: string;
  order: { id: string; ref: string };
  vendor: { id: string; code: string; name: string };
  lines: StockDocLine[];
  totalValue: string;
};

export async function getReceipt(id: string): Promise<ReceiptDetail | null> {
  await enforce("invoices:read");
  const receipt = await prisma.receipt.findUnique({ where: { id }, include: receiptInclude });
  if (!receipt) return null;

  // The PO line's snapshot label wins over the live catalog name — the receipt
  // should read the way the order read when it was placed.
  const orderLines = await prisma.orderLine.findMany({
    where: { orderId: receipt.orderId },
    select: { id: true, productId: true, description: true },
  });
  const byLineId = new Map(orderLines.map((l) => [l.id, l.description]));
  const byProductId = new Map<string, string>();
  for (const l of orderLines) {
    if (l.productId && !byProductId.has(l.productId)) byProductId.set(l.productId, l.description);
  }

  const labels = await resolveLabels(
    receipt.lines.map((l) => l.productId),
    receipt.lines.map((l) => l.warehouseId),
  );

  return {
    id: receipt.id,
    ref: receipt.ref,
    status: receipt.status,
    receivedAt: receipt.receivedAt,
    createdAt: receipt.createdAt,
    note: receipt.note,
    orderCurrency: receipt.order.currency,
    mainCurrency: await getMainCurrency(),
    perMain: decimalToString(
      receipt.order.currency === MEASURE_CURRENCY
        ? "1"
        : receipt.usdRate?.dividedBy(receipt.exchangeRate).toDecimalPlaces(6),
    ),
    landedRate: (receipt.landedRateMain ?? receipt.landedRate).toString(),
    order: { id: receipt.order.id, ref: receipt.order.ref },
    vendor: receipt.order.customer,
    lines: receipt.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productRef: labels.product.get(l.productId)?.ref ?? "—",
      description:
        (l.orderLineId ? byLineId.get(l.orderLineId) : undefined) ??
        byProductId.get(l.productId) ??
        labels.product.get(l.productId)?.label ??
        l.productId,
      warehouseId: l.warehouseId,
      warehouse: labels.warehouse.get(l.warehouseId)?.name ?? "—",
      quantity: l.quantity.toString(),
      unitCost: l.unitCostMain?.toString() ?? null,
    })),
    totalValue: decimalToString(receiptValue(receipt.lines)),
  };
}

// DELIVERY and RECEIPT collapsed onto one shape. `sourceRef` is the document the
// goods were promised on (the invoice for a delivery, the PO for a receipt) —
// the reference the person holding the paper will be matching against.
export type PrintableStockDoc = {
  kind: "DELIVERY" | "RECEIPT";
  ref: string;
  date: Date | null;
  note: string | null;
  sourceRef: string;
  party: Prisma.ThirdPartyGetPayload<{ select: typeof partySelect }>;
  lines: (Omit<StockDocLine, "unitCost"> & PrintProductMarkings)[];
};

export async function getDeliveryForPrint(id: string) {
  await enforce("invoices:read");
  const [delivery, org] = await Promise.all([
    prisma.delivery.findUnique({
      where: { id },
      include: {
        lines: true,
        invoice: {
          select: {
            id: true,
            ref: true,
            number: true,
            lines: { select: { id: true, productId: true, description: true } },
            customer: { select: partySelect },
          },
        },
      },
    }),
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);
  if (!delivery) return null;

  const labels = await resolveLabels(
    delivery.lines.map((l) => l.productId),
    delivery.lines.map((l) => l.warehouseId),
  );
  const byLineId = new Map(delivery.invoice.lines.map((l) => [l.id, l.description]));
  const byProductId = new Map<string, string>();
  for (const l of delivery.invoice.lines) {
    if (l.productId && !byProductId.has(l.productId)) byProductId.set(l.productId, l.description);
  }

  const doc: PrintableStockDoc = {
    kind: "DELIVERY",
    ref: delivery.ref,
    date: delivery.deliveredAt,
    note: delivery.note,
    sourceRef: delivery.invoice.number ?? delivery.invoice.ref,
    party: delivery.invoice.customer,
    lines: delivery.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productRef: labels.product.get(l.productId)?.ref ?? "—",
      ...productMarkings(labels.product.get(l.productId)),
      description:
        (l.invoiceLineId ? byLineId.get(l.invoiceLineId) : undefined) ??
        byProductId.get(l.productId) ??
        labels.product.get(l.productId)?.label ??
        l.productId,
      warehouseId: l.warehouseId,
      warehouse: labels.warehouse.get(l.warehouseId)?.name ?? "—",
      quantity: l.quantity.toString(),
    })),
  };
  // The invoice id rides along so the print page can link back — a delivery has
  // no screen of its own, it's always reached through the invoice it fulfils.
  return { doc, org, invoiceId: delivery.invoiceId };
}

export async function getReceiptForPrint(id: string) {
  await enforce("invoices:read");
  const [detail, org, receipt] = await Promise.all([
    getReceipt(id),
    prisma.organization.findUnique({ where: { id: "org" } }),
    prisma.receipt.findUnique({
      where: { id },
      select: { order: { select: { customer: { select: partySelect } } } },
    }),
  ]);
  if (!detail || !receipt) return null;
  const labels = await resolveLabels(
    detail.lines.map((l) => l.productId),
    [],
  );

  const doc: PrintableStockDoc = {
    kind: "RECEIPT",
    ref: detail.ref,
    date: detail.receivedAt,
    note: detail.note,
    sourceRef: detail.order.ref,
    party: receipt.order.customer,
    // Cost is our own commercial figure — it has no place on the paper a
    // warehouse hand signs, so the lines are rebuilt without `unitCost`.
    lines: detail.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productRef: l.productRef,
      ...productMarkings(labels.product.get(l.productId)),
      description: l.description,
      warehouseId: l.warehouseId,
      warehouse: l.warehouse,
      quantity: l.quantity,
    })),
  };
  return { doc, org };
}

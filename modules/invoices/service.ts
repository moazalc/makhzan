import "server-only";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { decimalToString } from "@/lib/format";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { postTransaction, postCreditEntry } from "@/modules/banking/service";
import { applyMovement } from "@/modules/warehouses/service";
import type { OrderInput, DeliveryInput, PaymentInput, ReceiptInput } from "./schema";

// Domain error with a short CODE the action layer maps to a localized message,
// mirroring warehouses' StockError and banking's BankError.
export class InvoiceError extends Error {
  constructor(
    public readonly code:
      | "ORDER_NOT_FOUND"
      | "ORDER_NOT_DRAFT"
      | "ORDER_NOT_CONFIRMED"
      | "ALREADY_INVOICED"
      | "INVOICE_NOT_FOUND"
      | "INVOICE_NOT_DRAFT"
      | "INVOICE_NOT_VALIDATED"
      | "ALREADY_DELIVERED"
      | "DELIVERY_MISMATCH" // delivered qty ≠ invoiced qty for some product
      | "NO_DELIVERABLE_LINES"
      | "ACCOUNT_NOT_FOUND"
      | "CURRENCY_MISMATCH"
      | "OVER_PAYMENT"
      | "NOT_A_VENDOR" // the picked third party isn't flagged isVendor
      | "VENDOR_REF_REQUIRED" // a vendor invoice must carry the vendor's own invoice number
      | "ALREADY_RECEIVED" // the purchase order already has a goods receipt
      | "RECEIPT_MISMATCH" // received qty ≠ ordered qty for some product
      | "NO_RECEIVABLE_LINES", // the PO has no product lines to receive
  ) {
    super(code);
    this.name = "InvoiceError";
  }
}

export const ORDER_SORTABLE = ["ref", "date", "createdAt"] as const;
export const INVOICE_SORTABLE = ["ref", "number", "total", "date", "createdAt"] as const;

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);
const HUNDRED = new Prisma.Decimal(100);
const dec = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2);

// Frozen per-line amounts: net = qty * price * (1 - discount%); tax on the net.
function lineAmounts(
  quantity: Prisma.Decimal,
  unitPrice: Prisma.Decimal,
  discountPct: Prisma.Decimal,
  taxRate: Prisma.Decimal,
) {
  const gross = quantity.times(unitPrice);
  const net = money(gross.times(ONE.minus(discountPct.dividedBy(HUNDRED))));
  const tax = money(net.times(taxRate.dividedBy(HUNDRED)));
  return { lineSubtotal: net, lineTax: tax, lineTotal: money(net.plus(tax)) };
}

// ===========================================================================
// Availability — the number the order form shows. On-hand comes from the stock
// ledger; "reserved" is derived on the fly from lines of orders still CONFIRMED
// (no reservation table). available = on-hand − reserved.
// ===========================================================================

export async function getProductAvailability(productId: string) {
  await enforce("invoices:read");
  const [onHandAgg, reservedAgg] = await prisma.$transaction([
    prisma.stockLevel.aggregate({
      where: { productId },
      _sum: { quantity: true },
    }),
    prisma.orderLine.aggregate({
      where: { productId, order: { status: "CONFIRMED", direction: "SALE" } },
      _sum: { quantity: true },
    }),
  ]);
  const onHand = onHandAgg._sum.quantity ?? ZERO;
  const reserved = reservedAgg._sum.quantity ?? ZERO;
  return { onHand, reserved, available: onHand.minus(reserved) };
}

// ===========================================================================
// Options / reads for the forms
// ===========================================================================

export async function listCustomerOptions() {
  await enforce("invoices:read");
  return prisma.thirdParty.findMany({
    where: { isCustomer: true, status: "ACTIVE" },
    orderBy: { name: "asc" },
    select: { id: true, code: true, name: true, currency: true },
  });
}

// Sellable catalog products with their pricing, for line prefill on the order form.
export async function listSellableProductOptions() {
  await enforce("invoices:read");
  return prisma.product.findMany({
    where: { status: "ACTIVE", forSale: true },
    orderBy: { label: "asc" },
    select: {
      id: true,
      ref: true,
      label: true,
      unit: true,
      retailPrice: true,
      sellPrice: true,
      taxRate: true,
      currency: true,
    },
  });
}

// Default page size for the order form's server-side product search. Thousands
// of SKUs make shipping the whole catalog to the client untenable, so the picker
// queries one page at a time (search + pagination) instead.
export const SELLABLE_PAGE_SIZE = 20;

// One reserved chunk on a product: a confirmed order that has it spoken for, so
// the availability tooltip can name the customer and order holding the stock.
export type ProductReservation = {
  orderId: string;
  orderRef: string;
  customerName: string;
  quantity: string;
};

// One product row for the order picker — Decimals pre-serialized to strings so
// the whole shape can cross the RSC/server-action boundary to the client.
export type SellableProductRow = {
  id: string;
  ref: string;
  label: string;
  unit: string;
  oemNumber: string | null;
  alternativeNumber: string | null;
  carName: string | null;
  manufacturer: string | null;
  currency: string;
  retailPrice: string; // per-piece (falls back to sell/bulk if unset)
  sellPrice: string; // bulk / wholesale
  costPrice: string; // last purchase cost (the PO picker prefills this)
  taxRate: string;
  onHand: string;
  reserved: string;
  available: string; // on-hand − reserved
  warehouses: { name: string; quantity: string }[]; // per-warehouse breakdown
  reservations: ProductReservation[];
};

export type SellableProductPage = { rows: SellableProductRow[]; total: number };

// One page of sellable products with live availability, per-warehouse stock, and
// the confirmed reservations holding each product. Search matches label/ref/OEM/
// alt/car/manufacturer. Reservations are fetched only for the page's products.
export async function searchSellableProducts(params: {
  q?: string;
  page: number;
  pageSize?: number;
}): Promise<SellableProductPage> {
  await enforce("invoices:read");
  const pageSize = params.pageSize ?? SELLABLE_PAGE_SIZE;
  const page = Math.max(1, Math.trunc(params.page) || 1);
  const q = params.q?.trim();

  const where: Prisma.ProductWhereInput = { status: "ACTIVE", forSale: true };
  if (q) {
    where.OR = [
      { label: { contains: q, mode: "insensitive" } },
      { ref: { contains: q, mode: "insensitive" } },
      { oemNumber: { contains: q, mode: "insensitive" } },
      { alternativeNumber: { contains: q, mode: "insensitive" } },
      { carName: { contains: q, mode: "insensitive" } },
      { manufacturer: { name: { contains: q, mode: "insensitive" } } },
    ];
  }

  const [products, total] = await prisma.$transaction([
    prisma.product.findMany({
      where,
      orderBy: { label: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        ref: true,
        label: true,
        unit: true,
        oemNumber: true,
        alternativeNumber: true,
        carName: true,
        retailPrice: true,
        sellPrice: true,
        costPrice: true,
        taxRate: true,
        currency: true,
        manufacturer: { select: { name: true } },
        stockLevels: { select: { quantity: true, warehouse: { select: { name: true } } } },
      },
    }),
    prisma.product.count({ where }),
  ]);

  // Reservations for just this page's products: CONFIRMED SALE order lines,
  // aggregated per (product, order) so the tooltip lists each holding order once.
  const productIds = products.map((p) => p.id);
  const reservationLines = productIds.length
    ? await prisma.orderLine.findMany({
        where: {
          productId: { in: productIds },
          order: { status: "CONFIRMED", direction: "SALE" },
        },
        select: {
          productId: true,
          quantity: true,
          order: { select: { id: true, ref: true, customer: { select: { name: true } } } },
        },
      })
    : [];

  // product → (order → aggregated reservation)
  const resByProduct = new Map<
    string,
    Map<string, { orderRef: string; customerName: string; quantity: Prisma.Decimal }>
  >();
  for (const l of reservationLines) {
    if (!l.productId) continue;
    const byOrder = resByProduct.get(l.productId) ?? new Map();
    const prev = byOrder.get(l.order.id);
    byOrder.set(l.order.id, {
      orderRef: l.order.ref,
      customerName: l.order.customer?.name ?? "—",
      quantity: (prev?.quantity ?? ZERO).plus(l.quantity),
    });
    resByProduct.set(l.productId, byOrder);
  }

  const rows: SellableProductRow[] = products.map((p) => {
    const onHand = p.stockLevels.reduce((s, l) => s.plus(l.quantity), ZERO);
    const byOrder = resByProduct.get(p.id);
    const reservations: ProductReservation[] = byOrder
      ? [...byOrder.entries()].map(([orderId, r]) => ({
          orderId,
          orderRef: r.orderRef,
          customerName: r.customerName,
          quantity: decimalToString(r.quantity),
        }))
      : [];
    const reserved = byOrder
      ? [...byOrder.values()].reduce((s, r) => s.plus(r.quantity), ZERO)
      : ZERO;
    return {
      id: p.id,
      ref: p.ref,
      label: p.label,
      unit: p.unit,
      oemNumber: p.oemNumber,
      alternativeNumber: p.alternativeNumber,
      carName: p.carName,
      manufacturer: p.manufacturer?.name ?? null,
      currency: p.currency ?? "LYD",
      retailPrice: decimalToString(p.retailPrice ?? p.sellPrice ?? ZERO),
      sellPrice: decimalToString(p.sellPrice ?? ZERO),
      costPrice: decimalToString(p.costPrice ?? ZERO),
      taxRate: decimalToString(p.taxRate ?? ZERO),
      onHand: decimalToString(onHand),
      reserved: decimalToString(reserved),
      available: decimalToString(onHand.minus(reserved)),
      warehouses: p.stockLevels
        .filter((l) => !l.quantity.isZero())
        .map((l) => ({ name: l.warehouse.name, quantity: decimalToString(l.quantity) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      reservations,
    };
  });

  return { rows, total };
}

// The customer's most recent real order (CONFIRMED or DELIVERED — drafts and
// cancellations don't count), for the "last time they ordered…" banner on the
// order form. Line labels come from the frozen `description` snapshot.
export type LastOrderSummary = {
  id: string;
  ref: string;
  date: string; // ISO
  status: "CONFIRMED" | "DELIVERED";
  lines: { label: string; quantity: string }[];
};

export async function getLastOrderForCustomer(
  customerId: string,
): Promise<LastOrderSummary | null> {
  await enforce("invoices:read");
  const order = await prisma.order.findFirst({
    where: { customerId, direction: "SALE", status: { in: ["CONFIRMED", "DELIVERED"] } },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      ref: true,
      date: true,
      status: true,
      lines: { select: { description: true, quantity: true } },
    },
  });
  if (!order) return null;
  return {
    id: order.id,
    ref: order.ref,
    date: order.date.toISOString(),
    status: order.status as "CONFIRMED" | "DELIVERED",
    lines: order.lines.map((l) => ({
      label: l.description,
      quantity: decimalToString(l.quantity),
    })),
  };
}

// Validated, not-yet-fully-paid invoices for a customer — the payment form's list.
export async function listUnpaidInvoices(customerId: string) {
  await enforce("invoices:read");
  return prisma.invoice.findMany({
    where: { customerId, status: { in: ["VALIDATED", "PARTIALLY_PAID"] } },
    orderBy: { date: "asc" },
    select: {
      id: true,
      ref: true,
      number: true,
      currency: true,
      total: true,
      paidAmount: true,
      date: true,
    },
  });
}

// Warehouses + per-(product,warehouse) stock for the delivery picker. Only the
// invoice's product ids are needed; zero rows are still returned as the warehouse
// list so the user can see every option.
export async function listWarehouseStockForProducts(productIds: string[]) {
  await enforce("invoices:read");
  const [warehouses, levels] = await prisma.$transaction([
    prisma.warehouse.findMany({
      where: { status: "ACTIVE" },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      select: { id: true, ref: true, name: true, isDefault: true },
    }),
    prisma.stockLevel.findMany({
      where: { productId: { in: productIds } },
      select: { productId: true, warehouseId: true, quantity: true },
    }),
  ]);
  return { warehouses, levels };
}

// Active bank accounts of a given currency — the payment dialog's account list
// (the cash leg must match the invoice currency). Scoped to invoices:read.
export async function listPaymentAccounts(currency: Currency) {
  await enforce("invoices:read");
  return prisma.bankAccount.findMany({
    where: { status: "ACTIVE", currency },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: { id: true, ref: true, name: true, currency: true },
  });
}

const orderInclude = {
  customer: { select: { id: true, code: true, name: true } },
  lines: true,
  invoice: { select: { id: true, ref: true, number: true, status: true } },
  receipt: { select: { id: true, ref: true, receivedAt: true } },
} satisfies Prisma.OrderInclude;

export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;
// The list row adds a computed item count and grand total (as a string, so no
// Decimal has to cross the RSC boundary and be re-summed on the client).
export type OrderListRow = OrderRow & { itemCount: number; total: string };

function orderTotal(lines: OrderRow["lines"]): Prisma.Decimal {
  return lines.reduce(
    (sum, l) => sum.plus(lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate).lineTotal),
    ZERO,
  );
}

export async function listOrders(
  params: ListParams & {
    status?: "DRAFT" | "CONFIRMED" | "DELIVERED" | "CANCELLED";
    direction?: "SALE" | "PURCHASE";
  },
) {
  await enforce("invoices:read");
  const where: Prisma.OrderWhereInput = { direction: params.direction ?? "SALE" };
  if (params.status) where.status = params.status;
  if (params.q) {
    where.OR = [
      { ref: { contains: params.q, mode: "insensitive" } },
      { customer: { name: { contains: params.q, mode: "insensitive" } } },
    ];
  }
  const orderBy: Prisma.OrderOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [raw, total] = await prisma.$transaction([
    prisma.order.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: orderInclude,
    }),
    prisma.order.count({ where }),
  ]);
  const rows: OrderListRow[] = raw.map((o) => ({
    ...o,
    itemCount: o.lines.length,
    total: money(orderTotal(o.lines)).toString(),
  }));
  return { rows, total };
}

export async function getOrder(id: string) {
  await enforce("invoices:read");
  return prisma.order.findUnique({ where: { id }, include: orderInclude });
}

const invoiceInclude = {
  customer: { select: { id: true, code: true, name: true } },
  lines: true,
  delivery: { include: { lines: true } },
  allocations: true,
} satisfies Prisma.InvoiceInclude;

export type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

export async function listInvoices(
  params: ListParams & {
    status?: Prisma.InvoiceWhereInput["status"];
    direction?: "SALE" | "PURCHASE";
  },
) {
  await enforce("invoices:read");
  const where: Prisma.InvoiceWhereInput = { direction: params.direction ?? "SALE" };
  if (params.status) where.status = params.status;
  if (params.q) {
    where.OR = [
      { ref: { contains: params.q, mode: "insensitive" } },
      { number: { contains: params.q, mode: "insensitive" } },
      { vendorRef: { contains: params.q, mode: "insensitive" } },
      { customer: { name: { contains: params.q, mode: "insensitive" } } },
    ];
  }
  const orderBy: Prisma.InvoiceOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await prisma.$transaction([
    prisma.invoice.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: invoiceInclude,
    }),
    prisma.invoice.count({ where }),
  ]);
  return { rows, total };
}

export async function getInvoice(id: string) {
  await enforce("invoices:read");
  return prisma.invoice.findUnique({ where: { id }, include: invoiceInclude });
}

// ===========================================================================
// Stage 1 — Order (طلب). Its CONFIRMED lines are the reservation.
// ===========================================================================

export async function createOrder(input: OrderInput) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "order", "SO");
    return tx.order.create({
      data: {
        ref,
        direction: "SALE",
        status: "DRAFT",
        customerId: input.customerId,
        currency: input.currency as Currency,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId ?? null,
            description: l.description,
            quantity: dec(l.quantity),
            unitPrice: dec(l.unitPrice),
            discountPct: dec(l.discountPct),
            taxRate: dec(l.taxRate),
          })),
        },
      },
      include: orderInclude,
    });
  });
}

// Replace an order's lines/header — only while still DRAFT.
export async function updateOrder(id: string, input: OrderInput) {
  await enforce("invoices:update");
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id }, select: { status: true } });
    if (!order) throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.status !== "DRAFT") throw new InvoiceError("ORDER_NOT_DRAFT");
    await tx.orderLine.deleteMany({ where: { orderId: id } });
    return tx.order.update({
      where: { id },
      data: {
        ...(input.ref?.trim() ? { ref: input.ref.trim() } : {}),
        customerId: input.customerId,
        currency: input.currency as Currency,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId ?? null,
            description: l.description,
            quantity: dec(l.quantity),
            unitPrice: dec(l.unitPrice),
            discountPct: dec(l.discountPct),
            taxRate: dec(l.taxRate),
          })),
        },
      },
      include: orderInclude,
    });
  });
}

// DRAFT → CONFIRMED: the reservation goes live (soft; never blocks).
export async function confirmOrder(id: string) {
  await enforce("invoices:update");
  const order = await prisma.order.findUnique({ where: { id }, select: { status: true } });
  if (!order) throw new InvoiceError("ORDER_NOT_FOUND");
  if (order.status !== "DRAFT") throw new InvoiceError("ORDER_NOT_DRAFT");
  return prisma.order.update({ where: { id }, data: { status: "CONFIRMED" } });
}

// Release the reservation. Allowed from DRAFT or CONFIRMED (before delivery).
export async function cancelOrder(id: string) {
  await enforce("invoices:update");
  const order = await prisma.order.findUnique({ where: { id }, select: { status: true } });
  if (!order) throw new InvoiceError("ORDER_NOT_FOUND");
  if (order.status === "DELIVERED") throw new InvoiceError("ALREADY_DELIVERED");
  return prisma.order.update({ where: { id }, data: { status: "CANCELLED" } });
}

// ===========================================================================
// Stage 2 — Invoice (فاتورة). Raise from a CONFIRMED order, then validate it.
// ===========================================================================

// Copy a confirmed order into a DRAFT invoice (1:1). No side effects yet.
export async function createInvoiceFromOrder(orderId: string) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { lines: true, invoice: { select: { id: true } } },
    });
    if (!order) throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.status !== "CONFIRMED") throw new InvoiceError("ORDER_NOT_CONFIRMED");
    if (order.invoice) throw new InvoiceError("ALREADY_INVOICED");

    const ref = await nextRef(tx, "invoice", "SI");
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = order.lines.map((l) => {
      const amt = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate);
      subtotal = subtotal.plus(amt.lineSubtotal);
      taxTotal = taxTotal.plus(amt.lineTax);
      return {
        productId: l.productId,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discountPct: l.discountPct,
        taxRate: l.taxRate,
        ...amt,
      };
    });

    return tx.invoice.create({
      data: {
        ref,
        direction: "SALE",
        status: "DRAFT",
        orderId: order.id,
        customerId: order.customerId,
        currency: order.currency,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal.plus(taxTotal)),
        note: order.note,
        userId: user?.id ?? null,
        lines: { create: lines },
      },
      include: invoiceInclude,
    });
  });
}

// DRAFT → VALIDATED: assign the permanent number, LOCK the row, post the
// receivable to the الآجل ledger. The side-effect hinge.
export async function validateInvoice(id: string) {
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (invoice.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");

    // Recompute totals from the (frozen) lines as the source of truth.
    let subtotal = ZERO;
    let taxTotal = ZERO;
    for (const l of invoice.lines) {
      subtotal = subtotal.plus(l.lineSubtotal);
      taxTotal = taxTotal.plus(l.lineTax);
    }
    const total = money(subtotal.plus(taxTotal));
    const number = await nextInvoiceNumber(tx);

    const updated = await tx.invoice.update({
      where: { id },
      data: {
        status: "VALIDATED",
        number,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total,
        validatedAt: new Date(),
      },
    });

    // آجل leg: the whole invoice total becomes a RECEIVABLE owed by the customer.
    if (total.greaterThan(0)) {
      await postCreditEntry(tx, {
        counterpartyId: invoice.customerId,
        currency: invoice.currency,
        direction: "RECEIVABLE",
        type: "ACCRUED",
        amountDelta: total,
        sourceType: "INVOICE",
        sourceId: invoice.id,
        description: `Invoice ${number}`,
        userId: user?.id ?? null,
      });
    }
    return updated;
  });
}

// ===========================================================================
// Stage 3 — Delivery (إذن تسليم). All-at-once, split across warehouses.
// ===========================================================================

export async function deliverInvoice(input: DeliveryInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id: input.invoiceId },
      include: { lines: true, delivery: { select: { id: true } } },
    });
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (invoice.status === "DRAFT") throw new InvoiceError("INVOICE_NOT_VALIDATED");
    if (invoice.delivery) throw new InvoiceError("ALREADY_DELIVERED");

    // Required delivery per product = sum of invoiced quantities on product lines.
    const required = new Map<string, Prisma.Decimal>();
    for (const l of invoice.lines) {
      if (!l.productId) continue; // free-text/service lines aren't delivered
      required.set(l.productId, (required.get(l.productId) ?? ZERO).plus(l.quantity));
    }
    if (required.size === 0) throw new InvoiceError("NO_DELIVERABLE_LINES");

    // Sum the picks per product and check they match exactly (all-at-once).
    const picked = new Map<string, Prisma.Decimal>();
    for (const line of input.lines) {
      picked.set(line.productId, (picked.get(line.productId) ?? ZERO).plus(dec(line.quantity)));
    }
    if (picked.size !== required.size) throw new InvoiceError("DELIVERY_MISMATCH");
    for (const [productId, needQty] of required) {
      const got = picked.get(productId);
      if (!got || !got.equals(needQty)) throw new InvoiceError("DELIVERY_MISMATCH");
    }

    const ref = await nextRef(tx, "delivery", "DN");
    const delivery = await tx.delivery.create({
      data: {
        ref,
        status: "VALIDATED",
        invoiceId: invoice.id,
        deliveredAt: new Date(),
        note: input.note ?? null,
        userId: user?.id ?? null,
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId,
            warehouseId: l.warehouseId,
            invoiceLineId: l.invoiceLineId ?? null,
            quantity: dec(l.quantity),
          })),
        },
      },
    });

    // One SALE_OUT movement per pick (may throw INSUFFICIENT_STOCK → rolls back).
    for (const l of input.lines) {
      await applyMovement(tx, {
        productId: l.productId,
        warehouseId: l.warehouseId,
        type: "SALE_OUT",
        qtyDelta: dec(l.quantity).negated(),
        sourceType: "DELIVERY",
        sourceId: delivery.id,
        userId: user?.id ?? null,
      });
    }

    // The goods are gone → the reservation is released (order leaves CONFIRMED).
    if (invoice.orderId) {
      await tx.order.update({ where: { id: invoice.orderId }, data: { status: "DELIVERED" } });
    }
    return delivery;
  });
}

// ===========================================================================
// Stage 4 — Payment. One real cash-in, split across invoices it settles.
// ===========================================================================

export async function registerPayment(input: PaymentInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { currency: true },
    });
    if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");

    const valueDate = input.date ? new Date(input.date) : null;
    const total = input.allocations.reduce((s, a) => s.plus(dec(a.amount)), ZERO);

    // The cash leg: money genuinely arrived into the account.
    const cashTxn = await postTransaction(tx, {
      accountId: input.accountId,
      type: "INVOICE_PAYMENT_IN",
      amountDelta: money(total),
      counterpartyId: input.customerId,
      sourceType: "INVOICE",
      valueDate,
      description: input.note ?? null,
      userId: user?.id ?? null,
    });

    for (const alloc of input.allocations) {
      const amount = money(dec(alloc.amount));
      const invoice = await tx.invoice.findUnique({
        where: { id: alloc.invoiceId },
        select: {
          status: true,
          currency: true,
          total: true,
          paidAmount: true,
          customerId: true,
          number: true,
        },
      });
      if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
      if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID") {
        throw new InvoiceError("INVOICE_NOT_VALIDATED");
      }
      if (invoice.currency !== account.currency) throw new InvoiceError("CURRENCY_MISMATCH");

      const remaining = invoice.total.minus(invoice.paidAmount);
      if (amount.greaterThan(remaining)) throw new InvoiceError("OVER_PAYMENT");

      await tx.paymentAllocation.create({
        data: { invoiceId: alloc.invoiceId, cashTxnId: cashTxn.id, amount },
      });

      // آجل leg: settle the receivable down by the allocated amount.
      await postCreditEntry(tx, {
        counterpartyId: invoice.customerId,
        currency: invoice.currency,
        direction: "RECEIVABLE",
        type: "SETTLEMENT",
        amountDelta: amount.negated(),
        cashTxnId: cashTxn.id,
        sourceType: "INVOICE",
        sourceId: alloc.invoiceId,
        description: `Payment for ${invoice.number ?? alloc.invoiceId}`,
        userId: user?.id ?? null,
      });

      const paidAmount = money(invoice.paidAmount.plus(amount));
      await tx.invoice.update({
        where: { id: alloc.invoiceId },
        data: {
          paidAmount,
          status: paidAmount.greaterThanOrEqualTo(invoice.total) ? "PAID" : "PARTIALLY_PAID",
        },
      });
    }
    return cashTxn;
  });
}

// ===========================================================================
// VENDOR / PURCHASE side (المشتريات). The exact mirror of the customer flow on
// the same Order/Invoice tables, stamped `direction: "PURCHASE"`:
//   Purchase Order (PO)  →  Vendor Invoice (VI)  →  [Receipt — Phase 2]  →  Payment
//     no reservation         posts a PAYABLE        stock IN + cost        cash OUT
// Confirm/cancel of a PO reuse confirmOrder/cancelOrder (direction-agnostic).
// getOrder/getInvoice are reused as-is. Unlike a sales invoice, a vendor invoice is
// RECORDED not ISSUED: we never assign our own permanent `number`; the vendor's
// own invoice number lives in `vendorRef`.
// ===========================================================================

// Vendors for the PO form's party picker (mirror of listCustomerOptions).
export async function listVendorOptions() {
  await enforce("invoices:read");
  return prisma.thirdParty.findMany({
    where: { isVendor: true, status: "ACTIVE" },
    orderBy: { name: "asc" },
    select: { id: true, code: true, name: true, currency: true },
  });
}

// One page of purchasable products for the PO picker. Same row shape as the
// sellable search so the order builder is reused, but ANY active product may be
// bought (no `forSale` filter) and there is no reservation concept when buying —
// `reserved` is 0 and `available` = on-hand. The line price prefills from
// `costPrice` (the builder picks the field by mode).
export async function searchPurchasableProducts(params: {
  q?: string;
  page: number;
  pageSize?: number;
}): Promise<SellableProductPage> {
  await enforce("invoices:read");
  const pageSize = params.pageSize ?? SELLABLE_PAGE_SIZE;
  const page = Math.max(1, Math.trunc(params.page) || 1);
  const q = params.q?.trim();

  const where: Prisma.ProductWhereInput = { status: "ACTIVE" };
  if (q) {
    where.OR = [
      { label: { contains: q, mode: "insensitive" } },
      { ref: { contains: q, mode: "insensitive" } },
      { oemNumber: { contains: q, mode: "insensitive" } },
      { alternativeNumber: { contains: q, mode: "insensitive" } },
      { carName: { contains: q, mode: "insensitive" } },
      { manufacturer: { name: { contains: q, mode: "insensitive" } } },
    ];
  }

  const [products, total] = await prisma.$transaction([
    prisma.product.findMany({
      where,
      orderBy: { label: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        ref: true,
        label: true,
        unit: true,
        oemNumber: true,
        alternativeNumber: true,
        carName: true,
        retailPrice: true,
        sellPrice: true,
        costPrice: true,
        taxRate: true,
        currency: true,
        manufacturer: { select: { name: true } },
        stockLevels: { select: { quantity: true, warehouse: { select: { name: true } } } },
      },
    }),
    prisma.product.count({ where }),
  ]);

  const rows: SellableProductRow[] = products.map((p) => {
    const onHand = p.stockLevels.reduce((s, l) => s.plus(l.quantity), ZERO);
    return {
      id: p.id,
      ref: p.ref,
      label: p.label,
      unit: p.unit,
      oemNumber: p.oemNumber,
      alternativeNumber: p.alternativeNumber,
      carName: p.carName,
      manufacturer: p.manufacturer?.name ?? null,
      currency: p.currency ?? "LYD",
      retailPrice: decimalToString(p.retailPrice ?? p.sellPrice ?? ZERO),
      sellPrice: decimalToString(p.sellPrice ?? ZERO),
      costPrice: decimalToString(p.costPrice ?? ZERO),
      taxRate: decimalToString(p.taxRate ?? ZERO),
      onHand: decimalToString(onHand),
      reserved: "0",
      available: decimalToString(onHand),
      warehouses: p.stockLevels
        .filter((l) => !l.quantity.isZero())
        .map((l) => ({ name: l.warehouse.name, quantity: decimalToString(l.quantity) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      reservations: [],
    };
  });

  return { rows, total };
}

// Unpaid vendor invoices for a vendor — the pay-vendor dialog's target list
// (mirror of listUnpaidInvoices, filtered to PURCHASE).
export async function listUnpaidVendorInvoices(vendorId: string) {
  await enforce("invoices:read");
  return prisma.invoice.findMany({
    where: {
      customerId: vendorId,
      direction: "PURCHASE",
      status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
    },
    orderBy: { date: "asc" },
    select: {
      id: true,
      ref: true,
      vendorRef: true,
      currency: true,
      total: true,
      paidAmount: true,
      date: true,
    },
  });
}

// Stage 1 — Purchase Order (أمر شراء). Mirror of createOrder, PURCHASE-stamped.
export async function createPurchaseOrder(input: OrderInput) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const vendor = await tx.thirdParty.findUnique({
      where: { id: input.customerId },
      select: { isVendor: true },
    });
    if (!vendor?.isVendor) throw new InvoiceError("NOT_A_VENDOR");

    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "order", "PO");
    return tx.order.create({
      data: {
        ref,
        direction: "PURCHASE",
        status: "DRAFT",
        customerId: input.customerId,
        currency: input.currency as Currency,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId ?? null,
            description: l.description,
            quantity: dec(l.quantity),
            unitPrice: dec(l.unitPrice),
            discountPct: dec(l.discountPct),
            taxRate: dec(l.taxRate),
          })),
        },
      },
      include: orderInclude,
    });
  });
}

// Stage 2a — copy a CONFIRMED purchase order into a DRAFT vendor invoice (1:1). No
// side effects yet; the vendor's own invoice number is captured at validation.
export async function createInvoiceFromPO(orderId: string) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { lines: true, invoice: { select: { id: true } } },
    });
    if (!order) throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.direction !== "PURCHASE") throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.status !== "CONFIRMED") throw new InvoiceError("ORDER_NOT_CONFIRMED");
    if (order.invoice) throw new InvoiceError("ALREADY_INVOICED");

    const ref = await nextRef(tx, "invoice", "PB");
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = order.lines.map((l) => {
      const amt = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate);
      subtotal = subtotal.plus(amt.lineSubtotal);
      taxTotal = taxTotal.plus(amt.lineTax);
      return {
        productId: l.productId,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discountPct: l.discountPct,
        taxRate: l.taxRate,
        ...amt,
      };
    });

    return tx.invoice.create({
      data: {
        ref,
        direction: "PURCHASE",
        status: "DRAFT",
        orderId: order.id,
        customerId: order.customerId,
        currency: order.currency,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal.plus(taxTotal)),
        note: order.note,
        userId: user?.id ?? null,
        lines: { create: lines },
      },
      include: invoiceInclude,
    });
  });
}

// Stage 1b — Receipt (استلام). Receive a CONFIRMED purchase order's goods into
// warehouses. All-at-once (received qty per product must equal the ordered qty),
// split across warehouses. Writes one PURCHASE_IN movement per line and updates
// each product's `costPrice` by a MOVING WEIGHTED AVERAGE:
//
//   newCost = (qtyOnHand · oldCost + qtyReceived · purchaseCost)
//             ────────────────────────────────────────────────────
//                        qtyOnHand + qtyReceived
//
// `purchaseCost` is the PO line's net unit price (after discount, before tax).
// Receiving is allowed BEFORE the invoice arrives, so it hangs off the PO and leaves
// it CONFIRMED — the vendor invoice can still be recorded afterwards. The `receipt`
// 1:1 relation guards against receiving the same PO twice.
export async function receivePurchaseOrder(input: ReceiptInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: { lines: true, receipt: { select: { id: true } } },
    });
    if (!order || order.direction !== "PURCHASE") throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.status !== "CONFIRMED") throw new InvoiceError("ORDER_NOT_CONFIRMED");
    if (order.receipt) throw new InvoiceError("ALREADY_RECEIVED");

    // Ordered qty + net purchase amount per distinct product (free-text lines,
    // productId null, aren't received). The per-unit cost basis = net / qty.
    const ordered = new Map<string, { qty: Prisma.Decimal; net: Prisma.Decimal }>();
    for (const l of order.lines) {
      if (!l.productId) continue;
      const amt = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate);
      const cur = ordered.get(l.productId) ?? { qty: ZERO, net: ZERO };
      ordered.set(l.productId, {
        qty: cur.qty.plus(l.quantity),
        net: cur.net.plus(amt.lineSubtotal),
      });
    }
    if (ordered.size === 0) throw new InvoiceError("NO_RECEIVABLE_LINES");

    // Picks must cover every ordered product, exactly (all-at-once).
    const picked = new Map<string, Prisma.Decimal>();
    for (const line of input.lines) {
      picked.set(line.productId, (picked.get(line.productId) ?? ZERO).plus(dec(line.quantity)));
    }
    if (picked.size !== ordered.size) throw new InvoiceError("RECEIPT_MISMATCH");
    for (const [productId, o] of ordered) {
      const got = picked.get(productId);
      if (!got || !got.equals(o.qty)) throw new InvoiceError("RECEIPT_MISMATCH");
    }

    // Net purchase cost per unit, per product (rounded to money precision).
    const unitCostOf = (productId: string) => {
      const o = ordered.get(productId)!;
      return o.qty.isZero() ? ZERO : money(o.net.dividedBy(o.qty));
    };

    const ref = await nextRef(tx, "receipt", "GR");
    const receipt = await tx.receipt.create({
      data: {
        ref,
        status: "VALIDATED",
        orderId: order.id,
        receivedAt: new Date(),
        note: input.note ?? null,
        userId: user?.id ?? null,
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId,
            warehouseId: l.warehouseId,
            orderLineId: l.orderLineId ?? null,
            quantity: dec(l.quantity),
            unitCost: unitCostOf(l.productId),
          })),
        },
      },
    });

    // Moving weighted-average cost. `qtyOnHand` is the total across ALL warehouses
    // BEFORE this receipt; read it (and the old cost) up front, then update.
    const productIds = [...ordered.keys()];
    const [onHandRows, products] = await Promise.all([
      tx.stockLevel.groupBy({
        by: ["productId"],
        where: { productId: { in: productIds } },
        _sum: { quantity: true },
      }),
      tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, costPrice: true },
      }),
    ]);
    const onHandOf = new Map(onHandRows.map((r) => [r.productId, r._sum.quantity ?? ZERO]));
    const oldCostOf = new Map(products.map((p) => [p.id, p.costPrice]));

    for (const productId of productIds) {
      const recvQty = ordered.get(productId)!.qty;
      const unitCost = unitCostOf(productId);
      const qtyOnHand = onHandOf.get(productId) ?? ZERO;
      const oldCost = oldCostOf.get(productId) ?? null;
      // First-ever cost (no prior stock or no prior cost) → adopt the receipt cost.
      const denom = qtyOnHand.plus(recvQty);
      const newCost =
        qtyOnHand.lessThanOrEqualTo(0) || oldCost == null
          ? unitCost
          : money(qtyOnHand.times(oldCost).plus(recvQty.times(unitCost)).dividedBy(denom));
      await tx.product.update({ where: { id: productId }, data: { costPrice: newCost } });
    }

    // One PURCHASE_IN movement per line (source "RECEIPT"), carrying the unit cost.
    for (const l of input.lines) {
      await applyMovement(tx, {
        productId: l.productId,
        warehouseId: l.warehouseId,
        type: "PURCHASE_IN",
        qtyDelta: dec(l.quantity),
        unitCost: unitCostOf(l.productId),
        sourceType: "RECEIPT",
        sourceId: receipt.id,
        userId: user?.id ?? null,
      });
    }

    return receipt;
  });
}

// Stage 2b — DRAFT → VALIDATED. Records the vendor's invoice number, locks the
// row, and posts a PAYABLE to the الآجل ledger. The side-effect hinge (mirror of
// validateInvoice; posts PAYABLE instead of RECEIVABLE, assigns no own number).
export async function validateVendorInvoice(id: string, vendorRef: string) {
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  const ref = vendorRef.trim();
  if (!ref) throw new InvoiceError("VENDOR_REF_REQUIRED");
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (invoice.direction !== "PURCHASE") throw new InvoiceError("INVOICE_NOT_FOUND");
    if (invoice.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");

    let subtotal = ZERO;
    let taxTotal = ZERO;
    for (const l of invoice.lines) {
      subtotal = subtotal.plus(l.lineSubtotal);
      taxTotal = taxTotal.plus(l.lineTax);
    }
    const total = money(subtotal.plus(taxTotal));

    const updated = await tx.invoice.update({
      where: { id },
      data: {
        status: "VALIDATED",
        vendorRef: ref,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total,
        validatedAt: new Date(),
      },
    });

    // آجل leg: the whole invoice total becomes a PAYABLE owed to the vendor.
    if (total.greaterThan(0)) {
      await postCreditEntry(tx, {
        counterpartyId: invoice.customerId,
        currency: invoice.currency,
        direction: "PAYABLE",
        type: "ACCRUED",
        amountDelta: total,
        sourceType: "INVOICE",
        sourceId: invoice.id,
        description: `Vendor invoice ${ref}`,
        userId: user?.id ?? null,
      });
    }
    return updated;
  });
}

// Stage 4 — Pay a vendor. One real cash-OUT (INVOICE_PAYMENT_OUT), split across
// the vendor invoices it settles; each allocation settles a PAYABLE down. Mirror of
// registerPayment with the money flowing the other way.
export async function payVendor(input: PaymentInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { currency: true },
    });
    if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");

    const valueDate = input.date ? new Date(input.date) : null;
    const total = input.allocations.reduce((s, a) => s.plus(dec(a.amount)), ZERO);

    // The cash leg: money genuinely left the account (negated). Throws
    // BankError("INSUFFICIENT_FUNDS") if the account can't cover it.
    const cashTxn = await postTransaction(tx, {
      accountId: input.accountId,
      type: "INVOICE_PAYMENT_OUT",
      amountDelta: money(total).negated(),
      counterpartyId: input.customerId,
      sourceType: "INVOICE",
      valueDate,
      description: input.note ?? null,
      userId: user?.id ?? null,
    });

    for (const alloc of input.allocations) {
      const amount = money(dec(alloc.amount));
      const invoice = await tx.invoice.findUnique({
        where: { id: alloc.invoiceId },
        select: {
          status: true,
          direction: true,
          currency: true,
          total: true,
          paidAmount: true,
          customerId: true,
          ref: true,
          vendorRef: true,
        },
      });
      if (!invoice || invoice.direction !== "PURCHASE") throw new InvoiceError("INVOICE_NOT_FOUND");
      if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID") {
        throw new InvoiceError("INVOICE_NOT_VALIDATED");
      }
      if (invoice.currency !== account.currency) throw new InvoiceError("CURRENCY_MISMATCH");

      const remaining = invoice.total.minus(invoice.paidAmount);
      if (amount.greaterThan(remaining)) throw new InvoiceError("OVER_PAYMENT");

      await tx.paymentAllocation.create({
        data: { invoiceId: alloc.invoiceId, cashTxnId: cashTxn.id, amount },
      });

      // آجل leg: settle the payable down by the allocated amount.
      await postCreditEntry(tx, {
        counterpartyId: invoice.customerId,
        currency: invoice.currency,
        direction: "PAYABLE",
        type: "SETTLEMENT",
        amountDelta: amount.negated(),
        cashTxnId: cashTxn.id,
        sourceType: "INVOICE",
        sourceId: alloc.invoiceId,
        description: `Payment for ${invoice.vendorRef ?? invoice.ref}`,
        userId: user?.id ?? null,
      });

      const paidAmount = money(invoice.paidAmount.plus(amount));
      await tx.invoice.update({
        where: { id: alloc.invoiceId },
        data: {
          paidAmount,
          status: paidAmount.greaterThanOrEqualTo(invoice.total) ? "PAID" : "PARTIALLY_PAID",
        },
      });
    }
    return cashTxn;
  });
}

// ===========================================================================
// Ref generation
// ===========================================================================

function computeNextRef(prefix: string, last: string | null | undefined): string {
  const n = last ? parseInt(last.replace(/\D/g, ""), 10) || 0 : 0;
  return `${prefix}${String(n + 1).padStart(4, "0")}`;
}

async function nextRef(
  tx: Prisma.TransactionClient,
  model: "order" | "invoice" | "delivery" | "receipt",
  prefix: string,
): Promise<string> {
  const last = await (
    tx[model] as unknown as {
      findFirst: (args: {
        where: { ref: { startsWith: string } };
        orderBy: { ref: "desc" };
        select: { ref: true };
      }) => Promise<{ ref: string } | null>;
    }
  ).findFirst({
    where: { ref: { startsWith: prefix } },
    orderBy: { ref: "desc" },
    select: { ref: true },
  });
  return computeNextRef(prefix, last?.ref);
}

// Permanent, year-scoped invoice number: INV-2026-0001. The `@unique` on
// `number` is the backstop against a race inside the validation transaction.
async function nextInvoiceNumber(tx: Prisma.TransactionClient): Promise<string> {
  const prefix = `INV-${new Date().getFullYear()}-`;
  const last = await tx.invoice.findFirst({
    where: { number: { startsWith: prefix } },
    orderBy: { number: "desc" },
    select: { number: true },
  });
  const n = last?.number ? parseInt(last.number.slice(prefix.length), 10) || 0 : 0;
  return `${prefix}${String(n + 1).padStart(4, "0")}`;
}

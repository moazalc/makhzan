import "server-only";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { decimalToString } from "@/lib/format";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { postTransaction, postCreditEntry } from "@/modules/banking/service";
import { applyMovement } from "@/modules/warehouses/service";
import type { OrderInput, DeliveryInput, PaymentInput } from "./schema";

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
      | "OVER_PAYMENT",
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
  params: ListParams & { status?: "DRAFT" | "CONFIRMED" | "DELIVERED" | "CANCELLED" },
) {
  await enforce("invoices:read");
  const where: Prisma.OrderWhereInput = { direction: "SALE" };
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
  params: ListParams & { status?: Prisma.InvoiceWhereInput["status"] },
) {
  await enforce("invoices:read");
  const where: Prisma.InvoiceWhereInput = { direction: "SALE" };
  if (params.status) where.status = params.status;
  if (params.q) {
    where.OR = [
      { ref: { contains: params.q, mode: "insensitive" } },
      { number: { contains: params.q, mode: "insensitive" } },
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
// Ref generation
// ===========================================================================

function computeNextRef(prefix: string, last: string | null | undefined): string {
  const n = last ? parseInt(last.replace(/\D/g, ""), 10) || 0 : 0;
  return `${prefix}${String(n + 1).padStart(4, "0")}`;
}

async function nextRef(
  tx: Prisma.TransactionClient,
  model: "order" | "invoice" | "delivery",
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

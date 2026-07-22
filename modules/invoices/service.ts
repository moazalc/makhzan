import "server-only";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { decimalToString } from "@/lib/format";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { postTransaction, postCreditEntry } from "@/modules/banking/service";
import { applyMovement } from "@/modules/warehouses/service";
import type {
  OrderInput,
  DeliveryInput,
  PaymentInput,
  ReceiptInput,
  CreditNoteInput,
} from "./schema";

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
      | "ALREADY_RECEIVED" // nothing outstanding — the PO is fully received
      | "RECEIPT_MISMATCH" // received qty exceeds the outstanding qty for some product
      | "NO_RECEIVABLE_LINES" // the PO has no product lines to receive
      | "NOT_CREDITABLE" // the document can't be credited (draft, cancelled, or itself a credit note)
      | "NOTHING_TO_CREDIT" // every line is already fully credited
      | "NO_LINES" // backstop: every pick came through at zero quantity
      | "CREDIT_MISMATCH" // credited qty exceeds what's still creditable on some line
      | "WAREHOUSE_REQUIRED", // a returned-to-stock line must name a warehouse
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

// Which source line a physical pick fulfils, for the `invoiceLineId`/`orderLineId`
// reconciliation columns. The pickers group by PRODUCT (and `receivableOf`
// deliberately aggregates duplicate lines for the same product into one figure),
// so a pick is only attributable when that product occupies exactly ONE line.
// Where a product appears twice the link stays null rather than guessing — both
// columns are nullable precisely because the attribution can be genuinely
// ambiguous, and a wrong link is worse than none for reconciliation.
function soleLineByProduct(
  lines: { id: string; productId: string | null }[],
): Map<string, string> {
  const seen = new Map<string, string | null>();
  for (const l of lines) {
    if (!l.productId) continue;
    seen.set(l.productId, seen.has(l.productId) ? null : l.id); // second sighting → ambiguous
  }
  const out = new Map<string, string>();
  for (const [productId, lineId] of seen) if (lineId) out.set(productId, lineId);
  return out;
}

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
  ids?: string[]; // exact set, unfiltered/unpaginated — see below
}): Promise<SellableProductPage> {
  await enforce("invoices:read");
  const pageSize = params.pageSize ?? SELLABLE_PAGE_SIZE;
  const page = Math.max(1, Math.trunc(params.page) || 1);
  const q = params.q?.trim();

  // `ids` fetches an exact set for the edit screens: the products already on a
  // draft, so their rows can be rendered even when they'd never come back from a
  // search (archived since, or no longer flagged for sale). Deliberately skips
  // the status/forSale filter — the line exists whether we'd sell it again today
  // or not — and ignores paging.
  const byIds = Boolean(params.ids);
  const where: Prisma.ProductWhereInput = byIds
    ? { id: { in: params.ids } }
    : { status: "ACTIVE", forSale: true };
  if (q && !byIds) {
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
      ...(byIds ? {} : { skip: (page - 1) * pageSize, take: pageSize }),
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
    where: { customerId, type: "INVOICE", status: { in: ["VALIDATED", "PARTIALLY_PAID"] } },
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

// Every active account, for the multi-invoice payment screen. The currency isn't
// known until the party's invoices load, so the filtering happens on the client
// against `currency` here rather than in the query (see listPaymentAccounts,
// which is the pre-filtered single-invoice case).
export async function listAllPaymentAccounts() {
  await enforce("invoices:read");
  return prisma.bankAccount.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: { id: true, ref: true, name: true, currency: true },
  });
}

// Open (validated, not fully paid) documents for one party, serialized for the
// allocation screen — it runs on the client, so nothing Decimal may survive.
// `remaining` is precomputed here so the client never re-derives money.
export type OpenInvoiceRow = {
  id: string;
  ref: string;
  label: string; // our number on a sale, the vendor's own ref on a purchase
  currency: Currency;
  date: string;
  total: string;
  paid: string;
  remaining: string;
};

export async function listOpenInvoices(
  partyId: string,
  direction: "SALE" | "PURCHASE",
): Promise<OpenInvoiceRow[]> {
  await enforce("invoices:read");
  const rows = await prisma.invoice.findMany({
    where: {
      customerId: partyId,
      direction,
      // A credit note is never itself payable — it reduces what's owed on the
      // document it credits.
      type: "INVOICE",
      status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
    },
    orderBy: { date: "asc" },
    select: {
      id: true,
      ref: true,
      number: true,
      vendorRef: true,
      currency: true,
      total: true,
      paidAmount: true,
      date: true,
      creditNotes: { select: { status: true, total: true } },
    },
  });
  return rows
    .map((r) => {
      const credited = creditedTotal(r.creditNotes);
      return {
        id: r.id,
        ref: r.ref,
        label: (direction === "PURCHASE" ? r.vendorRef : r.number) ?? r.ref,
        currency: r.currency,
        date: r.date.toISOString(),
        total: decimalToString(r.total),
        paid: decimalToString(r.paidAmount),
        // What's genuinely still collectable: credit notes come off the top.
        remaining: decimalToString(money(r.total.minus(r.paidAmount).minus(credited))),
      };
    })
    .filter((r) => Number(r.remaining) > 0);
}

const orderInclude = {
  customer: { select: { id: true, code: true, name: true } },
  lines: true,
  invoice: { select: { id: true, ref: true, number: true, status: true } },
  receipts: {
    select: { id: true, ref: true, receivedAt: true, status: true },
    orderBy: { createdAt: "asc" },
  },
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
  // Credit notes raised against this document, and (when this row IS one) the
  // document it credits — both sides of the link, so a detail page can render
  // whichever it turns out to be.
  creditNotes: {
    select: { id: true, ref: true, number: true, status: true, total: true, date: true },
    orderBy: { createdAt: "asc" },
  },
  credits: { select: { id: true, ref: true, number: true, vendorRef: true } },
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

// Everything the printable document needs in one read: the invoice with its
// lines, the counterparty's full postal identity (the list `customer` select is
// deliberately thin), and the company profile for the letterhead. Read directly
// rather than through the organization module so one page render is one round of
// queries and printing never depends on `organization:read`.
export async function getInvoiceForPrint(id: string) {
  await enforce("invoices:read");
  const [invoice, org] = await Promise.all([
    prisma.invoice.findUnique({
      where: { id },
      include: {
        lines: true,
        delivery: { select: { ref: true, deliveredAt: true } },
        customer: {
          select: {
            code: true,
            name: true,
            email: true,
            phone: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
            country: true,
          },
        },
      },
    }),
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);
  return invoice ? { invoice, org } : null;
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

// Replace an order's lines/header — only while still DRAFT. Lines are wiped and
// re-created rather than diffed: nothing downstream points at an OrderLine while
// the order is still a draft (reservations are derived from CONFIRMED lines, and
// receipts/invoices don't exist yet), so identity is worth nothing here and a
// wholesale replace is the one version that can't drift from what was submitted.
// `direction` is checked so the sale screen can't be pointed at a PO by id.
async function replaceOrder(id: string, input: OrderInput, direction: "SALE" | "PURCHASE") {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id },
      select: { status: true, direction: true },
    });
    if (!order || order.direction !== direction) throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.status !== "DRAFT") throw new InvoiceError("ORDER_NOT_DRAFT");
    if (direction === "PURCHASE") {
      const vendor = await tx.thirdParty.findUnique({
        where: { id: input.customerId },
        select: { isVendor: true },
      });
      if (!vendor?.isVendor) throw new InvoiceError("NOT_A_VENDOR");
    }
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

export async function updateOrder(id: string, input: OrderInput) {
  await enforce("invoices:update");
  return replaceOrder(id, input, "SALE");
}

export async function updatePurchaseOrder(id: string, input: OrderInput) {
  await enforce("invoices:update");
  return replaceOrder(id, input, "PURCHASE");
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

// Replace a DRAFT invoice's lines/header. Same wholesale-replace reasoning as
// `replaceOrder`, with one addition: an invoice line carries FROZEN amounts, so
// the totals are recomputed here exactly the way `createInvoiceFromOrder` froze
// them — a draft invoice that has been edited must be indistinguishable from one
// raised fresh. Deliberately does NOT touch `orderId`: the invoice stays attached
// to the order it came from even after its lines diverge, because that link is
// the audit trail, not a claim that the two still match.
async function replaceInvoice(id: string, input: OrderInput, direction: "SALE" | "PURCHASE") {
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id },
      select: { status: true, direction: true, type: true },
    });
    if (!invoice || invoice.direction !== direction) throw new InvoiceError("INVOICE_NOT_FOUND");
    // Credit notes are edited through their own builder, against the creditable
    // remainder — this screen would let one drift past what it credits.
    if (invoice.type !== "INVOICE") throw new InvoiceError("NOT_CREDITABLE");
    if (invoice.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");
    if (direction === "PURCHASE") {
      const vendor = await tx.thirdParty.findUnique({
        where: { id: input.customerId },
        select: { isVendor: true },
      });
      if (!vendor?.isVendor) throw new InvoiceError("NOT_A_VENDOR");
    }

    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = input.lines.map((l) => {
      const amt = lineAmounts(
        dec(l.quantity),
        dec(l.unitPrice),
        dec(l.discountPct),
        dec(l.taxRate),
      );
      subtotal = subtotal.plus(amt.lineSubtotal);
      taxTotal = taxTotal.plus(amt.lineTax);
      return {
        productId: l.productId ?? null,
        description: l.description,
        quantity: dec(l.quantity),
        unitPrice: dec(l.unitPrice),
        discountPct: dec(l.discountPct),
        taxRate: dec(l.taxRate),
        ...amt,
      };
    });

    await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
    return tx.invoice.update({
      where: { id },
      data: {
        customerId: input.customerId,
        currency: input.currency as Currency,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal.plus(taxTotal)),
        lines: { create: lines },
      },
      include: invoiceInclude,
    });
  });
}

export async function updateInvoice(id: string, input: OrderInput) {
  await enforce("invoices:update");
  return replaceInvoice(id, input, "SALE");
}

export async function updateVendorInvoice(id: string, input: OrderInput) {
  await enforce("invoices:update");
  return replaceInvoice(id, input, "PURCHASE");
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

    // The picker only knows products, so the invoice line each pick fulfils is
    // resolved here (a caller-supplied id still wins).
    const sourceLine = soleLineByProduct(invoice.lines);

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
            invoiceLineId: l.invoiceLineId ?? sourceLine.get(l.productId) ?? null,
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
          creditNotes: { select: { status: true, total: true } },
        },
      });
      if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
      if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID") {
        throw new InvoiceError("INVOICE_NOT_VALIDATED");
      }
      if (invoice.currency !== account.currency) throw new InvoiceError("CURRENCY_MISMATCH");

      // Credit notes reduce what's collectable, so they cap the payment too.
      const credited = creditedTotal(invoice.creditNotes);
      const remaining = invoice.total.minus(invoice.paidAmount).minus(credited);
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
  ids?: string[]; // exact set for the edit screens — see searchSellableProducts
}): Promise<SellableProductPage> {
  await enforce("invoices:read");
  const pageSize = params.pageSize ?? SELLABLE_PAGE_SIZE;
  const page = Math.max(1, Math.trunc(params.page) || 1);
  const q = params.q?.trim();

  const byIds = Boolean(params.ids);
  const where: Prisma.ProductWhereInput = byIds
    ? { id: { in: params.ids } }
    : { status: "ACTIVE" };
  if (q && !byIds) {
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
      ...(byIds ? {} : { skip: (page - 1) * pageSize, take: pageSize }),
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
      type: "INVOICE",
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

// What a purchase order still owes, per product. This is the single definition of
// "received": ordered qty minus everything VALIDATED receipts have already brought
// in. Nothing is stored — no flag, no PO status change — so a short-shipped order
// simply keeps a positive `remaining` until someone receives the rest.
// `unitCost` is the PO's net unit price (after discount, before tax), the figure
// fed to the weighted-average cost update; it's identical for every instalment.
type Receivable = {
  ordered: Prisma.Decimal;
  received: Prisma.Decimal;
  remaining: Prisma.Decimal;
  unitCost: Prisma.Decimal;
};

// Exported for unit testing — it is pure, and it is the definition the whole
// partial-receipt flow rests on. Not intended for use outside this module.
export function receivableOf(
  lines: { productId: string | null; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; discountPct: Prisma.Decimal; taxRate: Prisma.Decimal }[],
  receipts: { lines: { productId: string; quantity: Prisma.Decimal }[] }[],
): Map<string, Receivable> {
  const ordered = new Map<string, { qty: Prisma.Decimal; net: Prisma.Decimal }>();
  for (const l of lines) {
    if (!l.productId) continue;
    const amt = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate);
    const cur = ordered.get(l.productId) ?? { qty: ZERO, net: ZERO };
    ordered.set(l.productId, {
      qty: cur.qty.plus(l.quantity),
      net: cur.net.plus(amt.lineSubtotal),
    });
  }

  const received = new Map<string, Prisma.Decimal>();
  for (const r of receipts) {
    for (const l of r.lines) {
      received.set(l.productId, (received.get(l.productId) ?? ZERO).plus(l.quantity));
    }
  }

  const out = new Map<string, Receivable>();
  for (const [productId, o] of ordered) {
    const got = received.get(productId) ?? ZERO;
    out.set(productId, {
      ordered: o.qty,
      received: got,
      // clamped: an over-receipt can't exist through the service, but a hand-edited
      // row shouldn't produce a negative outstanding that reads as "owed back".
      remaining: Prisma.Decimal.max(o.qty.minus(got), ZERO),
      unitCost: o.qty.isZero() ? ZERO : money(o.net.dividedBy(o.qty)),
    });
  }
  return out;
}

// Per-product receiving progress for a purchase order, serialized for the UI
// (Decimals → strings, so nothing Decimal crosses the RSC boundary). Drives both
// the receive screen's outstanding column and the PO detail progress badge.
export type ReceivableRow = {
  productId: string;
  label: string;
  ordered: string;
  received: string;
  remaining: string;
};

export async function getOrderReceivables(orderId: string): Promise<ReceivableRow[]> {
  await enforce("invoices:read");
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true, receipts: { where: { status: "VALIDATED" }, include: { lines: true } } },
  });
  if (!order) return [];
  // First line mentioning a product supplies its label (the OrderLine snapshot).
  const labelOf = new Map<string, string>();
  for (const l of order.lines) {
    if (l.productId && !labelOf.has(l.productId)) labelOf.set(l.productId, l.description);
  }
  return [...receivableOf(order.lines, order.receipts)].map(([productId, r]) => ({
    productId,
    label: labelOf.get(productId) ?? productId,
    ordered: r.ordered.toString(),
    received: r.received.toString(),
    remaining: r.remaining.toString(),
  }));
}

// Stage 1b — Receipt (استلام). Receive a CONFIRMED purchase order's goods into
// warehouses. Partial: each instalment may cover any subset of what's still
// outstanding, split across warehouses. Writes one PURCHASE_IN movement per line and updates
// each product's `costPrice` by a MOVING WEIGHTED AVERAGE:
//
//   newCost = (qtyOnHand · oldCost + qtyReceived · purchaseCost)
//             ────────────────────────────────────────────────────
//                        qtyOnHand + qtyReceived
//
// `purchaseCost` is the PO line's net unit price (after discount, before tax).
// Receiving is allowed BEFORE the invoice arrives, so it hangs off the PO and leaves
// it CONFIRMED — the vendor invoice can still be recorded afterwards. Over-receipt
// is what's guarded against now (see `receivableOf`), not a second receipt.
export async function receivePurchaseOrder(input: ReceiptInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: { lines: true, receipts: { where: { status: "VALIDATED" }, include: { lines: true } } },
    });
    if (!order || order.direction !== "PURCHASE") throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.status !== "CONFIRMED") throw new InvoiceError("ORDER_NOT_CONFIRMED");

    // Ordered / already-received / outstanding per product. Free-text lines
    // (productId null) aren't received. The per-unit cost basis = net / qty.
    const outstanding = receivableOf(order.lines, order.receipts);
    if (outstanding.size === 0) throw new InvoiceError("NO_RECEIVABLE_LINES");
    // Nothing left on any product → the PO is done (there is no "received" flag;
    // completion is derived, so this is the only place it's asserted).
    if ([...outstanding.values()].every((o) => o.remaining.lessThanOrEqualTo(0)))
      throw new InvoiceError("ALREADY_RECEIVED");

    // Picks may cover any subset of the outstanding products (partial receipt),
    // but may never exceed what's still owed, nor name a product not on the PO.
    const picked = new Map<string, Prisma.Decimal>();
    for (const line of input.lines) {
      picked.set(line.productId, (picked.get(line.productId) ?? ZERO).plus(dec(line.quantity)));
    }
    for (const [productId, got] of picked) {
      const o = outstanding.get(productId);
      if (!o || got.greaterThan(o.remaining)) throw new InvoiceError("RECEIPT_MISMATCH");
    }

    // Net purchase cost per unit, per product (rounded to money precision).
    const unitCostOf = (productId: string) => outstanding.get(productId)!.unitCost;
    // Same attribution as on the delivery side — the picker groups by product,
    // so the PO line is resolved here rather than guessed on the client.
    const sourceLine = soleLineByProduct(order.lines);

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
            orderLineId: l.orderLineId ?? sourceLine.get(l.productId) ?? null,
            quantity: dec(l.quantity),
            unitCost: unitCostOf(l.productId),
          })),
        },
      },
    });

    // Moving weighted-average cost. `qtyOnHand` is the total across ALL warehouses
    // BEFORE this receipt; read it (and the old cost) up front, then update. Only
    // the products on THIS receipt are re-costed, by the qty THIS receipt brings in
    // — a later instalment blends again against the stock this one just added.
    const productIds = [...picked.keys()];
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
      const recvQty = picked.get(productId)!;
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
          creditNotes: { select: { status: true, total: true } },
        },
      });
      if (!invoice || invoice.direction !== "PURCHASE") throw new InvoiceError("INVOICE_NOT_FOUND");
      if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID") {
        throw new InvoiceError("INVOICE_NOT_VALIDATED");
      }
      if (invoice.currency !== account.currency) throw new InvoiceError("CURRENCY_MISMATCH");

      // A vendor credit note reduces what we owe, so it caps the payment too.
      const credited = creditedTotal(invoice.creditNotes);
      const remaining = invoice.total.minus(invoice.paidAmount).minus(credited);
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
// Credit notes (إشعار دائن / "avoir") — the reversal path, both directions.
//
// A credit note IS an Invoice row (`type: CREDIT_NOTE`) pointing at the document
// it credits, so it inherits lines, totals, numbering, printing and the DRAFT →
// VALIDATED hinge for free. Its amounts are stored POSITIVE; the sign of the
// effect comes from the type.
//
// How much of an invoice is still creditable is DERIVED per ORIGINAL LINE —
// the same choice made for partial receipts, and for the same reason: many
// credit notes may hang off one invoice as a return arrives in stages, and a
// stored "credited" flag would be one more thing to keep true.
//
// Validating one does two things:
//   • آجل leg — reduces the counterparty's balance (RECEIVABLE on a SALE credit
//     note, PAYABLE on a PURCHASE one). No cash moves; a later payment simply
//     settles the reduced balance.
//   • stock leg — ONLY when `returnToStock`, since a credit note is just as
//     often a money-only correction (overcharge, post-hoc discount, or goods
//     returned damaged and scrapped).
// ===========================================================================

// Per-line credit progress. Keyed by the ORIGINAL invoice line id, which is what
// makes this exact where a product-keyed tally would not be: a product may sit on
// two lines at different prices, and free-text lines have no product at all.
type Creditable = {
  invoiced: Prisma.Decimal;
  credited: Prisma.Decimal;
  remaining: Prisma.Decimal;
};

export function creditableOf(
  lines: { id: string; quantity: Prisma.Decimal }[],
  creditNotes: { lines: { creditsLineId: string | null; quantity: Prisma.Decimal }[] }[],
): Map<string, Creditable> {
  const credited = new Map<string, Prisma.Decimal>();
  for (const cn of creditNotes) {
    for (const l of cn.lines) {
      if (!l.creditsLineId) continue;
      credited.set(l.creditsLineId, (credited.get(l.creditsLineId) ?? ZERO).plus(l.quantity));
    }
  }

  const out = new Map<string, Creditable>();
  for (const l of lines) {
    const got = credited.get(l.id) ?? ZERO;
    out.set(l.id, {
      invoiced: l.quantity,
      credited: got,
      // Clamped for the same reason `receivableOf` clamps: a hand-edited row
      // shouldn't surface a negative that reads as "owed back".
      remaining: Prisma.Decimal.max(l.quantity.minus(got), ZERO),
    });
  }
  return out;
}

// Sum of every VALIDATED credit note against an invoice — the amount that has
// come off what's owed. Derived, never stored.
export function creditedTotal(creditNotes: { status: string; total: Prisma.Decimal }[]) {
  return creditNotes
    .filter((c) => c.status === "VALIDATED")
    .reduce((s, c) => s.plus(c.total), ZERO);
}

export type CreditableRow = {
  lineId: string;
  productId: string | null;
  description: string;
  unitPrice: string;
  discountPct: string;
  taxRate: string;
  invoiced: string;
  credited: string;
  remaining: string;
};

// Per-line creditable quantities for the credit-note builder, serialized.
export async function getInvoiceCreditables(invoiceId: string): Promise<CreditableRow[]> {
  await enforce("invoices:read");
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: {
      lines: true,
      creditNotes: { where: { status: "VALIDATED" }, include: { lines: true } },
    },
  });
  if (!invoice) return [];
  const progress = creditableOf(invoice.lines, invoice.creditNotes);
  return invoice.lines.map((l) => {
    const p = progress.get(l.id)!;
    return {
      lineId: l.id,
      productId: l.productId,
      description: l.description,
      unitPrice: decimalToString(l.unitPrice),
      discountPct: decimalToString(l.discountPct),
      taxRate: decimalToString(l.taxRate),
      invoiced: decimalToString(p.invoiced),
      credited: decimalToString(p.credited),
      remaining: decimalToString(p.remaining),
    };
  });
}

// Build a DRAFT credit note against a validated invoice. No side effects yet —
// the ledger and stock legs fire at validation, mirroring the invoice flow.
export async function createCreditNote(input: CreditNoteInput) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id: input.invoiceId },
      include: {
        lines: true,
        creditNotes: { where: { status: "VALIDATED" }, include: { lines: true } },
      },
    });
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
    // A draft has posted nothing to reverse, a cancelled document is already
    // void, and crediting a credit note is a loop with no meaning.
    if (invoice.type !== "INVOICE") throw new InvoiceError("NOT_CREDITABLE");
    if (invoice.status === "DRAFT" || invoice.status === "CANCELLED") {
      throw new InvoiceError("NOT_CREDITABLE");
    }

    const progress = creditableOf(invoice.lines, invoice.creditNotes);
    if ([...progress.values()].every((p) => p.remaining.lessThanOrEqualTo(0))) {
      throw new InvoiceError("NOTHING_TO_CREDIT");
    }

    const lineById = new Map(invoice.lines.map((l) => [l.id, l]));
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = input.lines
      .filter((p) => dec(p.quantity).greaterThan(0))
      .map((pick) => {
        const src = lineById.get(pick.invoiceLineId);
        // Naming a line that isn't on this invoice, or crediting more of it than
        // is left, are the same class of mistake as an over-receipt.
        if (!src) throw new InvoiceError("CREDIT_MISMATCH");
        const qty = dec(pick.quantity);
        if (qty.greaterThan(progress.get(src.id)!.remaining)) {
          throw new InvoiceError("CREDIT_MISMATCH");
        }
        // Goods can only go back on a shelf if they're a catalog product; a
        // free-text line has nothing to restock.
        if (input.returnToStock && src.productId && !pick.warehouseId) {
          throw new InvoiceError("WAREHOUSE_REQUIRED");
        }

        // Price, discount and tax are copied from the original line, never
        // re-entered — a credit must reverse at the rate actually charged.
        const amt = lineAmounts(qty, src.unitPrice, src.discountPct, src.taxRate);
        subtotal = subtotal.plus(amt.lineSubtotal);
        taxTotal = taxTotal.plus(amt.lineTax);
        return {
          creditsLineId: src.id,
          warehouseId: input.returnToStock ? pick.warehouseId ?? null : null,
          productId: src.productId,
          description: src.description,
          quantity: qty,
          unitPrice: src.unitPrice,
          discountPct: src.discountPct,
          taxRate: src.taxRate,
          ...amt,
        };
      });
    if (lines.length === 0) throw new InvoiceError("NO_LINES");

    const isSale = invoice.direction === "SALE";
    const ref = await nextRef(tx, "invoice", isSale ? "CN" : "VC");

    return tx.invoice.create({
      data: {
        ref,
        direction: invoice.direction,
        type: "CREDIT_NOTE",
        status: "DRAFT",
        creditsInvoiceId: invoice.id,
        returnToStock: input.returnToStock,
        customerId: invoice.customerId,
        currency: invoice.currency,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal.plus(taxTotal)),
        note: input.note ?? null,
        userId: user?.id ?? null,
        lines: { create: lines },
      },
      include: invoiceInclude,
    });
  });
}

// DRAFT → VALIDATED for a credit note. The side-effect hinge: reverses the
// balance and, if the goods came back, moves the stock.
export async function validateCreditNote(id: string) {
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const note = await tx.invoice.findUnique({ where: { id }, include: { lines: true } });
    if (!note) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (note.type !== "CREDIT_NOTE") throw new InvoiceError("NOT_CREDITABLE");
    if (note.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");

    let subtotal = ZERO;
    let taxTotal = ZERO;
    for (const l of note.lines) {
      subtotal = subtotal.plus(l.lineSubtotal);
      taxTotal = taxTotal.plus(l.lineTax);
    }
    const total = money(subtotal.plus(taxTotal));
    const isSale = note.direction === "SALE";
    // Own sequence, SALE only — a purchase credit note is the VENDOR's document,
    // recorded not issued, exactly like a vendor bill.
    const number = isSale ? await nextInvoiceNumber(tx, "CN") : null;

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

    // آجل leg: the balance comes DOWN by the credited amount. ADJUSTMENT, not
    // SETTLEMENT — no cash was involved, which is what SETTLEMENT records.
    // NOTE: postCreditEntry refuses to drive a balance below zero, so crediting
    // an already-settled invoice throws OVER_SETTLEMENT. That is the honest
    // consequence of offset-only credit notes: with nothing left owing there is
    // nothing to offset, and handing money back would need a cash refund.
    if (total.greaterThan(0)) {
      await postCreditEntry(tx, {
        counterpartyId: note.customerId,
        currency: note.currency,
        direction: isSale ? "RECEIVABLE" : "PAYABLE",
        type: "ADJUSTMENT",
        amountDelta: total.negated(),
        sourceType: "CREDIT_NOTE",
        sourceId: note.id,
        description: `Credit note ${number ?? note.ref}`,
        userId: user?.id ?? null,
      });
    }

    // Stock leg: a sale return comes back IN, a purchase return goes back OUT
    // (which can fail on INSUFFICIENT_STOCK and roll the whole thing back).
    if (note.returnToStock) {
      for (const l of note.lines) {
        if (!l.productId || !l.warehouseId) continue; // free-text lines hold no stock
        await applyMovement(tx, {
          productId: l.productId,
          warehouseId: l.warehouseId,
          type: isSale ? "SALE_RETURN_IN" : "PURCHASE_RETURN_OUT",
          qtyDelta: isSale ? l.quantity : l.quantity.negated(),
          sourceType: "CREDIT_NOTE",
          sourceId: note.id,
          userId: user?.id ?? null,
        });
      }
    }
    return updated;
  });
}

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
  totalValue: string;
};

function receiptValue(lines: ReceiptRow["lines"]): Prisma.Decimal {
  return lines.reduce((sum, l) => sum.plus(l.quantity.times(l.unitCost)), ZERO);
}

export async function listReceipts(params: ListParams) {
  await enforce("invoices:read");
  const where: Prisma.ReceiptWhereInput = {};
  if (params.q) {
    where.OR = [
      { ref: { contains: params.q, mode: "insensitive" } },
      { order: { ref: { contains: params.q, mode: "insensitive" } } },
      { order: { customer: { name: { contains: params.q, mode: "insensitive" } } } },
    ];
  }
  const orderBy: Prisma.ReceiptOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [raw, total] = await prisma.$transaction([
    prisma.receipt.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: receiptInclude,
    }),
    prisma.receipt.count({ where }),
  ]);
  const rows: ReceiptListRow[] = raw.map((r) => ({
    ...r,
    itemCount: r.lines.length,
    totalQty: r.lines.reduce((s, l) => s.plus(l.quantity), ZERO).toString(),
    totalValue: money(receiptValue(r.lines)).toString(),
  }));
  return { rows, total };
}

// Names for the loose product/warehouse ids on a stock document's lines.
async function resolveLabels(productIds: string[], warehouseIds: string[]) {
  const [products, warehouses] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: [...new Set(productIds)] } },
      select: { id: true, ref: true, label: true },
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

// One line of a stock document, fully denormalized for display.
export type StockDocLine = {
  id: string;
  productId: string;
  productRef: string;
  description: string;
  warehouseId: string;
  warehouse: string;
  quantity: string;
  unitCost: string | null; // receipts only — a delivery moves no money
};

export type ReceiptDetail = {
  id: string;
  ref: string;
  status: "DRAFT" | "VALIDATED";
  receivedAt: Date | null;
  createdAt: Date;
  note: string | null;
  currency: Currency;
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
    currency: receipt.order.currency,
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
      unitCost: l.unitCost.toString(),
    })),
    totalValue: money(receiptValue(receipt.lines)).toString(),
  };
}

// --- Printable stock documents ----------------------------------------------

// The postal identity of a counterparty — the list selects are deliberately thin,
// so the printable reads pull the full block.
const partySelect = {
  code: true,
  name: true,
  email: true,
  phone: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  state: true,
  postalCode: true,
  country: true,
} satisfies Prisma.ThirdPartySelect;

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
  lines: Omit<StockDocLine, "unitCost">[];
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
      description: l.description,
      warehouseId: l.warehouseId,
      warehouse: l.warehouse,
      quantity: l.quantity,
    })),
  };
  return { doc, org };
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

// Permanent, year-scoped document number: INV-2026-0001, or CN-2026-0001 for a
// credit note (its own sequence — a credit note must never consume an invoice
// number). The `@unique` on `number` is the backstop against a race inside the
// validation transaction.
async function nextInvoiceNumber(
  tx: Prisma.TransactionClient,
  series = "INV",
): Promise<string> {
  const prefix = `${series}-${new Date().getFullYear()}-`;
  const last = await tx.invoice.findFirst({
    where: { number: { startsWith: prefix } },
    orderBy: { number: "desc" },
    select: { number: true },
  });
  const n = last?.number ? parseInt(last.number.slice(prefix.length), 10) || 0 : 0;
  return `${prefix}${String(n + 1).padStart(4, "0")}`;
}

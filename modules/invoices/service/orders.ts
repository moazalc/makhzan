import "server-only";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { lockRows } from "@/lib/lock";
import { nextRef } from "@/lib/sequence";
import { getCurrentUser } from "@/lib/rbac/session";
import type { OrderInput } from "../schema";
import { contains, searchWhere } from "@/lib/search";
import { receivableOf } from "./purchases";
import { InvoiceError, ZERO, dec, documentRates, lineAmounts, money, orderInclude } from "./shared";


/**
 * Named customers buy in the main currency (Phase 1c, Decision 9). A sale order
 * may be in it, or keep the currency an existing draft already has. The sale actions ask
 * this; the service stays general so older documents keep working.
 */
export function saleCurrencyAllowed(next: Currency, current: Currency | null, main: Currency): boolean {
  return next === main || next === current;
}

export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;
// The list row adds a computed item count and grand total (as a string, so no
// Decimal has to cross the RSC boundary and be re-summed on the client).
export type OrderListRow = OrderRow & {
  itemCount: number;
  total: string;
  /** Purchase orders only: how much of what was ordered has come in. */
  receiving?: ReceivingState;
};

/** How far a purchase order's goods have come in — derived, never stored. */
export type ReceivingState = "none" | "partial" | "full";

export function receivingStateOf(rows: { received: { toString(): string }; remaining: { toString(): string } }[]): ReceivingState {
  if (!rows.some((r) => Number(r.received.toString()) > 0)) return "none";
  return rows.some((r) => Number(r.remaining.toString()) > 0) ? "partial" : "full";
}

function orderTotal(lines: OrderRow["lines"], docDiscountPct: Prisma.Decimal): Prisma.Decimal {
  return lines.reduce(
    (sum, l) =>
      sum.plus(
        lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate, docDiscountPct).lineTotal,
      ),
    ZERO,
  );
}

export const ORDER_VIEWS = ["drafts", "toInvoice", "invoiced", "cancelled"] as const;
export type OrderView = (typeof ORDER_VIEWS)[number];

/**
 * The order list's chips. "To invoice" is the dashboard's rule: confirmed, and
 * no invoice raised from it yet — the stock is held and nothing has been billed.
 */
function orderViewWhere(view: OrderView): Prisma.OrderWhereInput {
  switch (view) {
    case "drafts":
      return { status: "DRAFT" };
    case "toInvoice":
      return { status: "CONFIRMED", invoice: null };
    case "invoiced":
      return { invoice: { isNot: null } };
    case "cancelled":
      return { status: "CANCELLED" };
  }
}

/** How many orders each chip would show. */
export async function countOrderViews(params: {
  direction?: "SALE" | "PURCHASE";
  customerId?: string;
}): Promise<Record<OrderView, number>> {
  await enforce("invoices:read");
  const base: Prisma.OrderWhereInput = {
    direction: params.direction ?? "SALE",
    ...(params.customerId && { customerId: params.customerId }),
  };
  const counts = await Promise.all(
    ORDER_VIEWS.map((view) => prisma.order.count({ where: { ...base, ...orderViewWhere(view) } })),
  );
  return Object.fromEntries(ORDER_VIEWS.map((v, i) => [v, counts[i]])) as Record<OrderView, number>;
}

/**
 * The purchase order list's chips, in the order a PO moves: a draft to send,
 * a confirmed order waiting for the vendor's bill, goods still to come in.
 * Receiving needs a validated bill, so "to bill" comes before "to receive".
 */
export const PURCHASE_ORDER_VIEWS = ["drafts", "toBill", "toReceive", "cancelled"] as const;
export type PurchaseOrderView = (typeof PURCHASE_ORDER_VIEWS)[number];

/**
 * Confirmed purchase orders with something still to come in: for some product,
 * more ordered than validated receipts have brought. The same definition as
 * `receivableOf`, in SQL, so the chip can filter and count in the database.
 */
export async function ordersToReceive(customerId?: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT o.id
    FROM "Order" o
    WHERE o.direction = 'PURCHASE'
      AND o.status = 'CONFIRMED'
      AND (${customerId ?? null}::text IS NULL OR o."customerId" = ${customerId ?? null})
      AND EXISTS (
        SELECT 1
        FROM (
          SELECT ol."productId", SUM(ol.quantity) AS q
          FROM "OrderLine" ol
          WHERE ol."orderId" = o.id AND ol."productId" IS NOT NULL
          GROUP BY ol."productId"
        ) ord
        WHERE ord.q > COALESCE((
          SELECT SUM(rl.quantity)
          FROM "ReceiptLine" rl
          JOIN "Receipt" r ON r.id = rl."receiptId"
          WHERE r."orderId" = o.id AND r.status = 'VALIDATED' AND rl."productId" = ord."productId"
        ), 0)
      )
  `;
  return rows.map((r) => r.id);
}

async function purchaseOrderViewWhere(
  view: PurchaseOrderView,
  customerId?: string,
): Promise<Prisma.OrderWhereInput> {
  switch (view) {
    case "drafts":
      return { status: "DRAFT" };
    case "toBill":
      return { status: "CONFIRMED", invoice: null };
    case "toReceive":
      return { id: { in: await ordersToReceive(customerId) } };
    case "cancelled":
      return { status: "CANCELLED" };
  }
}

/** How many purchase orders each chip would show. */
export async function countPurchaseOrderViews(params: {
  customerId?: string;
}): Promise<Record<PurchaseOrderView, number>> {
  await enforce("invoices:read");
  const base: Prisma.OrderWhereInput = {
    direction: "PURCHASE",
    ...(params.customerId && { customerId: params.customerId }),
  };
  const counts = await Promise.all(
    PURCHASE_ORDER_VIEWS.map(async (view) =>
      prisma.order.count({ where: { ...base, ...(await purchaseOrderViewWhere(view, params.customerId)) } }),
    ),
  );
  return Object.fromEntries(PURCHASE_ORDER_VIEWS.map((v, i) => [v, counts[i]])) as Record<
    PurchaseOrderView,
    number
  >;
}

export async function listOrders(
  params: ListParams & {
    status?: ("DRAFT" | "CONFIRMED" | "DELIVERED" | "CANCELLED")[];
    direction?: "SALE" | "PURCHASE";
    dateFrom?: Date;
    dateTo?: Date;
    customerId?: string;
    /** A chip on the list — see `orderViewWhere`. Narrows on top of `status`. */
    view?: OrderView;
    /** The purchase list's chip — see `purchaseOrderViewWhere`. */
    purchaseView?: PurchaseOrderView;
  },
) {
  await enforce("invoices:read");
  const direction = params.direction ?? "SALE";
  const where: Prisma.OrderWhereInput = { direction };
  if (params.status?.length) where.status = { in: params.status };
  if (params.customerId) where.customerId = params.customerId;
  if (params.view) Object.assign(where, orderViewWhere(params.view));
  if (params.purchaseView) {
    Object.assign(where, await purchaseOrderViewWhere(params.purchaseView, params.customerId));
  }
  if (params.dateFrom || params.dateTo) {
    where.date = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { customer: { name: contains(t) } },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.OrderOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [raw, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: orderInclude,
    }),
    prisma.order.count({ where }),
  ]);
  // A purchase order's row says how much of it has come in. One query for the
  // page's receipts, then the same `receivableOf` the PO page uses.
  const receipts =
    direction === "PURCHASE" && raw.length
      ? await prisma.receipt.findMany({
          where: { orderId: { in: raw.map((o) => o.id) }, status: "VALIDATED" },
          select: { orderId: true, lines: { select: { productId: true, quantity: true } } },
        })
      : [];
  const rows: OrderListRow[] = raw.map((o) => ({
    ...o,
    itemCount: o.lines.length,
    total: money(orderTotal(o.lines, o.discountPct)).toString(),
    ...(direction === "PURCHASE" && {
      receiving: receivingStateOf([
        ...receivableOf(
          o.lines,
          receipts.filter((r) => r.orderId === o.id),
          o.discountPct,
        ).values(),
      ]),
    }),
  }));
  return { rows, total };
}

export async function getOrder(id: string) {
  await enforce("invoices:read");
  const order = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!order) return null;
  // Each line's product identity, as the invoice detail stitches it: a line
  // stores only a description, and a part is found by its ref or alt number.
  const ids = [...new Set(order.lines.map((l) => l.productId).filter((v): v is string => !!v))];
  const products = ids.length
    ? await prisma.product.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          ref: true,
          alternativeNumber: true,
          oemNumber: true,
          carName: true,
          manufacturer: { select: { name: true } },
          unit: true,
          // Moving-average cost, USD — the order page's potential profit.
          costPriceMain: true,
        },
      })
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  return {
    ...order,
    lines: order.lines.map((l) => ({
      ...l,
      product: l.productId ? (byId.get(l.productId) ?? null) : null,
    })),
  };
}

export type OrderDetail = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

// ===========================================================================
// Stage 1 — Order (طلب). Its CONFIRMED lines are the reservation.
// ===========================================================================

export async function createOrder(input: OrderInput) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  const date = input.date ? new Date(input.date) : new Date();
  const frozen = await documentRates(
    input.currency as Currency,
    date,
    input.perMain,
  );
  return prisma.$transaction(async (tx) => {
    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "order.sale");
    return tx.order.create({
      data: {
        ref,
        direction: "SALE",
        status: "DRAFT",
        customerId: input.customerId,
        currency: input.currency as Currency,
        ...frozen,
        shownCurrency: input.shown?.currency ?? null,
        shownRate: input.shown ? dec(input.shown.rate) : null,
        discountPct: dec(input.discountPct),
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
  const date = input.date ? new Date(input.date) : new Date();
  const previous = await prisma.order.findUnique({
    where: { id },
    select: { rateToMain: true, rateId: true },
  });
  const frozen = await documentRates(
    input.currency as Currency,
    date,
    input.perMain,
    previous,
  );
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
        // Re-frozen on every draft edit: changing the currency (or the date)
        // must change the rate with it, or the draft would carry a rate for a
        // currency it is no longer denominated in.
        ...frozen,
        shownCurrency: input.shown?.currency ?? null,
        shownRate: input.shown ? dec(input.shown.rate) : null,
        discountPct: dec(input.discountPct),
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

/** The order, held until the transaction ends so its status can't move under us. */
async function heldOrder(tx: Prisma.TransactionClient, id: string) {
  await lockRows(tx, "Order", id);
  const order = await tx.order.findUnique({ where: { id }, select: { status: true, invoice: { select: { id: true } } } });
  if (!order) throw new InvoiceError("ORDER_NOT_FOUND");
  return order;
}

// DRAFT → CONFIRMED: the reservation goes live (soft; never blocks). Asking
// twice is asking once.
export async function confirmOrder(id: string) {
  await enforce("invoices:update");
  return prisma.$transaction(async (tx) => {
    const order = await heldOrder(tx, id);
    if (order.status !== "DRAFT" && order.status !== "CONFIRMED") throw new InvoiceError("ORDER_NOT_DRAFT");
    return tx.order.update({ where: { id }, data: { status: "CONFIRMED" } });
  });
}

// Release the reservation. Allowed until the invoice is issued: from then on the
// money is owed, and a cancelled purchase could never be received. A draft
// invoice goes with its order.
export async function cancelOrder(id: string) {
  await enforce("invoices:update");
  return prisma.$transaction(async (tx) => {
    const order = await heldOrder(tx, id);
    if (order.status === "DELIVERED") throw new InvoiceError("ALREADY_DELIVERED");
    if (order.invoice) {
      await lockRows(tx, "Invoice", order.invoice.id);
      const { count } = await tx.invoice.updateMany({
        where: { id: order.invoice.id, status: { in: ["DRAFT", "CANCELLED"] } },
        data: { status: "CANCELLED" },
      });
      if (count === 0) throw new InvoiceError("ORDER_INVOICE_ISSUED");
    }
    return tx.order.update({ where: { id }, data: { status: "CANCELLED" } });
  });
}

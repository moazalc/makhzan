import "server-only";
import { Prisma, type Currency, type OrderStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { decimalToString } from "@/lib/format";
import { enforce } from "@/lib/rbac/enforce";
import { getSettings } from "@/modules/settings/service";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import { ordersToReceive } from "./orders";
import { DAY_MS, ZERO, lineAmounts, partySelect } from "./shared";
import { type PrintProductMarkings, productMarkings, resolveLabels } from "./stock-docs";


// ===========================================================================
// Ref generation
// ===========================================================================

// ---------------------------------------------------------------------------
// Dashboard aggregates.
// ---------------------------------------------------------------------------

/**
 * Open invoices (validated, not fully paid), split by direction and grouped by
 * currency: count, outstanding (`invoiceRemaining`) and how many are past due.
 * Credit notes are excluded; money never crosses currency. This is a document
 * lens (which invoices to collect/pay), distinct from the الآجل ledger total.
 */
/**
 * Open receivables and payables, per currency, AGED.
 *
 * Two things this fixes as of the 2026-08-18 dashboard rework:
 *
 * 1. **`overdueInvoiceAlertDays` is now read.** It was a setting an admin could
 *    configure that no code anywhere consumed: "overdue" was hardcoded to
 *    `dueDate < now`, so an invoice one hour past its due date was already
 *    shouting. The setting exists precisely because a day or two of slack is
 *    normal in this trade.
 * 2. **Aging buckets.** "You are owed 40,000" is not actionable; "31,000 of it
 *    is more than 60 days old" is the number that decides who gets a phone call
 *    this morning. Bucketed by how far past the due date each invoice is, in
 *    the currency it was raised in — these are POSITIONS (spec §3.5.9) and are
 *    never summed across currencies.
 *
 * An invoice with no due date can never be overdue and always lands in
 * `current`: no date was agreed, so no date has passed.
 */
export type AgingBuckets = {
  /** Not yet due, or inside the grace period. */
  current: Prisma.Decimal;
  /** Past due by 1–30 days beyond the grace period, then 31–60, then 60+. */
  d30: Prisma.Decimal;
  d60: Prisma.Decimal;
  d90: Prisma.Decimal;
};

export type OpenInvoiceBucket = {
  currency: Currency;
  count: number;
  outstanding: Prisma.Decimal;
  /** How many are past due by more than `overdueInvoiceAlertDays`. */
  overdue: number;
  overdueAmount: Prisma.Decimal;
  aging: AgingBuckets;
};

export async function getOpenInvoiceSummary() {
  await enforce("invoices:read");
  const settings = await getSettings();
  // The single moment "late" is measured from, computed once so every invoice
  // in this pass is judged against the same instant.
  const cutoff = new Date(Date.now() - settings.overdueInvoiceAlertDays * DAY_MS);
  const rows = await prisma.invoice.findMany({
    where: {
      type: "INVOICE",
      status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
    },
    select: {
      direction: true,
      currency: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      dueDate: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });

  const zero = () => new Prisma.Decimal(0);
  const sale = new Map<Currency, OpenInvoiceBucket>();
  const purchase = new Map<Currency, OpenInvoiceBucket>();

  for (const r of rows) {
    const balance = invoiceRemaining(r);
    // Returned beyond what was owed: the party is in credit, not in debt.
    if (balance.lessThanOrEqualTo(0)) continue;
    const map = r.direction === "SALE" ? sale : purchase;
    const b =
      map.get(r.currency) ??
      {
        currency: r.currency,
        count: 0,
        outstanding: zero(),
        overdue: 0,
        overdueAmount: zero(),
        aging: { current: zero(), d30: zero(), d60: zero(), d90: zero() },
      };

    b.count += 1;
    b.outstanding = b.outstanding.plus(balance);

    // ONE predicate, shared with `listOverdueInvoices` below: an invoice is
    // late iff its due date is before the cutoff. Deriving the flag from a
    // rounded day count instead would put the two out of step for most of a
    // day — the strip would say nothing is overdue while the chase list
    // underneath it listed a customer.
    const daysLate = r.dueDate
      ? Math.floor((cutoff.getTime() - r.dueDate.getTime()) / DAY_MS)
      : -1;

    if (!r.dueDate || r.dueDate >= cutoff) b.aging.current = b.aging.current.plus(balance);
    else {
      b.overdue += 1;
      b.overdueAmount = b.overdueAmount.plus(balance);
      if (daysLate < 30) b.aging.d30 = b.aging.d30.plus(balance);
      else if (daysLate < 60) b.aging.d60 = b.aging.d60.plus(balance);
      else b.aging.d90 = b.aging.d90.plus(balance);
    }

    map.set(r.currency, b);
  }

  const list = (m: Map<Currency, OpenInvoiceBucket>) =>
    [...m.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  return { sale: list(sale), purchase: list(purchase), graceDays: settings.overdueInvoiceAlertDays };
}

/**
 * The invoices somebody has to chase TODAY, oldest debt first.
 *
 * The aging summary says how bad it is; this says whose name to dial. Sale side
 * only by default — a purchase invoice we owe is a payment run, not a phone
 * call, and mixing the two in one list makes neither actionable.
 */
export async function listOverdueInvoices(
  direction: "SALE" | "PURCHASE" = "SALE",
  take = 6,
) {
  await enforce("invoices:read");
  const settings = await getSettings();
  const cutoff = new Date(Date.now() - settings.overdueInvoiceAlertDays * DAY_MS);

  const rows = await prisma.invoice.findMany({
    where: {
      type: "INVOICE",
      direction,
      status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
      dueDate: { lt: cutoff },
    },
    orderBy: { dueDate: "asc" },
    take,
    select: {
      id: true,
      ref: true,
      number: true,
      currency: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      dueDate: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
      customer: { select: { id: true, name: true, displayName: true } },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    ref: r.number ?? r.ref,
    currency: r.currency,
    balance: decimalToString(invoiceRemaining(r)),
    dueDate: r.dueDate,
    daysLate: r.dueDate
      ? Math.floor((Date.now() - r.dueDate.getTime()) / DAY_MS)
      : 0,
    party: r.customer.displayName ?? r.customer.name,
    partyId: r.customer.id,
  }));
}

/**
 * Orders committed but not yet moved: sale orders whose goods are promised (and
 * whose lines are holding stock in reservation) and purchase orders whose goods
 * are still in transit.
 *
 * On a sale CONFIRMED is exactly that state: DRAFT reserves nothing and
 * DELIVERED is terminal. A purchase order stays CONFIRMED after its goods
 * arrive, so there it is the same comparison of ordered against received as the
 * order list's "to receive" chip.
 */
async function openOrderWhere(): Promise<Prisma.OrderWhereInput> {
  return {
    OR: [
      { direction: "SALE", status: "CONFIRMED" },
      { direction: "PURCHASE", id: { in: await ordersToReceive() } },
    ],
  };
}

export async function getOpenOrderSummary() {
  await enforce("invoices:read");
  const rows = await prisma.order.groupBy({
    by: ["direction"],
    where: await openOrderWhere(),
    _count: { _all: true },
    _min: { date: true },
  });

  const side = (direction: "SALE" | "PURCHASE") => {
    const row = rows.find((r) => r.direction === direction);
    return {
      count: row?._count._all ?? 0,
      /** The oldest one still open — an order sitting for weeks is the story. */
      oldest: row?._min.date ?? null,
    };
  };
  return { sale: side("SALE"), purchase: side("PURCHASE") };
}

/**
 * The open orders themselves, oldest first — the rows behind
 * `getOpenOrderSummary`'s counts, for the dashboard's work list. Oldest first
 * because an order that has sat for three weeks is the one somebody has to
 * chase, and it is the same predicate so the list and the count can
 * never disagree about what "open" means.
 */
export async function listOpenOrders(take = 10) {
  await enforce("invoices:read");
  const rows = await prisma.order.findMany({
    where: await openOrderWhere(),
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    take,
    select: {
      id: true,
      ref: true,
      direction: true,
      date: true,
      customer: { select: { id: true, name: true, displayName: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    direction: r.direction,
    date: r.date,
    daysWaiting: Math.max(0, Math.floor((Date.now() - r.date.getTime()) / DAY_MS)),
    party: r.customer.displayName ?? r.customer.name,
    partyId: r.customer.id,
  }));
}

/**
 * One party's latest documents — invoices (both directions, credit notes
 * included) and orders — for the party page's timeline. Newest first; the page
 * merges them with the party's cash movements, which live in banking.
 */
export async function listPartyDocuments(partyId: string, take = 8) {
  await enforce("invoices:read");
  const [invoices, orders] = await Promise.all([
    prisma.invoice.findMany({
      where: { customerId: partyId, status: { not: "DRAFT" } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take,
      select: {
        id: true,
        ref: true,
        number: true,
        vendorRef: true,
        type: true,
        direction: true,
        status: true,
        currency: true,
        total: true,
        totalMain: true,
        creditOpened: true,
        refundedAmount: true,
        date: true,
      },
    }),
    prisma.order.findMany({
      where: { customerId: partyId, status: { not: "DRAFT" } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take,
      select: { id: true, ref: true, direction: true, status: true, currency: true, date: true },
    }),
  ]);
  return { invoices, orders };
}

/** Date of this party's most recent validated invoice in one direction — "last order". */
export async function getLastPartyInvoiceDate(partyId: string, direction: "SALE" | "PURCHASE") {
  await enforce("invoices:read");
  const row = await prisma.invoice.findFirst({
    where: {
      customerId: partyId,
      direction,
      type: "INVOICE",
      status: { in: ["VALIDATED", "PARTIALLY_PAID", "PAID"] },
    },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  return row?.date ?? null;
}

/** The most recently validated invoices (both directions) for the activity feed. */
export async function listRecentInvoices(take = 6) {
  await enforce("invoices:read");
  return prisma.invoice.findMany({
    where: { status: { not: "DRAFT" } },
    orderBy: [{ validatedAt: "desc" }, { createdAt: "desc" }],
    take,
    select: {
      id: true,
      ref: true,
      number: true,
      type: true,
      direction: true,
      status: true,
      currency: true,
      total: true,
      totalMain: true,
      creditOpened: true,
      refundedAmount: true,
      date: true,
      customer: { select: { id: true, name: true, displayName: true } },
    },
  });
}

// --- Printable purchase order ------------------------------------------------

// The PO is the one document here whose totals are not stored anywhere: an
// Order has lines and a document discount, and every figure below it is
// computed. So the printable read computes them ONCE, with `lineAmounts` — the
// same function that costs a receipt and prices an invoice — rather than
// letting a component re-derive them and drift.
export type PrintableOrder = {
  ref: string;
  status: OrderStatus;
  currency: Currency;
  date: Date;
  note: string | null;
  discountPct: string;
  party: Prisma.ThirdPartyGetPayload<{ select: typeof partySelect }>;
  lines: ({
    id: string;
    productRef: string | null;
    description: string;
    quantity: string;
    unitPrice: string;
    discountPct: string;
    taxRate: string;
    lineTotal: string;
  } & PrintProductMarkings)[];
  grossBeforeDiscount: string;
  subtotal: string;
  taxTotal: string;
  total: string;
};

export async function getOrderForPrint(id: string) {
  await enforce("invoices:read");
  const [order, org] = await Promise.all([
    prisma.order.findUnique({
      where: { id },
      include: { lines: true, customer: { select: partySelect } },
    }),
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);
  if (!order) return null;

  // Product refs are a loose snapshot id, so they are resolved rather than
  // joined — same discipline as the stock documents.
  const labels = await resolveLabels(
    order.lines.map((l) => l.productId).filter((v): v is string => Boolean(v)),
    [],
  );

  let subtotal = ZERO;
  let taxTotal = ZERO;
  let gross = ZERO;
  const lines = order.lines.map((l) => {
    const amounts = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate, order.discountPct);
    subtotal = subtotal.plus(amounts.lineSubtotal);
    taxTotal = taxTotal.plus(amounts.lineTax);
    // What the lines came to BEFORE the whole-document discount, so the
    // concession can be shown rather than silently folded into every line.
    gross = gross.plus(
      lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate).lineSubtotal,
    );
    return {
      id: l.id,
      productRef: l.productId ? labels.product.get(l.productId)?.ref ?? null : null,
      ...productMarkings(l.productId ? labels.product.get(l.productId) : undefined),
      description: l.description,
      quantity: l.quantity.toString(),
      unitPrice: l.unitPrice.toString(),
      discountPct: l.discountPct.toString(),
      taxRate: l.taxRate.toString(),
      lineTotal: amounts.lineTotal.toString(),
    };
  });

  const doc: PrintableOrder = {
    ref: order.ref,
    status: order.status,
    currency: order.currency,
    date: order.date,
    note: order.note,
    discountPct: order.discountPct.toString(),
    party: order.customer,
    lines,
    grossBeforeDiscount: gross.toString(),
    subtotal: subtotal.toString(),
    taxTotal: taxTotal.toString(),
    total: subtotal.plus(taxTotal).toString(),
  };
  return { doc, org, direction: order.direction };
}

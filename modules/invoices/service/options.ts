import "server-only";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { decimalToString } from "@/lib/format";
import { enforce } from "@/lib/rbac/enforce";
import { dailyRates, todaysBankRate } from "@/lib/fx";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import {
  getAvailabilityFor,
  NO_AVAILABILITY,
  type ProductReservation,
} from "@/modules/products/availability";
import { contains, searchWhere } from "@/lib/search";
import { SELLABLE_PAGE_SIZE, ZERO, money } from "./shared";


// ===========================================================================
// Availability — the number the order form shows. On-hand comes from the stock
// ledger; "reserved" is derived on the fly from lines of orders still CONFIRMED
// (no reservation table). available = on-hand − reserved.
// ===========================================================================

export async function getProductAvailability(productId: string) {
  await enforce("invoices:read");
  const [onHandAgg, reservedAgg] = await Promise.all([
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
    // The counter's customer is not offered here. Picking it on an ordinary
    // order is a dead end — validation refuses it — and an option that can only
    // fail three screens later is worse than no option at all. Counter sales
    // are raised on their own screen, which needs no party picker.
    where: { isCustomer: true, status: "ACTIVE", isWalkIn: false },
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

// One reserved chunk on a product: a confirmed order that has it spoken for, so
// the availability tooltip can name the customer and order holding the stock.
// Defined next to the arithmetic that produces it, and re-exported here because
// the picker types below (and their client components) are its main readers.
export type { ProductReservation };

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
  /**
   * Moving-average cost, in BASE currency. The PO picker converts it into the
   * document's currency at the document's own rate before it reaches a line —
   * pasting a dinar cost into a USD unit-price field is precisely the mistake
   * Phase 3.5 exists to prevent, and a missing rate shows as "—" rather than
   * quietly converting at 1.
   */
  costPriceBase: string;
  taxRate: string;
  onHand: string;
  reserved: string;
  available: string; // on-hand − reserved
  // Per-warehouse breakdown. Carries the ID as well as the name because the
  // counter screen sells off ONE named shelf and has to answer "is there enough
  // HERE" — a question the company-wide `available` above cannot answer.
  warehouses: { id: string; name: string; quantity: string }[];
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
  const search = byIds
    ? null
    : searchWhere(q, (t) => [
        { label: contains(t) },
        { labelEn: contains(t) },
        { ref: contains(t) },
        { oemNumber: contains(t) },
        { alternativeNumber: contains(t) },
        { barcode: contains(t) },
        { carName: contains(t) },
        { manufacturer: { name: contains(t) } },
        { manufacturer: { nameEn: contains(t) } },
      ]);
  if (search) where.AND = search.AND;

  const [products, total] = await Promise.all([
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
        costPriceBase: true,
        taxRate: true,
        currency: true,
        manufacturer: { select: { name: true } },
      },
    }),
    prisma.product.count({ where }),
  ]);

  // On-hand, reserved and the per-warehouse breakdown for just this page —
  // one shared helper so the picker and the products list cannot drift on what
  // "available" means (modules/products/availability.ts).
  const availability = await getAvailabilityFor(products.map((p) => p.id));

  const rows: SellableProductRow[] = products.map((p) => {
    const stock = availability.get(p.id) ?? NO_AVAILABILITY;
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
      costPriceBase: decimalToString(p.costPriceBase ?? ZERO),
      taxRate: decimalToString(p.taxRate ?? ZERO),
      onHand: stock.onHand,
      reserved: stock.reserved,
      available: stock.available,
      warehouses: stock.warehouses,
      reservations: stock.reservations,
    };
  });

  return { rows, total };
}

// ---------------------------------------------------------------------------
// Price history — what this party was last charged (or last charged us) for a
// given product. Purely informational: it feeds a tooltip on the order
// builders' price cells so nobody has to remember, or go digging, mid-quote.
// ---------------------------------------------------------------------------

export type PriceHistoryEntry = {
  invoiceId: string;
  /** What to print: the permanent number, the vendor's own ref, else our ref. */
  label: string;
  date: string; // ISO
  /** The DOCUMENT's currency. Never converted — see the note on `unitPrice`. */
  currency: string;
  quantity: string;
  /**
   * The price actually paid per unit: `lineSubtotal / quantity`, so both the
   * line's own discount and the document-wide one are already in it (the doc
   * discount is folded into line nets — see the Order.discountPct note).
   * Quoted in `currency` as sold. Converting into today's document currency
   * would re-rate a frozen historical price and misreport what was charged.
   */
  unitPrice: string;
  /** The pre-discount figure, so the tooltip can show "72 (was 100)". */
  listPrice: string;
  discounted: boolean;
};

/**
 * The last `limit` (default 3) trades of each product with one party, newest
 * first, keyed by product id. Products with no history are simply absent.
 *
 * `type: "INVOICE"` is load-bearing: a credit note carries lines at the same
 * prices as a reversal, and counting one would read as a second sale that never
 * happened. Drafts are out for the same reason — a price nobody validated was
 * never agreed.
 */
export async function getPartyPriceHistory(params: {
  partyId: string;
  productIds: string[];
  direction: "SALE" | "PURCHASE";
  limit?: number;
}): Promise<Record<string, PriceHistoryEntry[]>> {
  await enforce("invoices:read");
  const limit = params.limit ?? 3;
  const productIds = [...new Set(params.productIds)];
  if (!params.partyId || productIds.length === 0) return {};

  const lines = await prisma.invoiceLine.findMany({
    where: {
      productId: { in: productIds },
      creditsLineId: null, // belt-and-braces: credit-note lines, already excluded by type
      invoice: {
        customerId: params.partyId,
        direction: params.direction,
        type: "INVOICE",
        status: { in: ["VALIDATED", "PARTIALLY_PAID", "PAID"] },
      },
    },
    orderBy: [{ invoice: { date: "desc" } }, { invoice: { createdAt: "desc" } }],
    select: {
      productId: true,
      quantity: true,
      unitPrice: true,
      lineSubtotal: true,
      discountPct: true,
      invoice: {
        select: {
          id: true,
          ref: true,
          number: true,
          vendorRef: true,
          currency: true,
          date: true,
          discountPct: true,
        },
      },
    },
  });

  const out: Record<string, PriceHistoryEntry[]> = {};
  for (const l of lines) {
    if (!l.productId) continue;
    const rows = (out[l.productId] ??= []);
    if (rows.length >= limit) continue; // already have this product's newest few
    // A zero-quantity line can't state a per-unit price; fall back to the typed
    // one rather than dividing by zero.
    const effective = l.quantity.isZero() ? money(l.unitPrice) : money(l.lineSubtotal.dividedBy(l.quantity));
    rows.push({
      invoiceId: l.invoice.id,
      label: l.invoice.number ?? l.invoice.vendorRef ?? l.invoice.ref,
      date: l.invoice.date.toISOString(),
      currency: l.invoice.currency,
      quantity: decimalToString(l.quantity),
      unitPrice: decimalToString(effective),
      listPrice: decimalToString(l.unitPrice),
      // Read off the STORED percentages, not by comparing the two money figures:
      // `lineSubtotal` is already rounded to the cent, so on a fractional
      // quantity the derived per-unit price can differ from the list price by a
      // rounding crumb and flag an undiscounted line as discounted.
      discounted: !l.discountPct.isZero() || !l.invoice.discountPct.isZero(),
    });
  }
  return out;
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
      lateDiscount: true,
      date: true,
    },
  });
}

// Warehouses + per-(product,warehouse) stock for the delivery picker. Only the
// invoice's product ids are needed; zero rows are still returned as the warehouse
// list so the user can see every option.
export async function listWarehouseStockForProducts(productIds: string[]) {
  await enforce("invoices:read");
  const [warehouses, levels] = await Promise.all([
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
  // Deliberately NOT filtered to `currency` since Phase 3.5: a USD invoice is
  // payable from a dinar account, and hiding the account someone actually pays
  // from was the UI half of the hard block that §3.5.7 removed. The argument is
  // kept so the caller can order the matching accounts first — the common case
  // still lands at the top of the list.
  const accounts = await prisma.bankAccount.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: { id: true, ref: true, name: true, currency: true, color: true, type: true },
  });
  return [
    ...accounts.filter((a) => a.currency === currency),
    ...accounts.filter((a) => a.currency !== currency),
  ];
}

/**
 * Today's rate for every currency, keyed by code — what a form needs to prefill
 * a rate field and to derive a cross rate between two non-base currencies.
 * Null where no rate is on file, which the field surfaces rather than hides.
 */
export async function listDailyRates(): Promise<Record<string, string | null>> {
  await enforce("invoices:read");
  return dailyRates();
}

/**
 * Today's USD bank rate (مصرف), or null when none is entered today — what the
 * payment forms show a transfer at, and why they disable it when missing.
 */
export async function listDailyBankRate(): Promise<string | null> {
  await enforce("invoices:read");
  return decimalToString(await todaysBankRate()) || null;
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
    select: { id: true, ref: true, name: true, currency: true, color: true, type: true },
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
  /** ISO, or null when no due date was agreed — such an invoice is never late. */
  dueDate: string | null;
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
      lateDiscount: true,
      date: true,
      dueDate: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });
  return rows
    .map((r) => {
      return {
        id: r.id,
        ref: r.ref,
        label: (direction === "PURCHASE" ? r.vendorRef : r.number) ?? r.ref,
        currency: r.currency,
        date: r.date.toISOString(),
        dueDate: r.dueDate?.toISOString() ?? null,
        total: decimalToString(r.total),
        paid: decimalToString(r.paidAmount),
        // What's genuinely still collectable: credit notes come off the top.
        remaining: decimalToString(money(invoiceRemaining(r))),
      };
    })
    .filter((r) => Number(r.remaining) > 0);
}

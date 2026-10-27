import "server-only";
import { Prisma, type Currency, type OrderStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { decimalToString } from "@/lib/format";
import { enforce } from "@/lib/rbac/enforce";
import { nextRef } from "@/lib/sequence";
import {
  FxError,
  MEASURE_CURRENCY,
  dailyRates,
  getBaseCurrency,
  rateOn,
  rateRowOn,
  resolveRate,
  toBase,
} from "@/lib/fx";
import {
  creditedTotal,
  discountShareOf,
  invoiceRemaining,
  settledStatus,
} from "@/lib/invoice-remaining";
import { getCurrentUser } from "@/lib/rbac/session";
import { getSettings } from "@/modules/settings/service";
import { postTransaction, postCreditEntry, oppositeDirection } from "@/modules/banking/service";
import { applyMovement } from "@/modules/warehouses/service";
import {
  getAvailabilityFor,
  NO_AVAILABILITY,
  type ProductReservation,
} from "@/modules/products/availability";
import { ensureWalkInParty } from "@/modules/third-parties/service";
import type { ReturnMoneyStatus } from "./credit-note-status";
import { deleteAttachmentsFor, removeStoredFiles } from "@/modules/attachments/service";
import type {
  CounterRefundInput,
  CounterSaleInput,
  OrderInput,
  DeliveryInput,
  PaymentInput,
  ReceiptInput,
  CreditNoteInput,
  DiscountInput,
  ReturnInput,
  RefundInput,
  LandedCostInput,
  LandedCostPaymentInput,
} from "./schema";
import {
  ARABIC_DIGITS_FROM,
  ARABIC_DIGITS_TO,
  MIN_PHONE_DIGITS,
  contains,
  phoneSearchTerms,
  searchWhere,
} from "@/lib/search";

// Domain error with a short CODE the action layer maps to a localized message,
// mirroring warehouses' StockError and banking's BankError.
export class InvoiceError extends Error {
  constructor(
    public readonly code:
      | "ORDER_NOT_FOUND"
      | "DUE_BEFORE_DATE"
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
      | "OVER_DISCOUNT" // a late discount larger than what is still open
      | "NOT_DISCOUNTABLE" // not an issued, unsettled sale invoice
      | "DISCOUNT_NOT_FOUND"
      | "DISCOUNT_ALREADY_UNDONE"
      | "DISCOUNT_USED_BY_RETURN" // a later return already gave part of it back
      | "NOT_A_VENDOR" // the picked third party isn't flagged isVendor
      | "WALK_IN_REQUIRES_PAYMENT" // the counter's customer may not be left owing
      | "NOT_WALK_IN" // a counter sale was aimed at a real account
      | "PAYMENT_MISMATCH" // the cash tendered isn't the invoice total
      | "VENDOR_REF_REQUIRED" // a vendor invoice must carry the vendor's own invoice number
      | "ALREADY_RECEIVED" // nothing outstanding — the PO is fully received
      | "RECEIPT_MISMATCH" // received qty exceeds the outstanding qty for some product
      | "NO_RECEIVABLE_LINES" // the PO has no product lines to receive
      | "RECEIPT_NEEDS_INVOICE" // goods can't land before the vendor invoice is validated
      | "NOT_CREDITABLE" // the document can't be credited (draft, cancelled, or itself a credit note)
      | "NOTHING_TO_CREDIT" // every line is already fully credited
      | "NOT_REFUNDABLE" // not a validated SALE credit note, or no customer credit is owed
      | "OVER_REFUND" // refund exceeds the customer credit this note left owing
      | "REFUND_BEFORE_SETTLEMENT" // dated before the note, or before the cash it reverses
      | "RETURN_BEFORE_INVOICE" // a return dated before the invoice it returns
      | "RETURN_IN_FUTURE" // a return dated after today
      | "NO_LINES" // backstop: every pick came through at zero quantity
      | "CREDIT_MISMATCH" // credited qty exceeds what's still creditable on some line
      | "WAREHOUSE_REQUIRED" // a returned-to-stock line must name a warehouse
      | "LANDED_COST_NOT_FOUND"
      | "LANDED_COST_LINE_NOT_FOUND" // a settlement named a cost that isn't on this document
      | "LANDED_COST_LOCKED" // goods already received — the multiplier is baked into stock
      | "LANDED_COST_PAID" // cash has moved against it; it can no longer be edited or deleted
      | "DUPLICATE_LINE" // one submission settled the same cost twice
      | "VENDOR_REQUIRED" // "the vendor paid it" needs a vendor on the invoice
      | "RATE_REQUIRED" // a cross-currency amount arrived without an exchange rate
      | "MIXED_CURRENCIES", // one payment tried to settle invoices in different currencies
    /**
     * One piece of context the message needs to be actionable — currently the
     * earliest date a refund may carry. Without it REFUND_BEFORE_SETTLEMENT
     * could only say a date was too early, never WHICH date it had to beat,
     * which is unanswerable when the blocking payment is on another document.
     */
    public readonly detail?: string,
  ) {
    super(code);
    this.name = "InvoiceError";
  }
}

export const ORDER_SORTABLE = ["ref", "date", "createdAt"] as const;
export const INVOICE_SORTABLE = ["ref", "number", "total", "date", "createdAt"] as const;
export const LANDED_COST_SORTABLE = ["ref", "total", "date", "createdAt"] as const;
// The product's own invoice history (product detail → Invoices tab). Sorts by
// line figures as well as the document date, because "what did we ever sell
// this at" is a question about the line, not the invoice.
export const PRODUCT_INVOICE_SORTABLE = [
  "date",
  "quantity",
  "unitPrice",
  "lineTotal",
] as const;

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);
const HUNDRED = new Prisma.Decimal(100);
const dec = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2);

// --- Phase 3.5 money helpers -------------------------------------------------

/**
 * The rates to FREEZE on a new document. A user-supplied rate wins (a rate is
 * negotiated per deal, not looked up), otherwise the rate in force is taken
 * from the ExchangeRate table. `NO_RATE` is thrown rather than defaulting to 1,
 * so a document in a currency with no rate on file cannot be saved with a
 * silently wrong base total — which is the whole failure mode Phase 3.5 ended.
 *
 * Also returns which table row the rate came from (`rateId`) and the dollar
 * rate at the same moment (`usdRate`, on every document, LYD ones included).
 * A supplied rate is linked only when it IS the table's number — the form sends
 * the prefilled rate back — so a hand-typed rate never shows up in a
 * correction's list. `previous` keeps a draft's link across an edit that left
 * its rate alone.
 */
async function documentRates(
  currency: Currency,
  date: Date,
  supplied?: string | null,
  previous?: { exchangeRate: Prisma.Decimal; rateId: string | null } | null,
) {
  const base = await getBaseCurrency();
  const row = await rateRowOn(currency, date);
  let exchangeRate: Prisma.Decimal;
  let rateId: string | null = null;
  if (supplied) {
    exchangeRate = resolveRate(currency, base, supplied);
    if (row?.id && row.rate.equals(exchangeRate)) rateId = row.id;
    else if (previous?.rateId && previous.exchangeRate.equals(exchangeRate)) {
      rateId = previous.rateId;
    }
  } else {
    if (!row) throw new FxError("NO_RATE", currency);
    exchangeRate = row.rate;
    rateId = row.id;
  }

  if (currency === MEASURE_CURRENCY) {
    return { exchangeRate, rateId, usdRate: exchangeRate, usdRateId: rateId };
  }
  // A measurement, so a missing dollar rate leaves it empty rather than
  // refusing the sale.
  const usd = await rateRowOn(MEASURE_CURRENCY, date);
  return { exchangeRate, rateId, usdRate: usd?.rate ?? null, usdRateId: usd?.id ?? null };
}

/**
 * The two rates a payment runs on, resolved once for the whole document.
 *
 * Every allocation in one payment must share a currency — one real cash-in
 * cannot settle a USD invoice and an LYD invoice at a single rate, and pretending
 * otherwise would silently mis-state one of them. The UI already groups the
 * picker by currency, so this is a guard, not a restriction.
 */
async function paymentRates(
  tx: Prisma.TransactionClient,
  args: {
    allocations: { invoiceId: string }[];
    accountCurrency: Currency;
    suppliedRate?: string | null;
    on: Date;
  },
) {
  const invoices = await tx.invoice.findMany({
    where: { id: { in: args.allocations.map((a) => a.invoiceId) } },
    select: { currency: true },
  });
  const currencies = new Set(invoices.map((i) => i.currency));
  if (currencies.size > 1) throw new InvoiceError("MIXED_CURRENCIES");
  const invoiceCurrency = [...currencies][0] ?? args.accountCurrency;

  return {
    invoiceCurrency,
    // The negotiated leg: what the invoice's currency bought in the account's.
    invoiceToAccount: resolveRate(invoiceCurrency, args.accountCurrency, args.suppliedRate),
    // The measurement leg: what the account's currency is worth in base today.
    accountToBase: await rateOn(args.accountCurrency, args.on, tx),
  };
}

/**
 * The FX arithmetic of one payment (spec §3.5.7).
 *
 * Three currencies can be in play: the invoice's (what is owed), the account's
 * (what actually leaves or arrives), and base (what it is all measured in). The
 * base value of a payment is the base value of the CASH THAT MOVED —
 * `amount × invoiceToAccount × accountToBase` — not a fresh look-up of the
 * invoice's currency, so the ledger row and the allocation can never disagree.
 *
 * `fxGainLossBase` is the difference between what the obligation was booked at
 * (the invoice's frozen rate) and what the settlement was actually worth. For a
 * receivable, receiving more base than booked is a gain; for a payable, paying
 * more base than booked is a loss. Signed, so + is always a gain to us.
 */
function paymentFx(args: {
  amount: Prisma.Decimal;
  /** Rate from the invoice's currency into the account's. 1 when they match. */
  invoiceToAccount: Prisma.Decimal;
  /** Rate from the account's currency into base. 1 when the account is base. */
  accountToBase: Prisma.Decimal;
  /** The rate the obligation was booked at — the invoice's frozen rate. */
  invoiceToBase: Prisma.Decimal;
  direction: "SALE" | "PURCHASE";
}) {
  const cash = money(args.amount.times(args.invoiceToAccount));
  const amountBase = toBase(cash, args.accountToBase);
  const bookedBase = toBase(args.amount, args.invoiceToBase);
  const delta = amountBase.minus(bookedBase);
  return {
    cash,
    amountBase,
    // The effective invoice→base rate this settlement happened at, frozen on the
    // allocation so the row explains its own base figure.
    exchangeRate: args.invoiceToAccount.times(args.accountToBase),
    fxGainLossBase: args.direction === "SALE" ? delta : delta.negated(),
  };
}

/** The frozen base totals that accompany a document's own-currency totals. */
function baseTotals(subtotal: Prisma.Decimal, taxTotal: Prisma.Decimal, rate: Prisma.Decimal) {
  const subtotalBase = toBase(subtotal, rate);
  const taxTotalBase = toBase(taxTotal, rate);
  return {
    subtotalBase,
    taxTotalBase,
    // Summed from the two rather than converting the grand total, so the three
    // base figures agree with each other exactly — a reader who adds the first
    // two must land on the third.
    totalBase: subtotalBase.plus(taxTotalBase),
  };
}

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

// Frozen per-line amounts:
//
//   net = qty * price * (1 - lineDiscount%) * (1 - docDiscount%)
//   tax = net * taxRate%
//
// `docDiscountPct` is the whole-document discount (Order/Invoice header). It is
// folded in HERE rather than subtracted from the totals at the end, and that is
// the whole design: every consumer downstream reads line nets, not the header —
// `receivableOf` turns a net into the purchase unit cost that feeds
// `Product.costPriceBase`, `landedRateOf` spreads freight over Σ nets, and
// `createCreditNote` credits at the line's own rate. A footer subtraction would
// be invisible to all three, and would tax the undiscounted amount besides.
//
// Consequence worth knowing: each line is rounded to money precision after both
// discounts, so Σ(line nets) is the definition of the document's `subtotal` (it
// already was) and can sit a cent off `gross × (1 - docDiscount%)`. The stored
// per-line figures are the ones that must reconcile, so they win.
function lineAmounts(
  quantity: Prisma.Decimal,
  unitPrice: Prisma.Decimal,
  discountPct: Prisma.Decimal,
  taxRate: Prisma.Decimal,
  docDiscountPct: Prisma.Decimal = ZERO,
) {
  const gross = quantity.times(unitPrice);
  const net = money(
    gross
      .times(ONE.minus(discountPct.dividedBy(HUNDRED)))
      .times(ONE.minus(docDiscountPct.dividedBy(HUNDRED))),
  );
  const tax = money(net.times(taxRate.dividedBy(HUNDRED)));
  return { lineSubtotal: net, lineTax: tax, lineTotal: money(net.plus(tax)) };
}

// The pre-document-discount gross of a set of lines — Σ(qty × price × (1 − line
// discount%)), i.e. what `subtotal` would have been with no header discount.
// Nothing stores it: the printed document derives its "discount" footer row as
// this minus `subtotal`, so the header percentage and the money it took off never
// get a chance to disagree.
export function grossBeforeDocDiscount(
  lines: { quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; discountPct: Prisma.Decimal }[],
): Prisma.Decimal {
  return lines.reduce(
    (sum, l) =>
      sum.plus(money(l.quantity.times(l.unitPrice).times(ONE.minus(l.discountPct.dividedBy(HUNDRED))))),
    ZERO,
  );
}

// The money a document's header discount actually took off, for display. The one
// definition every screen and the printed document share, so the footer row can
// never contradict the stored `subtotal`. Zero when there is no header discount.
export function docDiscountAmountOf(doc: {
  type?: "INVOICE" | "CREDIT_NOTE";
  discountPct: Prisma.Decimal;
  subtotal: Prisma.Decimal;
  lateDiscount?: Prisma.Decimal;
  lines: { quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; discountPct: Prisma.Decimal }[];
}): Prisma.Decimal {
  if (doc.discountPct.lessThanOrEqualTo(0)) return ZERO;
  // A return's share of a late discount came out of its subtotal too; it is
  // not part of the header discount.
  const share = doc.type === "CREDIT_NOTE" ? (doc.lateDiscount ?? ZERO) : ZERO;
  return money(grossBeforeDocDiscount(doc.lines).minus(doc.subtotal).minus(share));
}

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

// Default page size for the order form's server-side product search. Thousands
// of SKUs make shipping the whole catalog to the client untenable, so the picker
// queries one page at a time (search + pagination) instead.
export const SELLABLE_PAGE_SIZE = 20;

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
    select: { id: true, ref: true, name: true, currency: true, color: true },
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

// Every active account, for the multi-invoice payment screen. The currency isn't
// known until the party's invoices load, so the filtering happens on the client
// against `currency` here rather than in the query (see listPaymentAccounts,
// which is the pre-filtered single-invoice case).
export async function listAllPaymentAccounts() {
  await enforce("invoices:read");
  return prisma.bankAccount.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: { id: true, ref: true, name: true, currency: true, color: true },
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

const orderInclude = {
  customer: { select: { id: true, code: true, name: true } },
  lines: true,
  // Enough of the invoice to say how far the sale has got — invoiced,
  // delivered, paid — on the order's own page.
  invoice: {
    select: {
      id: true,
      ref: true,
      number: true,
      // A purchase bill is known by the vendor's own number.
      vendorRef: true,
      status: true,
      date: true,
      validatedAt: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      currency: true,
      delivery: { select: { ref: true, deliveredAt: true } },
    },
  },
  receipts: {
    select: { id: true, ref: true, receivedAt: true, status: true },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.OrderInclude;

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
async function ordersToReceive(customerId?: string): Promise<string[]> {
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
          // Moving-average cost, base currency — the order page's potential profit.
          costPriceBase: true,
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

const invoiceInclude = {
  customer: { select: { id: true, code: true, name: true } },
  lines: true,
  // The originating order's status, because receiving hangs off the PO (many
  // partial receipts per order) while the button for it lives on the invoice.
  order: { select: { id: true, ref: true, status: true } },
  delivery: { include: { lines: true } },
  // The cash leg rides along with every allocation: the settlement table on the
  // payments tab names the account the money moved through and the voucher it
  // moved under, and dates the row by `valueDate` — the day the money actually
  // moved — rather than by when the allocation row was typed.
  allocations: {
    include: {
      cashTxn: {
        select: {
          ref: true,
          externalRef: true,
          valueDate: true,
          account: { select: { id: true, name: true, nameEn: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  },
  // Live late discounts (#21), for the payments tab. Undone ones stay on the
  // statement, where the reversal explains them.
  discounts: {
    where: { cancelledAt: null },
    select: { id: true, amount: true, amountBase: true, date: true, note: true },
    orderBy: { date: "asc" },
  },
  // Credit notes raised against this document, and (when this row IS one) the
  // document it credits — both sides of the link, so a detail page can render
  // whichever it turns out to be.
  creditNotes: {
    // `refundedAmount` rides along because a credit note's stored `status` never
    // leaves VALIDATED — the chip a parent invoice shows for it has to be derived
    // from refund progress (see creditNoteDisplayStatus), or a fully refunded
    // note reads "Unpaid" on the invoice while reading "Paid" on its own page.
    select: {
      id: true,
      ref: true,
      number: true,
      status: true,
      total: true,
      // The credit note's own frozen base figure — what the base-currency view
      // of the parent invoice subtracts, rather than re-converting `total`.
      totalBase: true,
      // The note's own frozen rate, for the settlement table's rate column: it
      // was raised on its own day, so it is not the parent invoice's rate.
      exchangeRate: true,
      refundedAmount: true,
      // The refund's own frozen base twin, for the same reason `totalBase` is
      // here: the base view subtracts stored figures rather than re-converting,
      // so the exchange gain or loss survives the restatement.
      refundedAmountBase: true,
      // What the return opened as credit — its status and its refund room.
      creditOpened: true,
      // For the invoice's Returns card: what came back, and whether to stock.
      returnToStock: true,
      lines: { select: { description: true, quantity: true } },
      date: true,
    },
    orderBy: { createdAt: "asc" },
  },
  credits: { select: { id: true, ref: true, number: true, vendorRef: true } },
  // Container numbers for the purchases register, which lists a bill by the
  // shipment it arrived in. Only the identifier — the costs themselves belong
  // to the landed-cost list, and nothing here should tempt a caller to total
  // them. Sales invoices carry no landed costs and simply get an empty array.
  landedCosts: { select: { id: true, containerNo: true }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.InvoiceInclude;

export type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

// The product identity stitched onto a purchase invoice line for its cost
// table. Looked up by `productId`, not joined — see getPurchaseInvoiceDetail.
export type InvoiceLineProduct = {
  id: string;
  ref: string;
  alternativeNumber: string | null;
  oemNumber: string | null;
  carName: string | null;
  manufacturer: { name: string } | null;
};
export type InvoiceDetailLine = InvoiceRow["lines"][number] & {
  product: InvoiceLineProduct | null;
};
export type InvoiceDetail = Omit<InvoiceRow, "lines"> & {
  lines: InvoiceDetailLine[];
};

/**
 * Which invoices each number-shaped search word matches by the phone the
 * counter took down, ignoring how either side writes it. Same rule as the
 * address book (lib/search.ts), applied to a different column.
 */
export async function matchInvoicesByDigits(q: string | undefined): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  const terms = phoneSearchTerms(q);
  if (terms.length === 0) return result;

  await Promise.all(
    terms.map(async ({ term, digits }) => {
      const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT i.id
        FROM "Invoice" i,
        LATERAL (
          SELECT regexp_replace(
            regexp_replace(
              -- Same fold as the address book: see lib/search.ts.
              translate(COALESCE(i."walkInPhone", ''), ${ARABIC_DIGITS_FROM}, ${ARABIC_DIGITS_TO}),
              '[^0-9]', '', 'g'
            ), '^0+', ''
          ) AS d
        ) AS norm
        WHERE norm.d <> ''
          AND (
            norm.d LIKE '%' || ${digits} || '%'
            OR (length(norm.d) >= ${MIN_PHONE_DIGITS} AND ${digits} LIKE '%' || norm.d)
          )
      `;
      result.set(
        term,
        rows.map((r) => r.id),
      );
    }),
  );
  return result;
}

// The same four cases `returnStatus` derives, as a query. Two of them compare
// two columns of the same row, hence field references rather than values.
function returnStatusWhere(status: ReturnMoneyStatus): Prisma.InvoiceWhereInput {
  const opened = prisma.invoice.fields.creditOpened;
  switch (status) {
    case "ABSORBED":
      return { creditOpened: { lte: 0 }, refundedAmount: { lte: 0 } };
    case "REFUNDED":
      return {
        OR: [
          { creditOpened: { gt: 0 }, refundedAmount: { gte: opened } },
          // Legacy: refunded under the old cap without opening credit itself.
          { creditOpened: { lte: 0 }, refundedAmount: { gt: 0 } },
        ],
      };
    case "PARTLY_REFUNDED":
      return { refundedAmount: { gt: 0, lt: opened } };
    case "CREDIT":
      return { creditOpened: { gt: 0 }, refundedAmount: { lte: 0 } };
  }
}

export async function listInvoices(
  params: ListParams & {
    status?: ("DRAFT" | "VALIDATED" | "PARTIALLY_PAID" | "PAID" | "CANCELLED")[];
    direction?: "SALE" | "PURCHASE";
    dateFrom?: Date;
    dateTo?: Date;
    // Ordinary invoices and credit notes share this table; each list scopes to
    // one so credit notes get their own register (see getCreditNotes).
    type?: "INVOICE" | "CREDIT_NOTE";
    /** One party's invoices — the party page's Invoices tab, and report drill-downs. */
    customerId?: string;
    /** A chip on the list — see `invoiceViewWhere`. Narrows on top of `status`. */
    view?: InvoiceView;
    /** Paid (at least partly) into any of these bank accounts. */
    accountIds?: string[];
    /** Has a validated credit note against it, or has none. */
    returns?: "with" | "without";
    /** Returns only: what happened to the money — see `returnStatus`. */
    returnStatus?: ReturnMoneyStatus[];
  },
) {
  await enforce("invoices:read");
  const where: Prisma.InvoiceWhereInput = { direction: params.direction ?? "SALE" };
  if (params.status?.length) where.status = { in: params.status };
  if (params.view) Object.assign(where, await invoiceViewWhere(params.view));
  if (params.type) where.type = params.type;
  if (params.customerId) where.customerId = params.customerId;
  if (params.accountIds?.length) {
    where.allocations = { some: { cashTxn: { accountId: { in: params.accountIds } } } };
  }
  if (params.returns) {
    const returned = { status: "VALIDATED" as const };
    where.creditNotes = params.returns === "with" ? { some: returned } : { none: returned };
  }
  if (params.dateFrom || params.dateTo) {
    where.date = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  // A counter sale is booked against a party called "cash customer", so the
  // only thing that distinguishes one from the next thousand is what the
  // counter wrote on it. Without these two, a walk-in coming back with a
  // warranty claim can be found only by the number on a receipt he has lost.
  const digitMatches = await matchInvoicesByDigits(params.q);
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { number: contains(t) },
    { vendorRef: contains(t) },
    { customer: { name: contains(t) } },
    { walkInName: contains(t) },
    { walkInPhone: contains(t) },
    ...(digitMatches.get(t)?.length ? [{ id: { in: digitMatches.get(t)! } }] : []),
  ]);
  if (search) where.AND = search.AND;
  if (params.returnStatus?.length) {
    const and = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    where.AND = [
      ...and,
      { status: "VALIDATED" },
      { OR: params.returnStatus.map(returnStatusWhere) },
    ];
  }
  const orderBy: Prisma.InvoiceOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total, totals] = await Promise.all([
    prisma.invoice.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: invoiceInclude,
    }),
    prisma.invoice.count({ where }),
    invoiceListTotals(where),
  ]);
  return { rows, total, totals };
}

/**
 * The list's totals row: amount and amount still owed, over EVERY filtered
 * invoice (not the page), one line per currency — a dinar total and a dollar
 * total are not one number. "Still owed" is `invoiceRemaining`, the same
 * figure the column shows, so it needs each invoice's credit notes; read in a
 * single lean query, which is cheap at this business's volume.
 *
 * Cancelled invoices count toward neither; drafts count toward the amount but
 * owe nothing yet — exactly what their cells show.
 */
async function invoiceListTotals(where: Prisma.InvoiceWhereInput) {
  const rows = await prisma.invoice.findMany({
    where: { AND: [where, { status: { not: "CANCELLED" } }] },
    select: {
      currency: true,
      status: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });
  const byCurrency = new Map<Currency, { total: Prisma.Decimal; remaining: Prisma.Decimal }>();
  for (const row of rows) {
    const sums = byCurrency.get(row.currency) ?? { total: ZERO, remaining: ZERO };
    sums.total = sums.total.plus(row.total);
    if (row.status !== "DRAFT") sums.remaining = sums.remaining.plus(invoiceRemaining(row));
    byCurrency.set(row.currency, sums);
  }
  return [...byCurrency].map(([currency, sums]) => ({ currency, ...sums }));
}

export const INVOICE_VIEWS = ["drafts", "unpaid", "late", "paid"] as const;
/** The sales list adds a chip the purchase side has no use for. */
export const SALE_INVOICE_VIEWS = [...INVOICE_VIEWS, "counter"] as const;
export type InvoiceView = (typeof SALE_INVOICE_VIEWS)[number];

/**
 * The invoice list's chips as filters. "Late" is the dashboard's rule exactly
 * — unpaid, and past its due date by more than the grace period — so the chip
 * and the dashboard's "collect" list can never disagree about what is late.
 */
async function invoiceViewWhere(view: InvoiceView): Promise<Prisma.InvoiceWhereInput> {
  switch (view) {
    case "drafts":
      return { status: "DRAFT" };
    case "paid":
      return { status: "PAID" };
    case "unpaid":
      return { status: { in: ["VALIDATED", "PARTIALLY_PAID"] } };
    case "counter":
      // Counter sales: everything sold to the walk-in party.
      return { customer: { isWalkIn: true } };
    case "late": {
      const settings = await getSettings();
      const cutoff = new Date(Date.now() - settings.overdueInvoiceAlertDays * DAY_MS);
      return { status: { in: ["VALIDATED", "PARTIALLY_PAID"] }, dueDate: { lt: cutoff } };
    }
  }
}

/** How many invoices each chip would show, for the counts beside them. */
export async function countInvoiceViews(params: {
  direction?: "SALE" | "PURCHASE";
  type?: "INVOICE" | "CREDIT_NOTE";
  customerId?: string;
}): Promise<Record<InvoiceView, number>> {
  await enforce("invoices:read");
  const base: Prisma.InvoiceWhereInput = {
    direction: params.direction ?? "SALE",
    ...(params.type && { type: params.type }),
    ...(params.customerId && { customerId: params.customerId }),
  };
  // The counter-sales chip exists on the sales list only.
  const views = params.direction === "PURCHASE" ? INVOICE_VIEWS : SALE_INVOICE_VIEWS;
  const entries = await Promise.all(
    views.map(async (view) => [
      view,
      await prisma.invoice.count({ where: { ...base, ...(await invoiceViewWhere(view)) } }),
    ] as const),
  );
  return Object.fromEntries(entries) as Record<InvoiceView, number>;
}

export async function getInvoice(id: string) {
  await enforce("invoices:read");
  return prisma.invoice.findUnique({ where: { id }, include: invoiceInclude });
}

// --- One product's invoice history (product detail → Invoices tab) -----------

const productInvoiceLineInclude = {
  invoice: {
    select: {
      id: true,
      ref: true,
      number: true,
      vendorRef: true,
      direction: true,
      type: true,
      status: true,
      date: true,
      currency: true,
      exchangeRate: true,
      total: true,
      totalBase: true,
      // The landed-cost multiplier's denominator — see landedRatesFor below.
      subtotalBase: true,
      customer: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.InvoiceLineInclude;

export type ProductInvoiceLineRow = Prisma.InvoiceLineGetPayload<{
  include: typeof productInvoiceLineInclude;
}>;

/**
 * Every invoice line this product has ever appeared on — both directions, both
 * document types, EVERY status including DRAFT (spec D23).
 *
 * One row per LINE, not per invoice (D24). The same product can sit on one
 * invoice twice at two different prices — a quantity break, a correction typed
 * as a second line — and collapsing them would make the price column a lie.
 *
 * Deliveries, receipts and orders are deliberately absent: they are movements,
 * and the Movement tab is where movements are answered.
 */
export async function listProductInvoiceLines(
  params: ListParams & {
    productId: string;
    direction?: "SALE" | "PURCHASE";
    status?: ("DRAFT" | "VALIDATED" | "PARTIALLY_PAID" | "PAID" | "CANCELLED")[];
    type?: "INVOICE" | "CREDIT_NOTE";
    dateFrom?: Date;
    dateTo?: Date;
  },
) {
  await enforce("invoices:read");

  const invoiceWhere: Prisma.InvoiceWhereInput = {};
  if (params.direction) invoiceWhere.direction = params.direction;
  if (params.status?.length) invoiceWhere.status = { in: params.status };
  if (params.type) invoiceWhere.type = params.type;
  if (params.dateFrom || params.dateTo) {
    invoiceWhere.date = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  // The product is already fixed, so search means "which document / whose".
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { number: contains(t) },
    { vendorRef: contains(t) },
    { customer: { name: contains(t) } },
  ]);
  if (search) invoiceWhere.AND = search.AND;

  const where: Prisma.InvoiceLineWhereInput = {
    productId: params.productId,
    invoice: invoiceWhere,
  };

  // `date` sorts the DOCUMENT; the rest sort the LINE.
  const orderBy: Prisma.InvoiceLineOrderByWithRelationInput =
    params.sort?.field === "date"
      ? { invoice: { date: params.sort.dir } }
      : params.sort
        ? { [params.sort.field]: params.sort.dir }
        : { invoice: { date: "desc" } };

  const [rows, total] = await Promise.all([
    prisma.invoiceLine.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: productInvoiceLineInclude,
    }),
    prisma.invoiceLine.count({ where }),
  ]);

  return { rows, total, landedRates: await landedRatesFor(rows.map((r) => r.invoice)) };
}

/**
 * The last time this product was BOUGHT: the newest validated vendor invoice
 * line for it — what we paid, in the currency we paid it in, and to whom.
 *
 * The invoice, not the receipt: the receipt knows the goods arrived, the
 * invoice knows the price. A draft is not a purchase yet and a cancelled one
 * never was; credit notes are returns, not buying.
 */
export async function getLastProductPurchase(productId: string) {
  await enforce("invoices:read");
  const line = await prisma.invoiceLine.findFirst({
    where: {
      productId,
      invoice: {
        direction: "PURCHASE",
        type: "INVOICE",
        status: { in: ["VALIDATED", "PARTIALLY_PAID", "PAID"] },
      },
    },
    orderBy: [{ invoice: { date: "desc" } }, { invoice: { createdAt: "desc" } }],
    select: {
      quantity: true,
      unitPrice: true,
      lineSubtotal: true,
      invoice: {
        select: {
          id: true,
          ref: true,
          number: true,
          date: true,
          currency: true,
          customer: { select: { id: true, name: true } },
        },
      },
    },
  });
  if (!line) return null;
  // The EFFECTIVE unit price, as the price history quotes it: net of the
  // line's discount, which is what was actually paid per unit.
  const unitNet = line.quantity.isZero()
    ? line.unitPrice
    : line.lineSubtotal.dividedBy(line.quantity);
  return {
    invoiceId: line.invoice.id,
    ref: line.invoice.number ?? line.invoice.ref,
    date: line.invoice.date,
    currency: line.invoice.currency,
    unitPrice: unitNet.toDecimalPlaces(2).toString(),
    quantity: line.quantity.toString(),
    vendor: line.invoice.customer,
  };
}

export type LastProductPurchase = Awaited<ReturnType<typeof getLastProductPurchase>>;

/**
 * The landed-cost multiplier for a PAGE of invoices, in one query.
 *
 * Same arithmetic as `landedRateOf` — (net + landed) / net, base on base, so
 * the result is dimensionless and can multiply a cost in any currency — but
 * batched, because a product's history is a page of documents rather than one.
 * An invoice with no costs entered (and every SALE invoice, which cannot carry
 * them) is simply absent from the map, and the caller reads that as 1: no
 * uplift, and the plain and landed columns agree.
 */
export async function landedRatesFor(
  invoices: { id: string; subtotalBase: Prisma.Decimal }[],
): Promise<Map<string, Prisma.Decimal>> {
  const ids = [...new Set(invoices.map((i) => i.id))];
  if (!ids.length) return new Map();

  const sums = await prisma.landedCost.groupBy({
    by: ["invoiceId"],
    where: { invoiceId: { in: ids } },
    _sum: { total: true },
  });

  const netOf = new Map(invoices.map((i) => [i.id, i.subtotalBase]));
  const rates = new Map<string, Prisma.Decimal>();
  for (const row of sums) {
    const net = netOf.get(row.invoiceId) ?? ZERO;
    const landed = row._sum.total ?? ZERO;
    if (net.lessThanOrEqualTo(0) || landed.lessThanOrEqualTo(0)) continue;
    rates.set(row.invoiceId, net.plus(landed).dividedBy(net).toDecimalPlaces(6));
  }
  return rates;
}

// Purchase detail wants each line's product identity (ref/alt/OEM/maker/car) so
// the invoice can show its own cost table without a warehouse trip. InvoiceLine
// keeps `productId` as a loose snapshot ref (no FK relation — a line outlives a
// deleted product), so the identity is looked up separately and stitched on;
// `product` is null for a free-text line or one whose product is gone.
export async function getInvoiceDetail(id: string): Promise<InvoiceDetail | null> {
  await enforce("invoices:read");
  const invoice = await prisma.invoice.findUnique({ where: { id }, include: invoiceInclude });
  if (!invoice) return null;

  const ids = [
    ...new Set(invoice.lines.map((l) => l.productId).filter((x): x is string => !!x)),
  ];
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
        },
      })
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));

  return {
    ...invoice,
    lines: invoice.lines.map((l) => ({
      ...l,
      product: l.productId ? byId.get(l.productId) ?? null : null,
    })),
  };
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
  if (!invoice) return null;
  // The product code is a print column. Resolved rather than joined, the same
  // loose-snapshot discipline the order and stock documents follow.
  const labels = await resolveLabels(
    invoice.lines.map((l) => l.productId).filter((v): v is string => Boolean(v)),
    [],
  );
  return {
    invoice: {
      ...invoice,
      lines: invoice.lines.map((l) => {
        const product = l.productId ? labels.product.get(l.productId) : undefined;
        return { ...l, productRef: product?.ref ?? null, ...productMarkings(product) };
      }),
    },
    org,
  };
}

// ===========================================================================
// Stage 1 — Order (طلب). Its CONFIRMED lines are the reservation.
// ===========================================================================

export async function createOrder(input: OrderInput) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  const date = input.date ? new Date(input.date) : new Date();
  const { exchangeRate, ...rateLinks } = await documentRates(
    input.currency as Currency,
    date,
    input.exchangeRate,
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
        exchangeRate,
        ...rateLinks,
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
    select: { exchangeRate: true, rateId: true },
  });
  const { exchangeRate, ...rateLinks } = await documentRates(
    input.currency as Currency,
    date,
    input.exchangeRate,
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
        exchangeRate,
        ...rateLinks,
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

    const ref = await nextRef(tx, "invoice.sale");
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = order.lines.map((l) => {
      const amt = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate, order.discountPct);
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
        // Carried over, not re-derived: the invoice must be able to state the
        // rate it was discounted at, and stays editable while DRAFT.
        discountPct: order.discountPct,
        // The FX rate is inherited from the order too. The deal was struck when
        // the order was raised; re-reading today's rate here would restate the
        // agreement because the paperwork was slow.
        exchangeRate: order.exchangeRate,
        rateId: order.rateId,
        usdRate: order.usdRate,
        usdRateId: order.usdRateId,
        // Carried for the same reason, and previously missed: defaulting to
        // `now()` here silently discarded a backdated order's date the moment
        // its invoice was raised, so the date field on the order was never
        // actually reachable downstream.
        date: order.date,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal.plus(taxTotal)),
        ...baseTotals(money(subtotal), money(taxTotal), order.exchangeRate),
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
  const date = input.date ? new Date(input.date) : new Date();
  const previous = await prisma.invoice.findUnique({
    where: { id },
    select: { exchangeRate: true, rateId: true },
  });
  const { exchangeRate, ...rateLinks } = await documentRates(
    input.currency as Currency,
    date,
    input.exchangeRate,
    previous,
  );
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

    const docDiscountPct = dec(input.discountPct);
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = input.lines.map((l) => {
      const amt = lineAmounts(
        dec(l.quantity),
        dec(l.unitPrice),
        dec(l.discountPct),
        dec(l.taxRate),
        docDiscountPct,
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
        discountPct: docDiscountPct,
        // Re-frozen on every draft edit, same reasoning as replaceOrder.
        exchangeRate,
        ...rateLinks,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal.plus(taxTotal)),
        ...baseTotals(money(subtotal), money(taxTotal), exchangeRate),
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
  return prisma.$transaction((tx) => validateInvoiceTx(tx, id, user?.id ?? null));
}

/**
 * Change when an invoice falls due, or clear it (null: never late). Allowed on
 * any invoice that can still be owed — a draft, or a validated one not yet
 * settled — because a due date is an agreement with the customer, not a figure
 * in the books: moving it posts nothing and restates nothing.
 */
export async function setInvoiceDueDate(id: string, dueDate: Date | null) {
  await enforce("invoices:update");
  const invoice = await prisma.invoice.findUnique({
    where: { id },
    select: { type: true, status: true, date: true },
  });
  if (!invoice || invoice.type !== "INVOICE") throw new InvoiceError("INVOICE_NOT_FOUND");
  if (invoice.status === "PAID" || invoice.status === "CANCELLED") {
    throw new InvoiceError("INVOICE_NOT_DRAFT");
  }
  // Due before it was issued is a typo, not a term.
  if (dueDate && dueDate.getTime() < invoice.date.getTime() - 86_400_000) {
    throw new InvoiceError("DUE_BEFORE_DATE");
  }
  return prisma.invoice.update({ where: { id }, data: { dueDate } });
}

/**
 * When an invoice falls due: its date plus the party's payment terms, or the
 * app default when the party has none. A due date already set (typed on the
 * draft) is kept. The walk-in party pays on the spot, so it is due the day it
 * is made.
 *
 * Stamped at validation because that is when the document becomes a debt;
 * before this, nothing in the app ever set a due date, so no invoice could
 * ever read as late — the dashboard's "collect" list and every "N days late"
 * were permanently empty.
 */
async function dueDateAtValidation(
  tx: Prisma.TransactionClient,
  invoice: { date: Date; dueDate: Date | null; customerId: string },
  walkIn: boolean,
): Promise<Date> {
  if (invoice.dueDate) return invoice.dueDate;
  if (walkIn) return invoice.date;
  const [party, settings] = await Promise.all([
    tx.thirdParty.findUnique({
      where: { id: invoice.customerId },
      select: { paymentTermsDays: true },
    }),
    tx.appSettings.findUnique({ where: { id: "app" }, select: { defaultPaymentTermsDays: true } }),
  ]);
  return addTermDays(invoice.date, party?.paymentTermsDays ?? settings?.defaultPaymentTermsDays ?? 30);
}

/**
 * The due date validating this draft would stamp — shown in the draft's header
 * so the date is visible (and movable) before it becomes a debt. Same rules as
 * validation itself; only a sale can be to the walk-in party.
 */
export async function plannedDueDate(invoice: {
  date: Date;
  dueDate: Date | null;
  customerId: string;
  direction: "SALE" | "PURCHASE";
}): Promise<Date> {
  const walkIn =
    invoice.direction === "SALE" &&
    Boolean(
      (await prisma.thirdParty.findUnique({ where: { id: invoice.customerId }, select: { isWalkIn: true } }))
        ?.isWalkIn,
    );
  return dueDateAtValidation(prisma, invoice, walkIn);
}

/** `date` plus `days` whole days. */
export function addTermDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/**
 * The body of validation, callable from inside a transaction that is doing
 * more than validating.
 *
 * It exists so `sellAtCounter` can validate and PAY in one transaction. That
 * is the only legitimate way an invoice for the walk-in party may be posted:
 * `settlesImmediately` is how a caller states it is taking the cash in the same
 * breath, and nothing else in the codebase passes it.
 */
async function validateInvoiceTx(
  tx: Prisma.TransactionClient,
  id: string,
  userId: string | null,
  { settlesImmediately = false }: { settlesImmediately?: boolean } = {},
) {
  const invoice = await tx.invoice.findUnique({
    where: { id },
    include: { lines: true, customer: { select: { isWalkIn: true } } },
  });
  if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
  if (invoice.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");
  // Validating posts a RECEIVABLE. Against the counter's customer that is a
  // debt owed by a name nobody can chase, shared by everyone who ever walked
  // in — so the ordinary flow is closed to it, and the one path that is open
  // settles the invoice before the transaction ends.
  if (invoice.customer?.isWalkIn && !settlesImmediately) {
    throw new InvoiceError("WALK_IN_REQUIRES_PAYMENT");
  }

  // Recompute totals from the (frozen) lines as the source of truth.
  let subtotal = ZERO;
  let taxTotal = ZERO;
  for (const l of invoice.lines) {
    subtotal = subtotal.plus(l.lineSubtotal);
    taxTotal = taxTotal.plus(l.lineTax);
  }
  const total = money(subtotal.plus(taxTotal));
  const number = await nextRef(tx, "invoice.number");
  const dueDate = await dueDateAtValidation(tx, invoice, Boolean(invoice.customer?.isWalkIn));

  // Profit counts from the day the invoice is issued, so each line's cost is
  // frozen now — the product's cost today — and later price moves cannot
  // restate it. Delivery replaces it with the actual cost of the goods that
  // left (see modules/invoices/reports.ts).
  const productIds = [...new Set(invoice.lines.flatMap((l) => (l.productId ? [l.productId] : [])))];
  if (invoice.direction === "SALE" && productIds.length > 0) {
    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, costPriceBase: true },
    });
    const costOf = new Map(products.map((p) => [p.id, p.costPriceBase]));
    for (const line of invoice.lines) {
      if (!line.productId) continue;
      await tx.invoiceLine.update({
        where: { id: line.id },
        data: { expectedUnitCostBase: costOf.get(line.productId) ?? null },
      });
    }
  }

  const updated = await tx.invoice.update({
    where: { id },
    data: {
      status: "VALIDATED",
      number,
      dueDate,
      subtotal: money(subtotal),
      taxTotal: money(taxTotal),
      total,
      // Recomputed against the invoice's OWN frozen rate, not today's — this
      // is a re-derivation of the same numbers from the same lines, which is
      // the one thing that is safe to redo.
      ...baseTotals(money(subtotal), money(taxTotal), invoice.exchangeRate),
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
      // The DOCUMENT's date, not today's. The statement sorts and accumulates by
      // `valueDate`, so an entry defaulted to `now()` drops a backdated invoice
      // at the bottom of the customer's statement with a running balance that
      // never matches the paperwork.
      valueDate: invoice.date,
      description: `Invoice ${number}`,
      userId,
    });
  }
  return updated;
}

// ===========================================================================
// Stage 3 — Delivery (إذن تسليم). All-at-once, split across warehouses.
// ===========================================================================

export async function deliverInvoice(input: DeliveryInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) => deliverInvoiceTx(tx, input, user?.id ?? null));
}

/**
 * The body of delivery, callable from inside a wider transaction — see
 * `validateInvoiceTx` for why that matters. A counter sale delivers in the same
 * breath as it invoices, and must reuse THIS, not a second implementation of
 * the stock rules.
 */
async function deliverInvoiceTx(
  tx: Prisma.TransactionClient,
  input: DeliveryInput,
  userId: string | null,
) {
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

  // The cost basis of the goods going OUT, frozen onto the movement. The
  // purchase side has always carried this (receivePurchaseOrder writes the
  // landed unit cost onto every PURCHASE_IN); the sale side did not, so the
  // only cost available when asking "what did we make on this invoice?" was
  // whatever `Product.costPriceBase` happened to say TODAY — a moving
  // weighted average that every receipt since has stirred again. That is not
  // the cost of the units that actually left, and no margin read off it is
  // verifiable.
  //
  // Read INSIDE the transaction and before any movement is applied, so a
  // receipt landing mid-delivery cannot re-average the basis halfway through
  // one document. Already base currency (`costPriceBase` always is), so it is
  // directly comparable to the line's base value.
  //
  // Null where the product has never been purchased and so has no cost yet —
  // the column is nullable for exactly that case, and a 0 would read as
  // "cost us nothing" rather than "not known".
  const costed = await tx.product.findMany({
    where: { id: { in: [...required.keys()] } },
    select: { id: true, costPriceBase: true },
  });
  const unitCostOf = new Map(costed.map((p) => [p.id, p.costPriceBase]));

  const ref = await nextRef(tx, "delivery");
  const delivery = await tx.delivery.create({
    data: {
      ref,
      status: "VALIDATED",
      invoiceId: invoice.id,
      deliveredAt: new Date(),
      note: input.note ?? null,
      userId,
      lines: {
        create: input.lines.map((l) => ({
          productId: l.productId,
          warehouseId: l.warehouseId,
          invoiceLineId: l.invoiceLineId ?? sourceLine.get(l.productId) ?? null,
          quantity: dec(l.quantity),
          // The same basis the movement gets, frozen a second time at line
          // level so margin is InvoiceLine -> DeliveryLine rather than a join
          // back through the movement ledger's polymorphic source. Null stays
          // null: unknown cost is not free cost.
          unitCostBase: unitCostOf.get(l.productId) ?? null,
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
      unitCost: unitCostOf.get(l.productId) ?? null,
      sourceType: "DELIVERY",
      sourceId: delivery.id,
      userId,
    });
  }

  // The goods are gone → the reservation is released (order leaves CONFIRMED).
  if (invoice.orderId) {
    await tx.order.update({ where: { id: invoice.orderId }, data: { status: "DELIVERED" } });
  }
  return delivery;
}

// ===========================================================================
// The counter sale (بيع نقدي) — the four stages above, collapsed into one.
// ===========================================================================

/**
 * Sell to somebody who will never be an account: invoice, deliver and take the
 * cash, in ONE transaction.
 *
 * Why one transaction rather than four calls in a row. The walk-in party is
 * shared by every stranger who ever walked in, so a balance left against it is
 * a debt with no name attached and no way to chase it. Four sequential calls
 * can stop after any of them — the shop loses power between validating and
 * paying, and the party is left owing 300 dinars forever. Here there is no
 * moment in between: either the whole sale happened or none of it did, which is
 * what lets `validateInvoiceTx` accept `settlesImmediately` for this party and
 * refuse it everywhere else.
 *
 * That single invariant is also why no report needs to know this feature
 * exists. A paid invoice is `PAID`, and aging, the chase list and every
 * outstanding total read only VALIDATED/PARTIALLY_PAID — so counter sales fall
 * out of receivables by construction rather than by a filter each new report
 * has to remember to copy.
 *
 * No Order row is created. There was no order: the customer is at the counter
 * with the parts in his hand, and inventing a CONFIRMED-then-DELIVERED order
 * behind his back would put a reservation in the books that never existed.
 */
export async function sellAtCounter(input: CounterSaleInput) {
  await enforce("invoices:create");
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  const userId = user?.id ?? null;

  const walkIn = await ensureWalkInParty();
  const date = input.date ? new Date(input.date) : new Date();
  const { exchangeRate, ...rateLinks } = await documentRates(
    input.currency as Currency,
    date,
    input.exchangeRate,
  );

  return prisma.$transaction(async (tx) => {
    // --- the document -------------------------------------------------------
    const docDiscountPct = dec(input.discountPct);
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = input.lines.map((l) => {
      const amt = lineAmounts(
        dec(l.quantity),
        dec(l.unitPrice),
        dec(l.discountPct),
        dec(l.taxRate),
        docDiscountPct,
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
    const total = money(subtotal.plus(taxTotal));

    const draft = await tx.invoice.create({
      data: {
        ref: await nextRef(tx, "invoice.sale"),
        direction: "SALE",
        status: "DRAFT",
        customerId: walkIn.id,
        walkInName: input.walkInName ?? null,
        walkInPhone: input.walkInPhone ?? null,
        currency: input.currency as Currency,
        discountPct: docDiscountPct,
        exchangeRate,
        ...rateLinks,
        date,
        // No due date, ever. Nothing is owed the moment this commits, and a due
        // date on a paid invoice is a promise nobody made.
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total,
        ...baseTotals(money(subtotal), money(taxTotal), exchangeRate),
        note: input.note ?? null,
        userId,
        lines: { create: lines },
      },
      include: { lines: true },
    });

    // --- post it, and take the money in the same breath ---------------------
    await validateInvoiceTx(tx, draft.id, userId, { settlesImmediately: true });

    // Everything on the invoice leaves the one shelf the counter picked. Built
    // from the FROZEN lines rather than from the input, so the delivery can
    // only ever match what was actually invoiced.
    const picks = draft.lines
      .filter((l) => l.productId)
      .map((l) => ({
        productId: l.productId!,
        warehouseId: input.warehouseId,
        invoiceLineId: l.id,
        quantity: l.quantity.toString(),
      }));
    if (picks.length === 0) throw new InvoiceError("NO_DELIVERABLE_LINES");
    await deliverInvoiceTx(tx, { invoiceId: draft.id, lines: picks }, userId);

    if (total.greaterThan(0)) {
      // The rate the CASH moves at, from the sale's currency into the drawer's.
      //
      // A payment normally has to be told this, because a payment happens on a
      // different day than the invoice and the gap between the two rates is a
      // real gain or loss. Here there is no gap: the money is taken in the same
      // transaction that raises the document. So it is derived rather than
      // typed — both legs are rates already in play, and dividing them gives
      // the cross rate without guessing at anything:
      //
      //   sale→drawer = (sale→base) / (drawer→base)
      //
      // which is 1 when the drawer holds the sale's own currency, and the
      // document's own rate when the drawer holds base. A drawer in some third
      // currency still works, and a drawer whose currency has no rate on file
      // fails loudly in `rateOn` rather than settling at a silent 1.
      const account = await tx.bankAccount.findUnique({
        where: { id: input.accountId },
        select: { currency: true },
      });
      if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");
      const accountToBase = await rateOn(account.currency, date, tx);
      const saleToAccount = exchangeRate.dividedBy(accountToBase);

      await registerPaymentTx(
        tx,
        {
          accountId: input.accountId,
          customerId: walkIn.id,
          date: input.date,
          note: input.note,
          rate: account.currency === input.currency ? undefined : saleToAccount.toString(),
          allocations: [{ invoiceId: draft.id, amount: total.toString() }],
        },
        userId,
      );
    }

    // Re-read rather than trusting the pieces: the caller gets the row as it
    // actually landed — PAID, numbered, with `paidAmount` on it.
    return tx.invoice.findUniqueOrThrow({ where: { id: draft.id } });
  });
}

/**
 * Take a counter sale back: the parts return to the shelf and the cash comes
 * out of the drawer, against a credit note that is never left standing.
 *
 * Two transactions rather than one, and that is safe here: the first only
 * raises a DRAFT credit note, which posts nothing at all. If the second never
 * runs, the shop is left with an unvalidated draft it can finish or delete —
 * not with a stranger holding a store credit, which is the failure that
 * actually matters.
 *
 * The refund AMOUNT is not a parameter. It is whatever the note genuinely puts
 * the party in credit by, computed inside `validateCreditNote` — a counter
 * refund is all-or-nothing by nature, and a typed amount here would be a second
 * opinion about a number the note already knows.
 */
export async function refundAtCounter(input: CounterRefundInput) {
  const invoice = await prisma.invoice.findUnique({
    where: { id: input.invoiceId },
    select: { customer: { select: { isWalkIn: true } } },
  });
  if (!invoice?.customer?.isWalkIn) throw new InvoiceError("NOT_WALK_IN");
  // All of it back, from the drawer, in the same transaction as the return.
  const { note } = await createReturn({
    invoiceId: input.invoiceId,
    returnToStock: input.returnToStock,
    note: input.note,
    lines: input.lines,
    refundAccountId: input.accountId,
  });
  return note;
}

// ===========================================================================
// Stage 4 — Payment. One real cash-in, split across invoices it settles.
// ===========================================================================

export async function registerPayment(input: PaymentInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) => registerPaymentTx(tx, input, user?.id ?? null));
}

/**
 * The body of payment, callable from inside a wider transaction — see
 * `validateInvoiceTx`. A counter sale takes the cash in the same transaction
 * that posts the invoice, and that is the whole reason the walk-in party can
 * never be left owing anything.
 */
async function registerPaymentTx(
  tx: Prisma.TransactionClient,
  input: PaymentInput,
  userId: string | null,
) {
  const account = await tx.bankAccount.findUnique({
    where: { id: input.accountId },
    select: { currency: true },
  });
  if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");

  const valueDate = input.date ? new Date(input.date) : null;
  const fx = await paymentRates(tx, {
    allocations: input.allocations,
    accountCurrency: account.currency,
    suppliedRate: input.rate,
    on: valueDate ?? new Date(),
  });

  // The cash leg: money genuinely arrived into the account, in the ACCOUNT's
  // currency — converted from the invoices' when they differ.
  const total = input.allocations.reduce((s, a) => s.plus(dec(a.amount)), ZERO);
  const cashTxn = await postTransaction(tx, {
    accountId: input.accountId,
    type: "INVOICE_PAYMENT_IN",
    amountDelta: money(total.times(fx.invoiceToAccount)),
    counterpartyId: input.customerId,
    sourceType: "INVOICE",
    valueDate,
    description: input.note ?? null,
    externalRef: input.externalRef ?? null,
    userId,
    exchangeRate: fx.accountToBase,
  });

  for (const alloc of input.allocations) {
    const amount = money(dec(alloc.amount));
    await lockInvoice(tx, alloc.invoiceId);
    const invoice = await tx.invoice.findUnique({
      where: { id: alloc.invoiceId },
      select: {
        status: true,
        currency: true,
        total: true,
        paidAmount: true,
        lateDiscount: true,
        customerId: true,
        number: true,
        exchangeRate: true,
        paidAmountBase: true,
        creditNotes: { select: { status: true, total: true, refundedAmount: true } },
      },
    });
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID") {
      throw new InvoiceError("INVOICE_NOT_VALIDATED");
    }

    // Credit notes reduce what's collectable, so they cap the payment too.
    const remaining = invoiceRemaining(invoice);
    if (amount.greaterThan(remaining)) throw new InvoiceError("OVER_PAYMENT");

    const settled = paymentFx({
      amount,
      invoiceToAccount: fx.invoiceToAccount,
      accountToBase: fx.accountToBase,
      invoiceToBase: invoice.exchangeRate,
      direction: "SALE",
    });

    await tx.paymentAllocation.create({
      data: {
        invoiceId: alloc.invoiceId,
        cashTxnId: cashTxn.id,
        amount,
        exchangeRate: settled.exchangeRate,
        amountBase: settled.amountBase,
        fxGainLossBase: settled.fxGainLossBase,
      },
    });

    // آجل leg: settle the receivable down by the allocated amount. The
    // obligation is in the INVOICE's currency and settles at the invoice's
    // booked rate — the gap against what the cash was worth is the FX
    // gain/loss above, recorded once, on the allocation.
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
      userId,
      exchangeRate: invoice.exchangeRate,
    });

    const paidAmount = money(invoice.paidAmount.plus(amount));
    await tx.invoice.update({
      where: { id: alloc.invoiceId },
      data: {
        paidAmount,
        paidAmountBase: invoice.paidAmountBase.plus(settled.amountBase),
        status: settledStatus({ ...invoice, paidAmount }),
      },
    });

    // "They paid 950 of 1000 and the rest is a discount" — the gap is let off
    // in this same transaction, so the invoice never sits half-settled.
    const rest = remaining.minus(amount);
    if (alloc.discountRest && rest.greaterThan(0)) {
      await giveDiscountTx(
        tx,
        { invoiceId: alloc.invoiceId, amount: rest.toString(), date: input.date, note: input.note },
        userId,
      );
    }
  }
  return cashTxn;
}

/** Re-derives an issued sale invoice's payment status after its figures moved. */
async function refreshSettledStatus(tx: Prisma.TransactionClient, id: string) {
  const invoice = await tx.invoice.findUniqueOrThrow({
    where: { id },
    select: {
      status: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });
  if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID" && invoice.status !== "PAID") return;
  const status = settledStatus(invoice);
  if (status !== invoice.status) await tx.invoice.update({ where: { id }, data: { status } });
}

/**
 * Takes the invoice row's lock for the rest of the transaction. Payment, late
 * discount, undo and return each read what is open and then write against it;
 * without the lock two tabs could both see 50 open and both take it.
 */
async function lockInvoice(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${id} FOR UPDATE`;
}

// ===========================================================================
// Late discounts (#21). A sale invoice is issued at 1000; when the customer
// comes to pay, the seller lets them off 50. The invoice keeps its total and
// its paper; an InvoiceDiscount row and a DISCOUNT entry on the credit ledger
// take the 50 off what they owe. Profit drops by it in the INVOICE's month —
// the margin report reads `Invoice.lateDiscount` (see runSalesMargin).
// ===========================================================================

export async function giveDiscount(input: DiscountInput) {
  await enforce("invoices:discount");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) => giveDiscountTx(tx, input, user?.id ?? null));
}

async function giveDiscountTx(
  tx: Prisma.TransactionClient,
  input: DiscountInput,
  userId: string | null,
) {
  await enforce("invoices:discount");
  await lockInvoice(tx, input.invoiceId);
  const invoice = await tx.invoice.findUnique({
    where: { id: input.invoiceId },
    select: {
      id: true,
      ref: true,
      number: true,
      type: true,
      direction: true,
      status: true,
      currency: true,
      exchangeRate: true,
      customerId: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      lateDiscountBase: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });
  if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
  if (
    invoice.type !== "INVOICE" ||
    invoice.direction !== "SALE" ||
    (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID")
  ) {
    throw new InvoiceError("NOT_DISCOUNTABLE");
  }

  const amount = money(dec(input.amount));
  if (amount.lessThanOrEqualTo(0)) throw new InvoiceError("OVER_DISCOUNT");
  if (amount.greaterThan(invoiceRemaining(invoice))) throw new InvoiceError("OVER_DISCOUNT");

  const date = input.date ? new Date(input.date) : new Date();
  const label = invoice.number ?? invoice.ref;
  // The invoice's own rate: no cash moved, so there is no rate of the day and
  // nothing to gain or lose on exchange.
  const entry = await postCreditEntry(tx, {
    counterpartyId: invoice.customerId,
    currency: invoice.currency,
    direction: "RECEIVABLE",
    type: "DISCOUNT",
    amountDelta: amount.negated(),
    sourceType: "INVOICE",
    sourceId: invoice.id,
    valueDate: date,
    description: input.note ? `Discount on ${label} — ${input.note}` : `Discount on ${label}`,
    userId,
    exchangeRate: invoice.exchangeRate,
  });

  const amountBase = money(amount.times(invoice.exchangeRate));
  const discount = await tx.invoiceDiscount.create({
    data: {
      invoiceId: invoice.id,
      amount,
      amountBase,
      pct: input.pct ? dec(input.pct) : null,
      date,
      note: input.note || null,
      userId,
      creditEntryId: entry.id,
    },
  });

  const lateDiscount = invoice.lateDiscount.plus(amount);
  await tx.invoice.update({
    where: { id: invoice.id },
    data: {
      lateDiscount,
      lateDiscountBase: invoice.lateDiscountBase.plus(amountBase),
      status: settledStatus({ ...invoice, lateDiscount }),
    },
  });
  return discount;
}

/**
 * Undoes a late discount: the row is stamped, never deleted, and the ledger
 * gets the reversing entry, so the statement shows the discount and its undoing
 * side by side.
 *
 * Refused once a return has been made since: that return was scaled down by
 * this discount (see `discountShareOf`), and putting the discount back would
 * leave the customer owing on goods they returned.
 */
export async function undoDiscount(id: string) {
  await enforce("invoices:discount");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const found = await tx.invoiceDiscount.findUnique({
      where: { id },
      select: { invoiceId: true },
    });
    if (!found) throw new InvoiceError("DISCOUNT_NOT_FOUND");
    await lockInvoice(tx, found.invoiceId);

    const discount = await tx.invoiceDiscount.findUniqueOrThrow({ where: { id } });
    if (discount.cancelledAt) throw new InvoiceError("DISCOUNT_ALREADY_UNDONE");
    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: discount.invoiceId },
      select: {
        id: true,
        ref: true,
        number: true,
        currency: true,
        exchangeRate: true,
        customerId: true,
        total: true,
        paidAmount: true,
        lateDiscount: true,
        lateDiscountBase: true,
        creditNotes: {
          select: { status: true, total: true, refundedAmount: true, lateDiscount: true },
        },
      },
    });
    if (invoice.creditNotes.some((c) => c.status === "VALIDATED" && c.lateDiscount.greaterThan(0))) {
      throw new InvoiceError("DISCOUNT_USED_BY_RETURN");
    }

    const reversal = await postCreditEntry(tx, {
      counterpartyId: invoice.customerId,
      currency: invoice.currency,
      direction: "RECEIVABLE",
      type: "DISCOUNT",
      amountDelta: discount.amount,
      sourceType: "INVOICE",
      sourceId: invoice.id,
      reversalOfId: discount.creditEntryId,
      description: `Discount undone on ${invoice.number ?? invoice.ref}`,
      userId: user?.id ?? null,
      exchangeRate: invoice.exchangeRate,
    });

    await tx.invoiceDiscount.update({
      where: { id },
      data: { cancelledAt: new Date(), cancelledBy: user?.id ?? null, reversalEntryId: reversal.id },
    });
    const lateDiscount = invoice.lateDiscount.minus(discount.amount);
    await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        lateDiscount,
        lateDiscountBase: invoice.lateDiscountBase.minus(discount.amountBase),
        status: settledStatus({ ...invoice, lateDiscount }),
      },
    });
    return invoice.id;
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
// `costPriceBase` (the builder picks the field by mode).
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
        stockLevels: {
          select: { quantity: true, warehouseId: true, warehouse: { select: { name: true } } },
        },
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
      costPriceBase: decimalToString(p.costPriceBase ?? ZERO),
      taxRate: decimalToString(p.taxRate ?? ZERO),
      onHand: decimalToString(onHand),
      reserved: "0",
      available: decimalToString(onHand),
      warehouses: p.stockLevels
        .filter((l) => !l.quantity.isZero())
        .map((l) => ({
          id: l.warehouseId,
          name: l.warehouse.name,
          quantity: decimalToString(l.quantity),
        }))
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
      lateDiscount: true,
      date: true,
    },
  });
}

// Stage 1 — Purchase Order (أمر شراء). Mirror of createOrder, PURCHASE-stamped.
export async function createPurchaseOrder(input: OrderInput) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  const date = input.date ? new Date(input.date) : new Date();
  const { exchangeRate, ...rateLinks } = await documentRates(
    input.currency as Currency,
    date,
    input.exchangeRate,
  );
  return prisma.$transaction(async (tx) => {
    const vendor = await tx.thirdParty.findUnique({
      where: { id: input.customerId },
      select: { isVendor: true },
    });
    if (!vendor?.isVendor) throw new InvoiceError("NOT_A_VENDOR");

    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "order.purchase");
    return tx.order.create({
      data: {
        ref,
        direction: "PURCHASE",
        status: "DRAFT",
        customerId: input.customerId,
        currency: input.currency as Currency,
        exchangeRate,
        ...rateLinks,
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

    const ref = await nextRef(tx, "invoice.purchase");
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = order.lines.map((l) => {
      const amt = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate, order.discountPct);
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
        discountPct: order.discountPct, // see createInvoiceFromOrder
        exchangeRate: order.exchangeRate, // inherited, not re-read — same reason
        rateId: order.rateId,
        usdRate: order.usdRate,
        usdRateId: order.usdRateId,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal.plus(taxTotal)),
        ...baseTotals(money(subtotal), money(taxTotal), order.exchangeRate),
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
  // The PO's whole-document discount. Passed in rather than read from a line,
  // because it is what makes the cost basis match what the vendor actually
  // charged — and receiving may run before any invoice exists to state it.
  docDiscountPct: Prisma.Decimal = ZERO,
): Map<string, Receivable> {
  const ordered = new Map<string, { qty: Prisma.Decimal; net: Prisma.Decimal }>();
  for (const l of lines) {
    if (!l.productId) continue;
    const amt = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate, docDiscountPct);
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
  return [...receivableOf(order.lines, order.receipts, order.discountPct)].map(([productId, r]) => ({
    productId,
    label: labelOf.get(productId) ?? productId,
    ordered: r.ordered.toString(),
    received: r.received.toString(),
    remaining: r.remaining.toString(),
  }));
}

// ===========================================================================
// Landed costs (تكاليف الاستيراد) — freight, customs, clearing, the truck.
//
// Raised against a VALIDATED vendor invoice and BEFORE the goods are received.
// That ordering is the whole design: the extra costs are already known when a
// receipt runs, so the uplifted cost goes straight into the moving weighted
// average on the first pass. Nothing is ever re-costed afterwards, and the
// "only the unsold units can absorb it" problem never arises.
//
// Both ends of that window are enforced. This file's guards close it — writable
// only until the first receipt — and `receivePurchaseOrder` opens it, by
// refusing to receive against a PO with no validated invoice. Without that
// second half the window could be skipped entirely: receive first, and the
// costs were locked out before they could ever be entered.
//
// Allocation is ONE invoice-wide multiplier, applied to every product alike:
//
//               invoice net + landed total
//     rate  =  ────────────────────────────
//                     invoice net
//
// so a 5,000 shipment carrying 1,000 of costs gives 1.2, and a part that cost
// 50 lands at 60. Deliberately NOT weight- or quantity-based: the multiplier is
// value-proportional by construction, which is the one basis that needs no data
// the catalog might be missing.
//
// The base is the invoice's NET (`subtotal`, pre-tax), not its grand total,
// because the figure being multiplied — a PO line's net unit price — is also
// pre-tax. Using the taxed total would make rate × Σ(net) miss the target.
// ===========================================================================

// The multiplier in force for an invoice. 1 when nothing has been entered, or
// when the invoice nets to zero (no basis to spread across — a free shipment
// can't take a proportional share of anything).
async function landedRateOf(
  tx: Prisma.TransactionClient,
  invoiceId: string,
): Promise<Prisma.Decimal> {
  // Both sides in BASE (Phase 3.5). `subtotalBase` and `LandedCost.total` are
  // already base, so the multiplier is base-on-base and dimensionless — it can
  // then be applied to a base unit cost without any further FX step.
  const [invoice, agg] = await Promise.all([
    tx.invoice.findUnique({ where: { id: invoiceId }, select: { subtotalBase: true } }),
    tx.landedCost.aggregate({ where: { invoiceId }, _sum: { total: true } }),
  ]);
  const net = invoice?.subtotalBase ?? ZERO;
  const landed = agg._sum.total ?? ZERO;
  if (net.lessThanOrEqualTo(0) || landed.lessThanOrEqualTo(0)) return ONE;
  // 6dp: the rate multiplies a money figure, so it needs more precision than
  // the money itself or the uplift rounds away on cheap parts.
  return net.plus(landed).dividedBy(net).toDecimalPlaces(6);
}

// Landed costs are editable only until the goods land. Once ANY receipt on the
// order has run, the multiplier is inside `Product.costPriceBase`, inside every
// StockMovement it wrote, and — the reason that actually matters — inside the
// reported margin of every sale already made from that stock. Editing it would
// silently restate closed months. Derived from the receipts, so there is no
// "locked" flag to keep in step.
async function landedCostsLocked(
  tx: Prisma.TransactionClient,
  invoiceId: string,
): Promise<boolean> {
  const invoice = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: { orderId: true },
  });
  if (!invoice?.orderId) return false;
  const received = await tx.receipt.count({
    where: { orderId: invoice.orderId, status: "VALIDATED" },
  });
  return received > 0;
}

// Shared guard for every write: the invoice must be a PURCHASE invoice that has
// been validated (costs belong to a real, agreed purchase) and whose goods
// haven't landed yet.
async function assertLandedCostWritable(tx: Prisma.TransactionClient, invoiceId: string) {
  const invoice = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: { direction: true, type: true, status: true, currency: true },
  });
  if (!invoice || invoice.direction !== "PURCHASE" || invoice.type !== "INVOICE")
    throw new InvoiceError("INVOICE_NOT_FOUND");
  if (invoice.status === "DRAFT" || invoice.status === "CANCELLED")
    throw new InvoiceError("INVOICE_NOT_VALIDATED");
  if (await landedCostsLocked(tx, invoiceId)) throw new InvoiceError("LANDED_COST_LOCKED");
  return invoice;
}

// Convert the submitted rows into BASE currency (Phase 3.5 — it used to be the
// invoice's currency, which meant a 1,500 LYD customs bill on a USD invoice was
// converted into dollars only to be converted back later). A row already in base
// converts at 1 regardless of what the form sent; a row in another currency MUST
// carry a real rate — `resolveRate` is the single guard that enforces it, since
// defaulting to 1 would silently record a $1,000 freight bill as 1,000 dinars.
function convertLandedLines(input: LandedCostInput, base: Currency) {
  return input.lines.map((l) => {
    const rate = resolveRate(l.currency as Currency, base, l.exchangeRate);
    return {
      label: l.label,
      categoryId: l.categoryId,
      amount: money(dec(l.amount)),
      currency: l.currency as Currency,
      exchangeRate: rate,
      amountBase: toBase(dec(l.amount), rate),
    };
  });
}

export async function createLandedCost(input: LandedCostInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  const base = await getBaseCurrency();
  return prisma.$transaction(async (tx) => {
    await assertLandedCostWritable(tx, input.invoiceId);
    const lines = convertLandedLines(input, base);
    const total = lines.reduce((s, l) => s.plus(l.amountBase), ZERO);

    const ref = await nextRef(tx, "landed-cost");
    return tx.landedCost.create({
      data: {
        ref,
        invoiceId: input.invoiceId,
        containerNo: input.containerNo ?? null,
        note: input.note ?? null,
        total: money(total),
        date: input.date ? new Date(input.date) : undefined,
        userId: user?.id ?? null,
        lines: { create: lines },
      },
    });
  });
}

// Wholesale line replacement, same reasoning as the draft-edit screens: nothing
// downstream points at a LandedCostLine while the goods are still in transit and
// nothing has been paid, so identity buys nothing and a replace can't drift from
// what was submitted.
//
// Once ANY payment exists the replacement is refused outright, because payments
// now name the line they settled. Dropping and recreating the lines would either
// orphan that link or silently move a dollar freight payment onto whatever cost
// happened to take its place. This is stricter than before — the old code let
// you edit a partially-paid document, back when payments only knew the document.
// The correction for a paid document is the same as it always was for deletion:
// there isn't one here, because reversing bank movements is banking's job.
export async function updateLandedCost(id: string, input: LandedCostInput) {
  await enforce("invoices:update");
  const base = await getBaseCurrency();
  return prisma.$transaction(async (tx) => {
    const existing = await tx.landedCost.findUnique({
      where: { id },
      select: { invoiceId: true, paidAmount: true },
    });
    if (!existing) throw new InvoiceError("LANDED_COST_NOT_FOUND");
    await assertLandedCostWritable(tx, existing.invoiceId);
    if (existing.paidAmount.greaterThan(0)) throw new InvoiceError("LANDED_COST_PAID");

    const lines = convertLandedLines(input, base);
    const total = money(lines.reduce((s, l) => s.plus(l.amountBase), ZERO));
    // Editing down past what's already been paid would leave the document
    // over-settled with no way to express the refund.
    if (total.lessThan(existing.paidAmount)) throw new InvoiceError("OVER_PAYMENT");

    await tx.landedCostLine.deleteMany({ where: { landedCostId: id } });
    return tx.landedCost.update({
      where: { id },
      data: {
        containerNo: input.containerNo ?? null,
        note: input.note ?? null,
        total,
        status: statusFor(total, existing.paidAmount),
        date: input.date ? new Date(input.date) : undefined,
        lines: { create: lines },
      },
    });
  });
}

// Paid/partial/unpaid is derived from the two amounts, never set by hand.
function statusFor(total: Prisma.Decimal, paid: Prisma.Decimal) {
  if (paid.lessThanOrEqualTo(0)) return "UNPAID" as const;
  return paid.greaterThanOrEqualTo(total) ? ("PAID" as const) : ("PARTIAL" as const);
}

// Deletable only while untouched by cash and by the warehouse. A paid document
// is deleted by first reversing its payments, which the banking ledger has no
// notion of — so it simply can't be, and the correction is a 0-amount edit.
export async function deleteLandedCost(id: string) {
  await enforce("invoices:update");
  const orphaned = await prisma.$transaction(async (tx) => {
    const existing = await tx.landedCost.findUnique({
      where: { id },
      select: { invoiceId: true, paidAmount: true },
    });
    if (!existing) throw new InvoiceError("LANDED_COST_NOT_FOUND");
    await assertLandedCostWritable(tx, existing.invoiceId);
    if (existing.paidAmount.greaterThan(0)) throw new InvoiceError("LANDED_COST_PAID");
    // The shipment's document folder — customs declaration, bill of lading —
    // goes with it. See the note in deleteExpense for why this is explicit.
    const orphaned = await deleteAttachmentsFor(tx, "LandedCost", id);
    await tx.landedCost.delete({ where: { id } });
    return orphaned;
  });
  await removeStoredFiles(orphaned);
}

// Which accounts may settle a given cost line. The line carries exactly ONE
// rate — its own currency into base — so those are the only two currencies whose
// conversion is knowable without inventing a number. A dollar freight bill is
// therefore payable from a dollar account (1:1) or from the dinar account (at
// the line's frozen rate), and from nothing else. If it genuinely has to come
// out of the dirham account, the cost belonged in dirhams on the document.
export function accountCurrenciesForLine(lineCurrency: Currency, base: Currency): Currency[] {
  return lineCurrency === base ? [base] : [lineCurrency, base];
}

// Pay a landed-cost document, ONE COST AT A TIME. A shipment's costs are not a
// single bill: the sea freight is invoiced in dollars by the shipping line, the
// customs duty in dinars by the authority, and the clearing agent is as often as
// not paid by the vendor on our behalf. Settling the document as one lump — what
// this used to do — could express none of that, and forced every payment through
// the base currency even when the money left a dollar account as dollars.
//
// So each settlement names its line, its amount IN THAT LINE'S CURRENCY, and how
// it was paid:
//
//   CASH    money leaves a bank account. The account must hold the line's
//           currency or the base currency (see accountCurrenciesForLine).
//   VENDOR  no cash moves. The vendor fronted it, so the amount goes onto their
//           آجل balance as an ACCRUED payable — a real debt we now owe them,
//           settled later through the ordinary vendor-payment route.
//
// There is NO rate parameter anywhere. The line's frozen rate is the only rate
// used, in both legs. That is not a simplification: the rate is already baked
// into `Product.costPriceBase` and into the reported margin of every sale made
// from this stock, so letting a payer pick a different one would silently
// restate closed months. Editing the rate means editing the landed cost, which
// `assertLandedCostWritable` already forbids once the goods have landed.
export async function payLandedCost(input: LandedCostPaymentInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  const base = await getBaseCurrency();
  const valueDate = input.date ? new Date(input.date) : null;

  return prisma.$transaction(async (tx) => {
    const doc = await tx.landedCost.findUnique({
      where: { id: input.landedCostId },
      select: {
        id: true,
        ref: true,
        total: true,
        paidAmount: true,
        invoice: { select: { customerId: true } },
        lines: {
          select: {
            id: true,
            label: true,
            amount: true,
            currency: true,
            exchangeRate: true,
            paidAmount: true,
          },
        },
      },
    });
    if (!doc) throw new InvoiceError("LANDED_COST_NOT_FOUND");

    const lineById = new Map(doc.lines.map((l) => [l.id, l]));
    // Two settlements against one line in a single submission would each be
    // checked against the same stale `paidAmount` and could jointly overshoot.
    const seen = new Set<string>();
    let docPaidDelta = ZERO;
    // The cash rows this payment wrote, so the bank slip can be attached to each.
    const cashTxnIds: string[] = [];

    for (const s of input.settlements) {
      const line = lineById.get(s.landedCostLineId);
      if (!line) throw new InvoiceError("LANDED_COST_LINE_NOT_FOUND");
      if (seen.has(line.id)) throw new InvoiceError("DUPLICATE_LINE");
      seen.add(line.id);

      // In the LINE's currency throughout — what the user typed is what the
      // shipping line invoiced.
      const amount = money(dec(s.amount));
      const lineRemaining = line.amount.minus(line.paidAmount);
      if (amount.greaterThan(lineRemaining)) throw new InvoiceError("OVER_PAYMENT");

      // The frozen rate, and only it. `amountBase` is what moves the document's
      // paidAmount, which is denominated in base like the total it's compared to.
      const rate = line.exchangeRate;
      const amountBase = toBase(amount, rate);
      const label = `${doc.ref} · ${line.label}`;

      let cashTxnId: string | null = null;
      let creditEntryId: string | null = null;

      if (s.method === "CASH") {
        if (!s.accountId) throw new InvoiceError("ACCOUNT_NOT_FOUND");
        const account = await tx.bankAccount.findUnique({
          where: { id: s.accountId },
          select: { currency: true },
        });
        if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");
        if (!accountCurrenciesForLine(line.currency, base).includes(account.currency))
          throw new InvoiceError("CURRENCY_MISMATCH");

        // Same currency as the line → the cash IS the amount. Base account →
        // the amount at the frozen rate, which is `amountBase` exactly.
        const cash = account.currency === line.currency ? amount : amountBase;
        const txn = await postTransaction(tx, {
          accountId: s.accountId,
          type: "LANDED_COST",
          amountDelta: cash.negated(),
          sourceType: "LANDED_COST",
          sourceId: doc.id,
          valueDate,
          description:
            input.note ??
            (account.currency === line.currency
              ? label
              : `${label} · ${amount.toString()} ${line.currency} @ ${rate.toString()}`),
          externalRef: input.externalRef ?? null,
          userId: user?.id ?? null,
        });
        cashTxnId = txn.id;
        cashTxnIds.push(txn.id);
      } else {
        // VENDOR: the obligation moves rather than being discharged. It lands on
        // the vendor of the invoice these costs belong to, in the LINE's
        // currency — they paid the shipper in dollars, so we owe them dollars.
        if (!doc.invoice.customerId) throw new InvoiceError("VENDOR_REQUIRED");
        const entry = await postCreditEntry(tx, {
          counterpartyId: doc.invoice.customerId,
          currency: line.currency,
          direction: "PAYABLE",
          type: "ACCRUED",
          amountDelta: amount,
          exchangeRate: rate,
          sourceType: "LANDED_COST",
          sourceId: doc.id,
          valueDate,
          description: input.note ?? label,
          userId: user?.id ?? null,
        });
        creditEntryId = entry.id;
      }

      await tx.landedCostPayment.create({
        data: {
          landedCostId: doc.id,
          landedCostLineId: line.id,
          cashTxnId,
          creditEntryId,
          amount: amountBase, // document currency = base
          lineAmount: amount,
          lineCurrency: line.currency,
          exchangeRate: rate,
          amountBase,
        },
      });

      await tx.landedCostLine.update({
        where: { id: line.id },
        data: { paidAmount: line.paidAmount.plus(amount) },
      });

      docPaidDelta = docPaidDelta.plus(amountBase);
    }

    // The document's own figure is the base-currency roll-up. It can drift a
    // rounding unit or two from Σ(lines) since each line rounds to 2dp on its
    // way into base, so it's clamped rather than allowed to exceed the total and
    // trip OVER_PAYMENT on the last instalment.
    const paidAmount = Prisma.Decimal.min(doc.paidAmount.plus(docPaidDelta), doc.total);
    const updated = await tx.landedCost.update({
      where: { id: doc.id },
      data: { paidAmount: money(paidAmount), status: statusFor(doc.total, money(paidAmount)) },
    });
    return { ...updated, cashTxnIds };
  });
}

// Everything the invoice detail page needs to show about landed costs: the
// documents, and the multiplier they add up to. Decimals → strings at the edge.
export type LandedCostLineRow = {
  id: string;
  label: string;
  categoryId: string;
  categoryName: string;
  /** What was quoted, in `currency`. */
  amount: string;
  currency: Currency;
  exchangeRate: string;
  /** amount × exchangeRate, in base currency. */
  amountBase: string;
  /** Settled so far, in THIS line's currency. */
  paidAmount: string;
  /** Still owed on this cost, in THIS line's currency. */
  remaining: string;
};

export type LandedCostRow = {
  id: string;
  ref: string;
  containerNo: string | null;
  note: string | null;
  status: "UNPAID" | "PARTIAL" | "PAID";
  /** Base currency — the document has no currency of its own since Phase 3.5. */
  total: string;
  paidAmount: string;
  remaining: string;
  date: Date;
  lines: LandedCostLineRow[];
};

export type LandedCostSummary = {
  rows: LandedCostRow[];
  total: string; // Σ of the documents, in BASE currency
  rate: string; // the multiplier itself, e.g. "1.2"
  locked: boolean; // goods received — no more edits
  /** The base currency, so the UI can label `total` without asking again. */
  baseCurrency: Currency;
  /** The invoice's own currency, for the "quoted in" side of the breakdown. */
  invoiceCurrency: Currency;
};

const landedCostInclude = {
  lines: { include: { category: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.LandedCostInclude;

function toLandedCostRow(
  c: Prisma.LandedCostGetPayload<{ include: typeof landedCostInclude }>,
): LandedCostRow {
  return {
    id: c.id,
    ref: c.ref,
    containerNo: c.containerNo,
    note: c.note,
    status: c.status,
    total: decimalToString(c.total),
    paidAmount: decimalToString(c.paidAmount),
    remaining: decimalToString(c.total.minus(c.paidAmount)),
    date: c.date,
    lines: c.lines.map((l) => ({
      id: l.id,
      label: l.label,
      categoryId: l.categoryId,
      categoryName: l.category.name,
      amount: decimalToString(l.amount),
      currency: l.currency,
      exchangeRate: decimalToString(l.exchangeRate),
      amountBase: decimalToString(l.amountBase),
      paidAmount: decimalToString(l.paidAmount),
      remaining: decimalToString(l.amount.minus(l.paidAmount)),
    })),
  };
}

export async function getLandedCosts(invoiceId: string): Promise<LandedCostSummary | null> {
  await enforce("invoices:read");
  const [invoice, base] = await Promise.all([
    prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { currency: true, direction: true },
    }),
    getBaseCurrency(),
  ]);
  if (!invoice || invoice.direction !== "PURCHASE") return null;

  const [rows, rate, locked] = await Promise.all([
    prisma.landedCost.findMany({
      where: { invoiceId },
      include: landedCostInclude,
      orderBy: { createdAt: "asc" },
    }),
    landedRateOf(prisma, invoiceId),
    landedCostsLocked(prisma, invoiceId),
  ]);

  return {
    rows: rows.map(toLandedCostRow),
    total: decimalToString(money(rows.reduce((s, r) => s.plus(r.total), ZERO))),
    rate: decimalToString(rate),
    locked,
    baseCurrency: base,
    invoiceCurrency: invoice.currency,
  };
}

// The shared ExpenseCategory vocabulary, for the cost-row dropdown. Read through
// this module's own permission rather than banking's `listExpenseCategories` —
// filling in a shipment's freight shouldn't require access to the ledger.
export async function listCostCategoryOptions() {
  await enforce("invoices:read");
  return prisma.expenseCategory.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, nameEn: true },
  });
}

// ---------------------------------------------------------------------------
// The landed-cost FRONT DOOR (spec §3.5.8).
//
// Until Phase 3.5 the only routes were `.../[id]/landed-costs/new` and
// `.../[costId]/edit`: you could create one and edit one but never simply look
// at one, and the only query was scoped to a single invoice. It was built as a
// sub-form and never promoted, which made it the one document in the app you
// could not find unless you already knew which invoice it was buried under.
//
// The list is only honestly SUMMABLE because of §3.5.4 — every document's total
// is now base currency, so "we spent 340,000 LYD on freight and customs this
// year" is a question with an answer.
// ---------------------------------------------------------------------------

export type LandedCostListRow = LandedCostRow & {
  invoiceId: string;
  /** The vendor's own bill number when recorded, else our internal ref. */
  invoiceRef: string;
  vendorId: string;
  vendorName: string;
  lineCount: number;
};

export async function listLandedCosts(
  params: ListParams & {
    status?: ("UNPAID" | "PARTIAL" | "PAID")[];
    vendorId?: string;
    dateFrom?: Date;
    dateTo?: Date;
  },
) {
  await enforce("invoices:read");
  const where: Prisma.LandedCostWhereInput = {};
  if (params.status?.length) where.status = { in: params.status };
  if (params.vendorId) where.invoice = { customerId: params.vendorId };
  if (params.dateFrom || params.dateTo) {
    where.date = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    // Container number is how a shipment is actually found months later —
    // nobody remembers the LC ref, everybody has the حاوية number on the bill.
    { containerNo: contains(t) },
    { invoice: { vendorRef: contains(t) } },
    { invoice: { customer: { name: contains(t) } } },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.LandedCostOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { date: "desc" };

  const listInclude = {
    ...landedCostInclude,
    invoice: {
      select: {
        id: true,
        ref: true,
        vendorRef: true,
        customerId: true,
        customer: { select: { name: true } },
      },
    },
  } satisfies Prisma.LandedCostInclude;

  const [raw, total] = await Promise.all([
    prisma.landedCost.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: listInclude,
    }),
    prisma.landedCost.count({ where }),
  ]);

  const rows: LandedCostListRow[] = raw.map((c) => ({
    ...toLandedCostRow(c),
    invoiceId: c.invoice.id,
    invoiceRef: c.invoice.vendorRef ?? c.invoice.ref,
    vendorId: c.invoice.customerId,
    vendorName: c.invoice.customer?.name ?? "—",
    lineCount: c.lines.length,
  }));
  return { rows, total };
}

/** Vendors that actually have landed costs — the filter's option set. */
export async function listLandedCostVendorOptions() {
  await enforce("invoices:read");
  const rows = await prisma.thirdParty.findMany({
    where: { invoices: { some: { landedCosts: { some: {} } } } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  return rows;
}

/**
 * One document, for the edit screen and for its own detail page.
 *
 * Carries the links BACK to the invoice and the vendor — the direction that did
 * not exist before Phase 3.5 and the one you need when you are looking at a list
 * of shipments asking "which purchase was this?".
 */
export async function getLandedCost(id: string) {
  await enforce("invoices:read");
  const [doc, base] = await Promise.all([
    prisma.landedCost.findUnique({
      where: { id },
      include: {
        ...landedCostInclude,
        payments: {
          orderBy: { createdAt: "asc" },
          include: {
            landedCostLine: { select: { label: true } },
            cashTxn: {
              select: {
                id: true,
                // The voucher this went out under, and the bank's or the
                // cheque's own number — the only handles anyone has on a
                // payment once the paper leaves the building.
                ref: true,
                externalRef: true,
                valueDate: true,
                amountDelta: true,
                account: { select: { id: true, name: true, nameEn: true, currency: true } },
              },
            },
            // The other half: a cost the vendor fronted moved onto their آجل
            // instead of out of an account, so there is no cash row to read.
            creditEntry: {
              select: {
                id: true,
                valueDate: true,
                amountDelta: true,
                currency: true,
                counterparty: { select: { id: true, name: true } },
              },
            },
          },
        },
        invoice: {
          select: {
            id: true,
            ref: true,
            vendorRef: true,
            currency: true,
            subtotal: true,
            subtotalBase: true,
            customerId: true,
            customer: { select: { name: true } },
          },
        },
      },
    }),
    getBaseCurrency(),
  ]);
  if (!doc) return null;
  const locked = await landedCostsLocked(prisma, doc.invoiceId);

  return {
    ...toLandedCostRow(doc),
    invoiceId: doc.invoiceId,
    invoiceRef: doc.invoice.vendorRef ?? doc.invoice.ref,
    invoiceCurrency: doc.invoice.currency,
    invoiceNetBase: decimalToString(doc.invoice.subtotalBase),
    vendorId: doc.invoice.customerId,
    vendorName: doc.invoice.customer?.name ?? "—",
    baseCurrency: base,
    locked,
    // A payment settles ONE cost, either out of an account or onto the vendor's
    // آجل. The shape carries both so the history table can say which — `paidBy`
    // is the discriminator, and the account fields are null on a vendor row.
    payments: doc.payments.map((p) => ({
      id: p.id,
      paidBy: (p.creditEntryId ? "VENDOR" : "CASH") as "CASH" | "VENDOR",
      /** The cost this settled. Null on rows written before payments were line-scoped. */
      lineLabel: p.landedCostLine?.label ?? null,
      /** In base — what moved the document's paid figure. */
      amount: decimalToString(p.amount),
      /** In the cost's own currency — what the user actually settled. */
      lineAmount: decimalToString(p.lineAmount),
      lineCurrency: p.lineCurrency,
      exchangeRate: decimalToString(p.exchangeRate),
      date: p.cashTxn?.valueDate ?? p.creditEntry?.valueDate ?? p.createdAt,
      accountId: p.cashTxn?.account.id ?? null,
      accountName: p.cashTxn?.account.name ?? null,
      accountNameEn: p.cashTxn?.account.nameEn ?? null,
      accountCurrency: p.cashTxn?.account.currency ?? null,
      /** Voucher and hand-recorded reference. Both null on a vendor row — a
          credit entry carries no reference of its own. */
      ref: p.cashTxn?.ref ?? null,
      externalRef: p.cashTxn?.externalRef ?? null,
      /** What left the account, in the account's currency. Null on a vendor row. */
      cashAmount: p.cashTxn ? decimalToString(p.cashTxn.amountDelta.negated()) : null,
      vendorId: p.creditEntry?.counterparty.id ?? null,
      vendorName: p.creditEntry?.counterparty.name ?? null,
    })),
  };
}

// Stage 1b — Receipt (استلام). Receive a CONFIRMED purchase order's goods into
// warehouses. Partial: each instalment may cover any subset of what's still
// outstanding, split across warehouses. Writes one PURCHASE_IN movement per line and updates
// each product's `costPriceBase` by a MOVING WEIGHTED AVERAGE:
//
//   newCost = (qtyOnHand · oldCost + qtyReceived · purchaseCost)
//             ────────────────────────────────────────────────────
//                        qtyOnHand + qtyReceived
//
// `purchaseCost` is the PO line's net unit price (after discount, before tax),
// CONVERTED TO BASE CURRENCY, then UPLIFTED by the landed-cost multiplier on the
// PO's vendor invoice (freight, customs, clearing — see `landedRateOf`):
//
//   unitBase = money(netUnitPrice × exchangeRate)
//   unitCost = money(unitBase × landedRate)          ← landedRate is base-on-base
//
// The conversion is the Phase 3.5 fix. Before it, `unitCost` was in the PO's
// currency and the stored cost was in whatever the last purchase happened to be, so
// a $10 part and a 95 LYD part averaged to 54 — a number in no currency, and a
// margin wrong by roughly the exchange rate and by a different factor every time
// the dinar moved.
//
// WHICH RATE: the vendor invoice's if one exists, else the PO's — not the
// receipt date's. The cost is what was committed to when the deal was struck;
// goods arriving six weeks later at a different rate did not change what was
// owed. It is frozen onto `Receipt.exchangeRate` so the receipt explains itself.
//
// The landed uplift happens here and only here: costs entered later can't reach
// stock that has already been valued, which is exactly why they're required
// before receiving.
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

    // A validated vendor invoice is a PRECONDITION for receiving, not an
    // optional extra. Receiving is what bakes the landed-cost multiplier into
    // Product.costPriceBase and every StockMovement, and landed costs can only
    // be raised against a validated purchase invoice (assertLandedCostWritable)
    // and only until the first receipt (landedCostsLocked). Allowing a receipt
    // with no invoice therefore closed the landed-cost window before it ever
    // opened: the costs became unenterable the moment the goods landed, with no
    // way back. Requiring the invoice first is what keeps that window non-empty.
    //
    // It also removes an FX fork — the goods are always costed at the invoice's
    // frozen rate now, never at the PO's, so the same shipment can't produce two
    // different base costs depending on which document happened to exist.
    const invoice = await tx.invoice.findUnique({
      where: { orderId: order.id },
      select: { id: true, exchangeRate: true, status: true, type: true },
    });
    if (!invoice || invoice.type !== "INVOICE" || invoice.status === "DRAFT" || invoice.status === "CANCELLED")
      throw new InvoiceError("RECEIPT_NEEDS_INVOICE");

    // Ordered / already-received / outstanding per product. Free-text lines
    // (productId null) aren't received. The per-unit cost basis = net / qty.
    const outstanding = receivableOf(order.lines, order.receipts, order.discountPct);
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

    // The shipment's landed-cost multiplier — 1 when none were entered. Read
    // once for the whole receipt: every product on a shipment takes the same
    // proportional share.
    const landedRate = await landedRateOf(tx, invoice.id);

    // The rate the goods are costed at: always the vendor invoice's, which is
    // already frozen. Nothing is looked up here, so nothing moves if the daily
    // rate changes tomorrow.
    const exchangeRate = invoice.exchangeRate;

    // Net purchase cost per unit, per product: converted to BASE first, then
    // given the shipment's share of freight/customs. Rounding once at the end
    // rather than after the conversion keeps a cheap part's uplift from
    // vanishing into the second decimal place.
    const unitCostOf = (productId: string) =>
      money(outstanding.get(productId)!.unitCost.times(exchangeRate).times(landedRate));
    // Same attribution as on the delivery side — the picker groups by product,
    // so the PO line is resolved here rather than guessed on the client.
    const sourceLine = soleLineByProduct(order.lines);

    const ref = await nextRef(tx, "receipt");
    const receipt = await tx.receipt.create({
      data: {
        ref,
        status: "VALIDATED",
        orderId: order.id,
        receivedAt: new Date(),
        note: input.note ?? null,
        landedRate,
        exchangeRate,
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
        select: { id: true, costPriceBase: true },
      }),
    ]);
    const onHandOf = new Map(onHandRows.map((r) => [r.productId, r._sum.quantity ?? ZERO]));
    // Both sides of the average are now base, so they are finally comparable.
    const oldCostOf = new Map(products.map((p) => [p.id, p.costPriceBase]));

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
      await tx.product.update({ where: { id: productId }, data: { costPriceBase: newCost } });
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

    // `invoiceId` rides along so the caller can send the user back to the vendor
    // invoice they started from. Always present now that it's a precondition.
    return { ...receipt, invoiceId: invoice.id };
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
    const dueDate = await dueDateAtValidation(tx, invoice, false);

    const updated = await tx.invoice.update({
      where: { id },
      data: {
        status: "VALIDATED",
        vendorRef: ref,
        dueDate,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total,
        ...baseTotals(money(subtotal), money(taxTotal), invoice.exchangeRate),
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
        // The document's date — see the note on the SALE leg above.
        valueDate: invoice.date,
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
    const fx = await paymentRates(tx, {
      allocations: input.allocations,
      accountCurrency: account.currency,
      suppliedRate: input.rate,
      on: valueDate ?? new Date(),
    });
    const total = input.allocations.reduce((s, a) => s.plus(dec(a.amount)), ZERO);

    // The cash leg: money genuinely left the account (negated), in the ACCOUNT's
    // currency. Throws BankError("INSUFFICIENT_FUNDS") if it can't cover it.
    const cashTxn = await postTransaction(tx, {
      accountId: input.accountId,
      type: "INVOICE_PAYMENT_OUT",
      amountDelta: money(total.times(fx.invoiceToAccount)).negated(),
      counterpartyId: input.customerId,
      sourceType: "INVOICE",
      valueDate,
      description: input.note ?? null,
      externalRef: input.externalRef ?? null,
      userId: user?.id ?? null,
      exchangeRate: fx.accountToBase,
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
          lateDiscount: true,
          customerId: true,
          ref: true,
          vendorRef: true,
          exchangeRate: true,
          paidAmountBase: true,
          creditNotes: { select: { status: true, total: true, refundedAmount: true } },
        },
      });
      if (!invoice || invoice.direction !== "PURCHASE") throw new InvoiceError("INVOICE_NOT_FOUND");
      if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID") {
        throw new InvoiceError("INVOICE_NOT_VALIDATED");
      }

      // A vendor credit note reduces what we owe, so it caps the payment too.
      const remaining = invoiceRemaining(invoice);
      if (amount.greaterThan(remaining)) throw new InvoiceError("OVER_PAYMENT");

      const settled = paymentFx({
        amount,
        invoiceToAccount: fx.invoiceToAccount,
        accountToBase: fx.accountToBase,
        invoiceToBase: invoice.exchangeRate,
        direction: "PURCHASE",
      });

      await tx.paymentAllocation.create({
        data: {
          invoiceId: alloc.invoiceId,
          cashTxnId: cashTxn.id,
          amount,
          exchangeRate: settled.exchangeRate,
          amountBase: settled.amountBase,
          fxGainLossBase: settled.fxGainLossBase,
        },
      });

      // آجل leg: settle the payable down by the allocated amount, at the rate
      // the payable was booked at — see the receivable side for why.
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
        exchangeRate: invoice.exchangeRate,
      });

      const paidAmount = money(invoice.paidAmount.plus(amount));
      await tx.invoice.update({
        where: { id: alloc.invoiceId },
        data: {
          paidAmount,
          paidAmountBase: invoice.paidAmountBase.plus(settled.amountBase),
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

// `creditedTotal` and `invoiceRemaining` moved to `lib/invoice-remaining.ts`:
// `modules/banking/manual.ts` needs the same arithmetic and cannot import from
// here without closing a dependency cycle. Re-exported so existing importers of
// this module keep working.
export { creditedTotal, invoiceRemaining };

/**
 * The notes that HOLD an invoice's units: validated ones, which have credited
 * them for real, and drafts, which have claimed them.
 *
 * Drafts count here and deliberately do NOT count in `assertStillCreditable`.
 * The two ask different questions. Building a note asks "is anyone else already
 * claiming this unit", and letting several drafts claim the same one produced
 * exactly the pile-up this guards against — three drafts for a whole invoice,
 * each looking legitimate. Validating asks "has this unit actually been credited
 * yet", and there a sibling draft is irrelevant: it has posted nothing, and
 * counting it would make two drafts mutually unvalidatable.
 *
 * A claim is only safe to make because it can be given up — see
 * `discardCreditNote`.
 */
const OPEN_CREDIT = { in: ["DRAFT", "VALIDATED"] } satisfies Prisma.EnumInvoiceStatusFilter;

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
      creditNotes: { where: { status: OPEN_CREDIT }, include: { lines: true } },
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

export type ReturnContext = {
  /** What the party owes on the invoice's side right now, in its currency — party-wide. */
  owed: string;
  /** Credit they already hold on the other side, in the same currency. */
  heldCredit: string;
  isWalkIn: boolean;
  /** invoiceLineId → the warehouse its goods left from (sale) or went into (purchase). */
  lineWarehouses: Record<string, string>;
  /**
   * The invoice's late discounts still to give back, and the value of the goods
   * still held: a return worth V comes back at V − V × discountLeft / heldValue
   * (`discountShareOf`, which the server applies on confirm). "0" when none.
   */
  discountLeft: string;
  heldValue: string;
};

/**
 * What the return screen needs to show real figures and sensible defaults.
 *
 * `owed` is PARTY-WIDE, not this invoice's balance, because that is what the
 * ledger uses: a return first comes off whatever the party owes in that
 * currency, and only the rest becomes credit that can go back as cash. Showing
 * the invoice's own balance would promise a refund the ledger then refuses.
 *
 * The warehouse is where the goods physically moved: the delivery for a sale,
 * the purchase order's receipts for a purchase. Where a line moved through
 * several, the one that moved most of it wins; lines with no movement (free
 * text, never delivered) get no entry and the screen asks.
 */
export async function getReturnContext(invoiceId: string): Promise<ReturnContext> {
  await enforce("invoices:read");
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      direction: true,
      customerId: true,
      currency: true,
      orderId: true,
      total: true,
      lateDiscount: true,
      creditNotes: { select: { status: true, total: true, lateDiscount: true } },
      customer: { select: { isWalkIn: true } },
      lines: { select: { id: true, productId: true } },
      delivery: { select: { lines: true } },
    },
  });
  if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
  const side = refundDirection(invoice.direction);
  const priorReturns = invoice.creditNotes.filter((c) => c.status === "VALIDATED");
  const discountLeft = Prisma.Decimal.max(
    invoice.lateDiscount.minus(priorReturns.reduce((sum, c) => sum.plus(c.lateDiscount), ZERO)),
    ZERO,
  );
  const heldValue = invoice.total.minus(
    priorReturns.reduce((sum, c) => sum.plus(c.total).plus(c.lateDiscount), ZERO),
  );

  const balanceOn = async (direction: "RECEIVABLE" | "PAYABLE") => {
    const row = await prisma.creditBalance.findUnique({
      where: {
        counterpartyId_currency_direction: {
          counterpartyId: invoice.customerId,
          currency: invoice.currency,
          direction,
        },
      },
      select: { balance: true },
    });
    return Prisma.Decimal.max(row?.balance ?? ZERO, ZERO);
  };

  // productId / invoiceLineId → warehouse → quantity moved
  const moved = new Map<string, Map<string, Prisma.Decimal>>();
  const add = (key: string, warehouseId: string, qty: Prisma.Decimal) => {
    const byWarehouse = moved.get(key) ?? new Map<string, Prisma.Decimal>();
    byWarehouse.set(warehouseId, (byWarehouse.get(warehouseId) ?? ZERO).plus(qty));
    moved.set(key, byWarehouse);
  };
  if (invoice.direction === "SALE") {
    for (const l of invoice.delivery?.lines ?? []) {
      add(l.invoiceLineId ?? l.productId, l.warehouseId, l.quantity);
    }
  } else if (invoice.orderId) {
    const receipts = await prisma.receipt.findMany({
      where: { orderId: invoice.orderId, status: "VALIDATED" },
      select: { lines: { select: { productId: true, warehouseId: true, quantity: true } } },
    });
    for (const r of receipts) for (const l of r.lines) add(l.productId, l.warehouseId, l.quantity);
  }
  const busiest = (byWarehouse?: Map<string, Prisma.Decimal>) =>
    byWarehouse && [...byWarehouse.entries()].sort((a, b) => b[1].comparedTo(a[1]))[0]?.[0];

  const lineWarehouses: Record<string, string> = {};
  for (const l of invoice.lines) {
    if (!l.productId) continue;
    const warehouseId = busiest(moved.get(l.id)) ?? busiest(moved.get(l.productId));
    if (warehouseId) lineWarehouses[l.id] = warehouseId;
  }

  return {
    owed: decimalToString(await balanceOn(side)),
    heldCredit: decimalToString(await balanceOn(oppositeDirection(side))),
    isWalkIn: invoice.customer?.isWalkIn ?? false,
    lineWarehouses,
    discountLeft: decimalToString(discountLeft),
    heldValue: decimalToString(heldValue),
  };
}

/**
 * Throw away a DRAFT credit note.
 *
 * The counterpart to a draft reserving quantity: without this, one abandoned
 * draft would hold its units for ever and the invoice could never be credited
 * again. Draft-only, and that is the whole safety argument — a draft has posted
 * nothing, so there is no ledger entry, no stock movement and no number to
 * strand. A VALIDATED note is corrected, never deleted.
 */
export async function discardCreditNote(id: string) {
  await enforce("invoices:delete");
  const { note, orphaned } = await prisma.$transaction(async (tx) => {
    const note = await tx.invoice.findUnique({
      where: { id },
      select: { type: true, status: true, direction: true, creditsInvoiceId: true },
    });
    if (!note) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (note.type !== "CREDIT_NOTE") throw new InvoiceError("NOT_CREDITABLE");
    if (note.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");
    // Anything filed against the draft goes with it, explicitly — the rows
    // cascade, the stored blobs do not. Same treatment deleteLandedCost gives.
    const orphaned = await deleteAttachmentsFor(tx, "Invoice", id);
    // InvoiceLine cascades on the FK; deleting the note is enough.
    await tx.invoice.delete({ where: { id } });
    return { note, orphaned };
  });
  await removeStoredFiles(orphaned);
  // Where to send the reader next: the invoice it was crediting, on its own side.
  return { direction: note.direction, invoiceId: note.creditsInvoiceId };
}

// Build a DRAFT credit note against a validated invoice. No side effects yet —
// the ledger and stock legs fire at validation, mirroring the invoice flow.
export async function createCreditNote(input: CreditNoteInput) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) => createCreditNoteTx(tx, input, user?.id ?? null));
}

// The body of `createCreditNote`, callable inside a wider transaction — see
// `createReturn`, which builds and posts in one go. `date` is the return's own
// business date; absent means now, as before.
async function createCreditNoteTx(
  tx: Prisma.TransactionClient,
  input: CreditNoteInput,
  userId: string | null,
  date?: Date,
) {
  const invoice = await tx.invoice.findUnique({
    where: { id: input.invoiceId },
    include: {
      lines: true,
      creditNotes: { where: { status: OPEN_CREDIT }, include: { lines: true } },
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
      // re-entered — a credit must reverse at the rate actually charged. That
      // includes the invoice's document-wide discount: without it, crediting
      // one unit of a discounted invoice would hand back more than was taken.
      const amt = lineAmounts(qty, src.unitPrice, src.discountPct, src.taxRate, invoice.discountPct);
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
  const ref = await nextRef(tx, isSale ? "credit-note.sale" : "credit-note.purchase");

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
      discountPct: invoice.discountPct, // inherited — see the line math above
      // The credited invoice's rate, so a credit reverses at exactly the base
      // value that was booked. Crediting at today's rate would leave a
      // residue in base on a document that fully reverses in its own currency.
      exchangeRate: invoice.exchangeRate,
      // Its dollar rate too, but no rate links: a return follows its invoice,
      // not the rate table, so correcting a rate never moves it on its own.
      usdRate: invoice.usdRate,
      subtotal: money(subtotal),
      taxTotal: money(taxTotal),
      total: money(subtotal.plus(taxTotal)),
      ...baseTotals(money(subtotal), money(taxTotal), invoice.exchangeRate),
      note: input.note ?? null,
      // The return's own day when one was given; the column defaults to now.
      ...(date && { date }),
      userId,
      lines: { create: lines },
    },
    include: invoiceInclude,
  });
}

export type CreditNoteValidateOptions = {
  // The restock decision, re-confirmed at validation. Undefined keeps whatever
  // the draft was created with.
  returnToStock?: boolean;
  // Where returned goods land, per line. Keyed by InvoiceLine id. This is the
  // validate dialog's answer, so it OVERRIDES the line's stored warehouse: the
  // builder's pick is a default carried on the draft, and validation is the last
  // moment anyone can correct it before the stock actually moves.
  lineWarehouses?: Record<string, string>;
  // Whole-note fallback, for callers that have nothing per-line to say.
  warehouseId?: string | null;
  // Settle the resulting credit in CASH straight away, out of / into this
  // account. Null or absent leaves it on the الآجل ledger as a running credit
  // against the party's next document — which is the right answer often enough
  // that it stays the default, but not so often that it can be assumed. See the
  // Refunds section for what "cash" means on each side.
  refundAccountId?: string | null;
  // How much of it to pay back now. Absent = all of it (the validate dialog's
  // "they settled it there and then"); the return screen sends what was typed.
  refundAmount?: string;
  // The cash leg's paperwork and day, when it has them.
  refundDate?: string;
  externalRef?: string;
};

// DRAFT → VALIDATED for a credit note. The side-effect hinge: reverses the
// balance and, if the goods came back, moves the stock.
//
// The restock decision is settled HERE, not at creation. It's the flag that
// moves stock, and until validation no stock has moved — so a note raised as a
// money-only credit can still become a real return (and back again) right up to
// the irreversible step. The builder sets an initial value; the validate dialog
// shows it again and may flip it.
/**
 * Throws unless every line of this DRAFT note is still within what its parent
 * invoice has left to credit, counting the OTHER validated notes against it.
 *
 * Split out rather than inlined because it is the second half of a pair: the
 * builder's check answers "can this be drafted", this one answers "is it still
 * true", and they must use the same `creditableOf` arithmetic or they will
 * disagree about a part-credited line.
 */
async function assertStillCreditable(
  tx: Prisma.TransactionClient,
  noteId: string,
  note: { creditsInvoiceId: string | null; lines: { creditsLineId: string | null; quantity: Prisma.Decimal }[] },
) {
  // A note with no parent credits nothing, so there is nothing to overrun.
  if (!note.creditsInvoiceId) return;
  const parent = await tx.invoice.findUnique({
    where: { id: note.creditsInvoiceId },
    include: {
      lines: true,
      // This note is still DRAFT so it could not match anyway; excluding it by
      // id keeps that true if the status check above ever moves.
      creditNotes: {
        where: { status: "VALIDATED", id: { not: noteId } },
        include: { lines: true },
      },
    },
  });
  if (!parent) return;

  const progress = creditableOf(parent.lines, parent.creditNotes);
  // Summed per invoice line first: one note may credit the same line twice, and
  // checking the picks individually would let two halves overrun together.
  const wanted = new Map<string, Prisma.Decimal>();
  for (const l of note.lines) {
    if (!l.creditsLineId) continue;
    wanted.set(l.creditsLineId, (wanted.get(l.creditsLineId) ?? ZERO).plus(l.quantity));
  }
  for (const [lineId, qty] of wanted) {
    if (qty.greaterThan(progress.get(lineId)?.remaining ?? ZERO)) {
      throw new InvoiceError("CREDIT_MISMATCH");
    }
  }
}

export async function validateCreditNote(id: string, opts: CreditNoteValidateOptions = {}) {
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  return prisma.$transaction(
    async (tx) => (await validateCreditNoteTx(tx, id, opts, user?.id ?? null)).note,
  );
}

/**
 * A return in one step: build it, post it, and pay back whatever cash was
 * agreed — one transaction, so a return that fails anywhere (stock, cash, a
 * walk-in with no cash leg) leaves nothing behind. There is no draft: the
 * screen shows every figure before Confirm, and drafts left lying around used
 * to hold returnable quantity silently.
 *
 * Needs both rights, because it does both jobs.
 */
export async function createReturn(input: ReturnInput) {
  await enforce("invoices:create");
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  const userId = user?.id ?? null;
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id: input.invoiceId },
      select: { date: true },
    });
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
    const date = input.date ? new Date(input.date) : undefined;
    if (date) {
      // By day, like the refund floor: a return typed on the invoice's own day
      // is fine whatever the clock said when the invoice was saved.
      if (beforeDay(date, invoice.date)) throw new InvoiceError("RETURN_BEFORE_INVOICE");
      if (beforeDay(new Date(), date)) throw new InvoiceError("RETURN_IN_FUTURE");
    }

    const built = await createCreditNoteTx(tx, input, userId, date);
    return validateCreditNoteTx(
      tx,
      built.id,
      {
        refundAccountId: input.refundAccountId || null,
        // An account with nothing typed means "no cash"; the walk-in rule in
        // validation still insists on all of it for the counter's customer.
        refundAmount: input.refundAmount ?? "0",
        refundDate: input.date,
        externalRef: input.externalRef,
      },
      userId,
    );
  });
}

// The body of `validateCreditNote`, callable inside a wider transaction.
async function validateCreditNoteTx(
  tx: Prisma.TransactionClient,
  id: string,
  opts: CreditNoteValidateOptions,
  userId: string | null,
) {
  const note = await tx.invoice.findUnique({
    where: { id },
    include: { lines: true, customer: { select: { isWalkIn: true } } },
  });
  if (!note) throw new InvoiceError("INVOICE_NOT_FOUND");
  if (note.type !== "CREDIT_NOTE") throw new InvoiceError("NOT_CREDITABLE");
  if (note.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");
  // What is still creditable, RECOMPUTED at the moment the credit becomes
  // real. `createCreditNote` checks this too, but its answer goes stale the
  // instant another draft is raised: a draft deliberately does not reserve
  // quantity (nothing in the system can discard one, so a reservation would
  // wedge the invoice for good), so two drafts can each claim the same unit
  // and only one of them may be let through. Without this, three drafts of a
  // whole invoice validated into three times the credit.
  await assertStillCreditable(tx, id, note);
  // The sale's invariant, mirrored. Validating a credit note puts the party
  // IN CREDIT until the money is handed back, and a store credit standing
  // against the party every stranger shares is money the next stranger can
  // spend. So for the counter's customer the cash leg is not optional:
  // `refundAccountId` names the drawer it comes out of, in this same
  // transaction. `refundAtCounter` is the way this is normally reached.
  if (note.customer?.isWalkIn && !opts.refundAccountId) {
    throw new InvoiceError("WALK_IN_REQUIRES_PAYMENT");
  }

  const returnToStock = opts.returnToStock ?? note.returnToStock;
  // Each line answers for itself: a return can perfectly well have two parts
  // going back to one warehouse and three to another, which is how they left.
  // `lineWarehouses` wins: it's the answer given at validation, which is later
  // than the builder's and is the one the user is looking at when the stock
  // moves. The line's stored warehouse is the fallback for callers that say
  // nothing; `warehouseId` is the last-resort whole-note fallback.
  const warehouseOf = (line: { id: string; warehouseId: string | null }) =>
    opts.lineWarehouses?.[line.id] ?? line.warehouseId ?? opts.warehouseId ?? null;
  if (returnToStock && note.lines.some((l) => l.productId && !warehouseOf(l))) {
    throw new InvoiceError("WAREHOUSE_REQUIRED");
  }

  // Keep the stored lines honest about where the goods went — or that they
  // went nowhere, when the note ends up money-only.
  if (returnToStock) {
    for (const l of note.lines) {
      const warehouseId = warehouseOf(l);
      if (l.productId && warehouseId && l.warehouseId !== warehouseId) {
        await tx.invoiceLine.update({ where: { id: l.id }, data: { warehouseId } });
      }
    }
  } else if (note.lines.some((l) => l.warehouseId)) {
    await tx.invoiceLine.updateMany({ where: { invoiceId: id }, data: { warehouseId: null } });
  }

  let lineNets = ZERO;
  let taxTotal = ZERO;
  for (const l of note.lines) {
    lineNets = lineNets.plus(l.lineSubtotal);
    taxTotal = taxTotal.plus(l.lineTax);
  }
  const isSale = note.direction === "SALE";
  // Goods sold at 1000 and let off 50 later come back for 950: the return
  // carries its share of the invoice's late discounts (#21) and takes it out of
  // its own subtotal, so the ledger, the refund cap and the margin report all
  // see what the customer was actually charged. Worked out here, at the moment
  // the return becomes real, against the invoice as it stands.
  let lateDiscount = ZERO;
  if (isSale && note.creditsInvoiceId) {
    await lockInvoice(tx, note.creditsInvoiceId);
    const parent = await tx.invoice.findUniqueOrThrow({
      where: { id: note.creditsInvoiceId },
      select: {
        total: true,
        lateDiscount: true,
        creditNotes: {
          where: { id: { not: note.id } },
          select: { status: true, total: true, lateDiscount: true },
        },
      },
    });
    lateDiscount = discountShareOf(money(lineNets.plus(taxTotal)), parent);
  }
  const subtotal = money(lineNets).minus(lateDiscount);
  const total = money(subtotal.plus(taxTotal));
  // Own sequence, SALE only — a purchase credit note is the VENDOR's document,
  // recorded not issued, exactly like a vendor bill.
  const number = isSale ? await nextRef(tx, "credit-note.number") : null;

  const updated = await tx.invoice.update({
    where: { id },
    data: {
      status: "VALIDATED",
      number,
      returnToStock,
      subtotal,
      taxTotal: money(taxTotal),
      total,
      ...baseTotals(subtotal, money(taxTotal), note.exchangeRate),
      lateDiscount,
      lateDiscountBase: money(lateDiscount.times(note.exchangeRate)),
      validatedAt: new Date(),
    },
  });

  // آجل leg: the balance comes DOWN by the credited amount. ADJUSTMENT, not
  // SETTLEMENT — no cash was involved, which is what SETTLEMENT records.
  // `overflow: "CROSS"`: if the invoice is already settled there is nothing
  // left to credit against, and the remainder opens on the OPPOSITE side —
  // the party is now our creditor, which is exactly right. That credit is
  // discharged by a refund (cash), either immediately below when the user
  // said so, or later via `refundCreditNote` — or simply carried against their
  // next document.
  if (total.greaterThan(0)) {
    const side = isSale ? "RECEIVABLE" : "PAYABLE";
    const row = await postCreditEntry(tx, {
      counterpartyId: note.customerId,
      currency: note.currency,
      direction: side,
      type: "ADJUSTMENT",
      amountDelta: total.negated(),
      overflow: "CROSS",
      sourceType: "CREDIT_NOTE",
      sourceId: note.id,
      // The return's own date, so a backdated return sits where it happened on
      // the statement — the same rule the invoice's ACCRUED entry follows.
      valueDate: note.date,
      description: `Credit note ${number ?? note.ref}`,
      userId,
    });
    // The row comes back on the OTHER side only when part of the return
    // crossed — that part is the credit this return opened, and the most any
    // refund on it may ever pay back. See Invoice.creditOpened.
    if (row.direction !== side) {
      updated.creditOpened = money(row.amountDelta);
      await tx.invoice.update({
        where: { id },
        data: { creditOpened: updated.creditOpened },
      });
    }
  }

  // The invoice it returns may now have nothing left to collect.
  if (isSale && note.creditsInvoiceId) await refreshSettledStatus(tx, note.creditsInvoiceId);

  // Stock leg: a sale return comes back IN, a purchase return goes back OUT
  // (which can fail on INSUFFICIENT_STOCK and roll the whole thing back).
  if (returnToStock) {
    for (const l of note.lines) {
      const warehouseId = warehouseOf(l);
      if (!l.productId || !warehouseId) continue; // free-text lines hold no stock
      await applyMovement(tx, {
        productId: l.productId,
        warehouseId,
        type: isSale ? "SALE_RETURN_IN" : "PURCHASE_RETURN_OUT",
        qtyDelta: isSale ? l.quantity : l.quantity.negated(),
        sourceType: "CREDIT_NOTE",
        sourceId: note.id,
        userId,
      });
    }
  }

  // Cash leg, when the user said the money actually moved. It runs LAST and in
  // this same transaction, because it can only see the credit the ADJUSTMENT
  // above just created — and because a refund must not outlive a validation
  // that later fails on INSUFFICIENT_STOCK.
  //
  // The amount defaults to everything the note has genuinely put the party in
  // credit by. The return screen may ask for less (`refundAmount`), leaving the
  // rest as credit; asking for more is OVER_REFUND from `postRefund`, which
  // rolls the whole return back. The counter's customer always gets it all —
  // credit left on the party every stranger shares is the thing to avoid.
  if (opts.refundAccountId) {
    const refundable = Prisma.Decimal.min(
      await openCreditOf(tx, note.customerId, note.currency, refundDirection(note.direction)),
      refundRoomOf(updated),
    );
    const amount =
      opts.refundAmount === undefined || note.customer?.isWalkIn
        ? refundable
        : money(dec(opts.refundAmount));
    if (amount.greaterThan(0)) {
      const { cashTxnId } = await postRefund(
        tx,
        note.id,
        updated,
        {
          accountId: opts.refundAccountId,
          amount: amount.toString(),
          date: opts.refundDate,
          externalRef: opts.externalRef,
        },
        userId,
      );
      // Re-read: `updated` was fetched before the refund posted, so its
      // `refundedAmount` still says zero. Returning it would have this
      // function report a note as unrefunded in the very call that refunded
      // it — the caller's own receipt would contradict the ledger.
      return { note: await tx.invoice.findUniqueOrThrow({ where: { id: note.id } }), cashTxnId };
    }
  }

  return { note: updated, cashTxnId: null };
}

// ===========================================================================
// Refunds (استرداد نقدي) — cash moving against a credit note, BOTH directions.
//
// A validated credit note reverses part of an invoice on the آجل ledger. When
// that invoice was already PAID, there is nothing left on that side to reverse,
// so the remainder CROSSES to the other side as a positive position — and that
// position is a real debt somebody owes in cash:
//
//   SALE      the customer's RECEIVABLE runs out, opening a PAYABLE → WE owe
//             THEM. Refunding pays cash OUT (REFUND_OUT), floor-guarded.
//   PURCHASE  the vendor's PAYABLE runs out, opening a RECEIVABLE → THEY owe
//             US. Refunding takes cash IN (REFUND_IN) — we return goods we
//             already paid for, and the vendor sends the money back.
//
// Both then post an ordinary SETTLEMENT against that crossed position. The only
// things that differ are the sign of the cash leg and which ledger direction is
// read, so the two share every line below rather than being written twice — the
// purchase half used to simply not exist, which is why returning goods on a paid
// vendor invoice left the money nowhere.
//
// Capped by BOTH the credit still outstanding on the ledger AND the credit this
// note itself opened (less what it already refunded), so neither an over-refund,
// a double refund nor a refund of somebody else's credit is possible.
// ===========================================================================

// What a return may still pay back: the credit IT opened, less what has already
// gone back. Not the return's total — a return that only came off what the party
// owed put nobody in credit, and refunding it would hand out credit some OTHER
// document opened (a payment kept on account, another return).
function refundRoomOf(note: { creditOpened: Prisma.Decimal; refundedAmount: Prisma.Decimal }) {
  return Prisma.Decimal.max(note.creditOpened.minus(note.refundedAmount), ZERO);
}

// Which ledger a note's credit lives on. A sale credits the customer's
// receivable; a purchase credits the vendor's payable.
function refundDirection(noteDirection: "SALE" | "PURCHASE") {
  return noteDirection === "SALE" ? ("RECEIVABLE" as const) : ("PAYABLE" as const);
}

// The credit currently outstanding in a currency (0 when the party is square or
// still owes us). `direction` names the side the ORIGINAL invoice sat on, so the
// credit that reverses it lives on the OPPOSITE side: a credit note against a
// paid sale leaves us owing the customer, which is a PAYABLE.
//
// This used to read the negative part of `direction`'s own balance. Buckets no
// longer go negative — `postCreditEntry` crosses the overflow instead — so the
// figure is now simply the other bucket's balance, read as it stands.
async function openCreditOf(
  tx: Prisma.TransactionClient,
  counterpartyId: string,
  currency: Currency,
  direction: "RECEIVABLE" | "PAYABLE",
): Promise<Prisma.Decimal> {
  const bal = await tx.creditBalance.findUnique({
    where: {
      counterpartyId_currency_direction: {
        counterpartyId,
        currency,
        direction: oppositeDirection(direction),
      },
    },
    select: { balance: true },
  });
  const balance = bal?.balance ?? ZERO;
  return balance.greaterThan(0) ? balance : ZERO;
}

// How much cash can still move on this credit note right now — the lesser of the
// outstanding credit on the ledger and the note's unrefunded total. Drives the
// Refund button's visibility and the dialog's prefilled amount; "0" for anything
// that can't be refunded (wrong type/status, or the party is square).
/**
 * The cash actually handed back against a credit note, for its settlement tab.
 *
 * Read off the ledger by `sourceType`/`sourceId` rather than through a relation,
 * because a refund has none: `refundCreditNote` writes an AccountTransaction and
 * moves `refundedAmount`, and deliberately creates no PaymentAllocation — a
 * refund is not an allocation against the note. Which meant, until this tab
 * existed, that a refund could be recorded and then never seen again on the
 * document it settled.
 *
 * `amountDelta` comes back signed as the ledger stores it (out on a sale, in on
 * a purchase); the row builder reads the direction off that sign.
 */
export async function listCreditNoteRefunds(noteId: string) {
  await enforce("invoices:read");
  return prisma.accountTransaction.findMany({
    where: { sourceType: "CREDIT_NOTE_REFUND", sourceId: noteId },
    select: {
      id: true,
      ref: true,
      externalRef: true,
      valueDate: true,
      amountDelta: true,
      amountDeltaBase: true,
      exchangeRate: true,
      account: { select: { id: true, name: true, nameEn: true } },
    },
    orderBy: { valueDate: "asc" },
  });
}

export async function getCreditNoteRefundable(id: string): Promise<string> {
  await enforce("invoices:read");
  const note = await prisma.invoice.findUnique({
    where: { id },
    select: {
      type: true,
      direction: true,
      status: true,
      customerId: true,
      currency: true,
      total: true,
      refundedAmount: true,
      creditOpened: true,
    },
  });
  if (!note || note.type !== "CREDIT_NOTE" || note.status !== "VALIDATED") {
    return decimalToString(ZERO);
  }
  const credit = await openCreditOf(
    prisma,
    note.customerId,
    note.currency,
    refundDirection(note.direction),
  );
  const noteRoom = refundRoomOf(note);
  return decimalToString(Prisma.Decimal.min(credit, noteRoom));
}

/**
 * The same floor as `refundFloor`, as a `YYYY-MM-DD` string for the refund
 * dialog's date input — so the picker greys out the days the service would
 * reject rather than letting one be chosen and bounced.
 *
 * Null when there is nothing to bound (not a credit note, or it has no date and
 * no parent), which the input reads as "no minimum".
 */
export async function getCreditNoteRefundFloor(id: string): Promise<string | null> {
  await enforce("invoices:read");
  const note = await prisma.invoice.findUnique({
    where: { id },
    select: { type: true, date: true, creditsInvoiceId: true },
  });
  if (!note || note.type !== "CREDIT_NOTE") return null;
  const floor = await refundFloor(prisma, note);
  return floor ? floor.toISOString().slice(0, 10) : null;
}

// The fields a refund needs off the note. Selected once and shared, so the
// standalone entry point and the validate-time one can't drift apart.
const refundNoteSelect = {
  type: true,
  direction: true,
  status: true,
  customerId: true,
  currency: true,
  ref: true,
  number: true,
  total: true,
  refundedAmount: true,
  refundedAmountBase: true,
  creditOpened: true,
  exchangeRate: true,
  // The note's own date and the invoice it credits, both only so the refund can
  // be date-checked: cash cannot leave before the credit that justifies it
  // exists, nor before the cash it is reversing came in. See `refundFloor`.
  date: true,
  creditsInvoiceId: true,
} satisfies Prisma.InvoiceSelect;

type RefundNote = Prisma.InvoiceGetPayload<{ select: typeof refundNoteSelect }>;

/**
 * Post one refund inside an EXISTING transaction. Both legs plus the note's
 * running refunded totals — the whole money movement, and the only place it
 * happens.
 *
 * It takes an open `tx` rather than opening its own because validating a credit
 * note can refund in the same breath (the user is asked at that moment whether
 * the vendor actually sent the money back). A refund posted in a second
 * transaction could survive a validation that then rolled back, leaving cash
 * against a draft note.
 *
 * `status` is NOT checked here: at validate time the note is being moved to
 * VALIDATED in this very transaction, so the row on disk still reads DRAFT.
 * Callers gate on status themselves.
 */
/**
 * The earliest day a refund on this note may be dated.
 *
 * Cash cannot be handed back before the events that justify it: the credit note
 * itself, and the customer's payments against the invoice it credits. A refund
 * dated ahead of the receipt it reverses reads, on any statement, as money going
 * out before it ever came in — which is what the payments tab was showing (a
 * credit note refunded on the 6th against a payment banked on the 7th).
 *
 * Null when there is nothing to be ahead of. Only VALIDATED notes get here, so
 * the note's own date is always part of it in practice.
 */
async function refundFloor(
  tx: Prisma.TransactionClient,
  note: { date: Date; creditsInvoiceId: string | null },
): Promise<Date | null> {
  const dates: Date[] = [note.date];
  if (note.creditsInvoiceId) {
    const paid = await tx.paymentAllocation.findMany({
      where: { invoiceId: note.creditsInvoiceId },
      select: { cashTxn: { select: { valueDate: true } } },
    });
    for (const a of paid) if (a.cashTxn) dates.push(a.cashTxn.valueDate);
  }
  return dates.reduce<Date | null>((max, d) => (!max || d > max ? d : max), null);
}

/**
 * Compared by DAY, not by instant. A payment entered without a date is stamped
 * at the moment it was typed, while a refund dated through the picker arrives at
 * midnight — so an instant comparison would reject refunding on the very day the
 * money came in, which is the commonest case there is.
 */
function beforeDay(candidate: Date, floor: Date) {
  const day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return day(candidate) < day(floor);
}

async function postRefund(
  tx: Prisma.TransactionClient,
  noteId: string,
  note: RefundNote,
  input: { accountId: string; amount: string; date?: string; note?: string; externalRef?: string },
  userId: string | null,
) {
  const isSale = note.direction === "SALE";
  const direction = refundDirection(note.direction);

  const account = await tx.bankAccount.findUnique({
    where: { id: input.accountId },
    select: { currency: true },
  });
  if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");
  // Settled in the credit's own currency, so the account must match it — no
  // cross-currency guessing on a refund. (A landed-cost payment does allow it,
  // because there the rate is typed in and visible; here nobody is asked.)
  if (account.currency !== note.currency) throw new InvoiceError("CURRENCY_MISMATCH");

  const amount = money(dec(input.amount));
  const credit = await openCreditOf(tx, note.customerId, note.currency, direction);
  const maxRefund = Prisma.Decimal.min(credit, refundRoomOf(note));
  if (amount.greaterThan(maxRefund)) throw new InvoiceError("OVER_REFUND");

  const valueDate = input.date ? new Date(input.date) : null;
  // Ordering, checked against the same instant the ledger will actually record:
  // an undated refund is posted "now", and now can still be earlier than a
  // forward-dated payment.
  const floor = await refundFloor(tx, note);
  if (floor && beforeDay(valueDate ?? new Date(), floor)) {
    // The floor comes back as the `YYYY-MM-DD` the picker speaks, so the message
    // names a day the user can actually select.
    throw new InvoiceError("REFUND_BEFORE_SETTLEMENT", floor.toISOString().slice(0, 10));
  }
  const label = `Refund ${note.number ?? note.ref}`;
  // Measured at the NOTE's frozen rate: a refund reverses a credit that was
  // itself booked against the invoice's rate, so measuring it at today's rate
  // would leave a residue in base on a document that fully reverses in its own
  // currency.
  const refundBase = toBase(amount, note.exchangeRate);

  // Cash leg. OUT on a sale (we hand money back, floor-guarded like any
  // withdrawal); IN on a purchase (the vendor returns what we paid).
  const cashTxn = await postTransaction(tx, {
    accountId: input.accountId,
    type: isSale ? "REFUND_OUT" : "REFUND_IN",
    amountDelta: isSale ? amount.negated() : amount,
    counterpartyId: note.customerId,
    sourceType: "CREDIT_NOTE_REFUND",
    sourceId: noteId,
    valueDate,
    description: input.note ?? label,
    externalRef: input.externalRef ?? null,
    userId,
    exchangeRate: note.exchangeRate,
  });

  // آجل leg: pay down the credit we owe them, on the side it actually sits on.
  //
  // The credit note crossed the overflow to `oppositeDirection(direction)` as a
  // positive position, so a refund is now an ORDINARY settlement of an ordinary
  // debt — a negative delta against a positive balance, needing no escape hatch.
  // `maxRefund` above already caps it at the open credit, and postCreditEntry's
  // own floor holds independently, so a partial refund simply leaves a smaller
  // positive balance behind.
  await postCreditEntry(tx, {
    counterpartyId: note.customerId,
    currency: note.currency,
    direction: oppositeDirection(direction),
    type: "SETTLEMENT",
    amountDelta: amount.negated(),
    cashTxnId: cashTxn.id,
    sourceType: "CREDIT_NOTE_REFUND",
    sourceId: noteId,
    description: label,
    userId,
    exchangeRate: note.exchangeRate,
  });

  const updated = await tx.invoice.update({
    where: { id: noteId },
    data: {
      refundedAmount: money(note.refundedAmount.plus(amount)),
      refundedAmountBase: note.refundedAmountBase.plus(refundBase),
    },
  });
  return { ...updated, cashTxnId: cashTxn.id };
}

// Settle cash against a validated credit note, either direction. See the section
// header for what "either direction" means to the signs.
export async function refundCreditNote(input: RefundInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const note = await tx.invoice.findUnique({
      where: { id: input.creditNoteId },
      select: refundNoteSelect,
    });
    if (!note) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (note.type !== "CREDIT_NOTE" || note.status !== "VALIDATED") {
      throw new InvoiceError("NOT_REFUNDABLE");
    }
    return postRefund(tx, input.creditNoteId, note, input, user?.id ?? null);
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
  // In BASE currency, not `order.currency` — the lines it sums were converted
  // and landed-uplifted at receipt time. See ReceiptDetail for the long version.
  totalValue: string;
  baseCurrency: Currency;
};

function receiptValue(lines: ReceiptRow["lines"]): Prisma.Decimal {
  return lines.reduce((sum, l) => sum.plus(l.quantity.times(l.unitCost)), ZERO);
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
  const baseCurrency = await getBaseCurrency();
  const rows: ReceiptListRow[] = raw.map((r) => ({
    ...r,
    itemCount: r.lines.length,
    totalQty: r.lines.reduce((s, l) => s.plus(l.quantity), ZERO).toString(),
    totalValue: money(receiptValue(r.lines)).toString(),
    baseCurrency,
  }));
  return { rows, total };
}

// Names for the loose product/warehouse ids on a stock document's lines.
async function resolveLabels(productIds: string[], warehouseIds: string[]) {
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
function productMarkings(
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
  unitCost: string | null; // receipts only — a delivery moves no money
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
  // `orderCurrency` is what the PO and vendor invoice are denominated in — the
  // 760 USD that was agreed. `baseCurrency` is what `unitCost` and `totalValue`
  // below are actually IN, because `receivePurchaseOrder` converts to base and
  // applies the landed uplift before storing (see the comment on that function).
  //
  // Conflating them is the bug this field pair exists to prevent: the detail
  // page used to format base-currency figures with the order's currency label,
  // so a 760 USD purchase read as "$8,073" — which is 760 × 9.0 × 1.180409, a
  // perfectly correct LYD figure wearing a dollar sign.
  // ---------------------------------------------------------------------------
  orderCurrency: Currency;
  baseCurrency: Currency;
  // Both frozen at receipt time. Together they explain the whole distance
  // between the invoice figure and the cost booked to stock:
  //   unitCost = orderNetUnit × exchangeRate × landedRate
  exchangeRate: string;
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
    baseCurrency: await getBaseCurrency(),
    exchangeRate: receipt.exchangeRate.toString(),
    landedRate: receipt.landedRate.toString(),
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

// ===========================================================================
// Ref generation
// ===========================================================================

// ---------------------------------------------------------------------------
// Dashboard aggregates.
// ---------------------------------------------------------------------------

/**
 * Open invoices (validated, not fully paid), split by direction and grouped by
 * currency: count, outstanding (total − paidAmount) and how many are past due.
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

const DAY_MS = 86_400_000;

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
    },
  });

  const zero = () => new Prisma.Decimal(0);
  const sale = new Map<Currency, OpenInvoiceBucket>();
  const purchase = new Map<Currency, OpenInvoiceBucket>();

  for (const r of rows) {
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

    const balance = new Prisma.Decimal(r.total).minus(r.paidAmount);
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
      customer: { select: { id: true, name: true, displayName: true } },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    ref: r.number ?? r.ref,
    currency: r.currency,
    balance: decimalToString(new Prisma.Decimal(r.total).minus(r.paidAmount)),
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
 * CONFIRMED is exactly that state — DRAFT reserves nothing and DELIVERED is
 * terminal — so this is a status count rather than a line-by-line comparison of
 * ordered against received.
 */
export async function getOpenOrderSummary() {
  await enforce("invoices:read");
  const rows = await prisma.order.groupBy({
    by: ["direction"],
    where: { status: "CONFIRMED" },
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
 * chase, and it is the same CONFIRMED predicate so the list and the count can
 * never disagree about what "open" means.
 */
export async function listOpenOrders(take = 10) {
  await enforce("invoices:read");
  const rows = await prisma.order.findMany({
    where: { status: "CONFIRMED" },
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
      direction: true,
      status: true,
      currency: true,
      total: true,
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

import "server-only";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import {
  FxError,
  MEASURE_CURRENCY,
  getBaseCurrency,
  rateOn,
  rateRowOn,
  resolveRate,
  toBase,
} from "@/lib/fx";
import { plusMain, toMain } from "@/lib/measure";
import { lineAmounts } from "@/lib/purchase-cost";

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
      | "LANDED_COST_NO_USD" // a change after receipt needs every USD figure (books 3d)
      | "LANDED_COST_PAID" // cash has moved against it; it can no longer be edited or deleted
      | "DUPLICATE_LINE" // one submission settled the same cost twice
      | "VENDOR_REQUIRED" // "the vendor paid it" needs a vendor on the invoice
      | "RATE_REQUIRED" // a cross-currency amount arrived without an exchange rate
      | "MIXED_CURRENCIES" // one payment tried to settle invoices in different currencies
      | "SALE_MUST_BE_USD" // a sale order outside USD that is not an existing draft's own
      | "ROUNDING_TOO_LARGE", // the counter's cash is further from the total than rounding explains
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

export const ZERO = new Prisma.Decimal(0);
export const ONE = new Prisma.Decimal(1);
const HUNDRED = new Prisma.Decimal(100);
export const dec = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
export const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2);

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
export async function documentRates(
  currency: Currency,
  date: Date,
  supplied?: string | null,
  previous?: {
    exchangeRate: Prisma.Decimal;
    rateId: string | null;
    usdRate: Prisma.Decimal | null;
    usdRateId: string | null;
  } | null,
  /** "1 main = N of `currency`", as the forms send it. */
  perMain?: string | null,
) {
  const base = await getBaseCurrency();
  if (perMain && currency !== MEASURE_CURRENCY) {
    return ratesFromPerMain(currency, date, perMain, base, previous ?? null);
  }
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
 * `documentRates` for a rate typed as "1 main = N". The typed figure is compared
 * at the six places the screen showed, so an untouched prefill keeps the saved
 * document's rates or the table's own rows, and only a real edit is hand-typed.
 */
async function ratesFromPerMain(
  currency: Currency,
  date: Date,
  perMain: string,
  base: Currency,
  previous: NonNullable<Parameters<typeof documentRates>[3]> | null,
) {
  const n = parsePerMain(perMain);
  const same = (rate: Prisma.Decimal, usdRate: Prisma.Decimal | null) =>
    usdRate !== null && usdRate.dividedBy(rate).toDecimalPlaces(6).equals(n);

  if (previous && same(previous.exchangeRate, previous.usdRate)) {
    const { exchangeRate, rateId, usdRate, usdRateId } = previous;
    return { exchangeRate, rateId, usdRate, usdRateId };
  }
  const [row, usd] = await Promise.all([rateRowOn(currency, date), rateRowOn(MEASURE_CURRENCY, date)]);
  if (row && usd && same(row.rate, usd.rate)) {
    return { exchangeRate: row.rate, rateId: row.id, usdRate: usd.rate, usdRateId: usd.id };
  }
  // The books' own currency is 1 to itself, so the typed figure IS its rate to
  // the main one; any other currency is placed against the day's main rate.
  if (currency === base) {
    return { exchangeRate: new Prisma.Decimal(1), rateId: null, usdRate: n, usdRateId: null };
  }
  if (!usd) throw new FxError("NO_RATE", MEASURE_CURRENCY);
  return {
    exchangeRate: usd.rate.dividedBy(n).toDecimalPlaces(6),
    rateId: null,
    usdRate: usd.rate,
    usdRateId: usd.id,
  };
}

/** A typed rate as a positive number, or RATE_REQUIRED. */
function parsePerMain(value: string): Prisma.Decimal {
  const n = /^\d+(\.\d+)?$/.test(value.trim()) ? new Prisma.Decimal(value.trim()).toDecimalPlaces(6) : ZERO;
  if (n.lessThanOrEqualTo(0)) throw new InvoiceError("RATE_REQUIRED");
  return n;
}

/**
 * The rates money moves at against a document, resolved once per payment.
 *
 * There is ONE rate and the person types it: how much of the account's currency
 * one unit of the document's currency buys. On a document in the main currency
 * that rate also says what the cash is worth, so $100 paid as 700 LYD brings in
 * exactly $100 of dinars, whatever the rate list says that day.
 */
export async function settlementRates(
  tx: Prisma.TransactionClient,
  args: {
    documentCurrency: Currency;
    accountCurrency: Currency;
    rate: Prisma.Decimal;
    on: Date;
  },
) {
  const accountToBase = await rateOn(args.accountCurrency, args.on, tx);
  return {
    invoiceToAccount: args.rate,
    accountToBase,
    /** What to value the cash at; null leaves it to the rate list. */
    usdRate:
      args.documentCurrency === MEASURE_CURRENCY && args.accountCurrency !== MEASURE_CURRENCY
        ? args.rate.times(accountToBase).toDecimalPlaces(6)
        : null,
  };
}

/**
 * `settlementRates` for a payment. Every invoice in one payment must share a
 * currency: one real cash movement cannot settle a USD invoice and an LYD one
 * at a single rate, and pretending otherwise would mis-state one of them.
 */
export async function paymentRates(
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
  const documentCurrency = [...currencies][0] ?? args.accountCurrency;
  return settlementRates(tx, {
    documentCurrency,
    accountCurrency: args.accountCurrency,
    rate: resolveRate(documentCurrency, args.accountCurrency, args.suppliedRate),
    on: args.on,
  });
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
export function paymentFx(args: {
  amount: Prisma.Decimal;
  /** Rate from the invoice's currency into the account's. 1 when they match. */
  invoiceToAccount: Prisma.Decimal;
  /** Rate from the account's currency into base. 1 when the account is base. */
  accountToBase: Prisma.Decimal;
  /** The rate the obligation was booked at — the invoice's frozen rate. */
  invoiceToBase: Prisma.Decimal;
  /**
   * The payment's USD rate — its cash movement's own, so the allocation and
   * the ledger row can never disagree — and the invoice's.
   */
  usdRate: Prisma.Decimal | null;
  invoiceUsdRate: Prisma.Decimal | null;
  direction: "SALE" | "PURCHASE";
  /** The cash that really moved, when it was rounded at the counter. */
  cash?: Prisma.Decimal;
}) {
  const cash = args.cash ?? money(args.amount.times(args.invoiceToAccount));
  const amountBase = toBase(cash, args.accountToBase);
  const bookedBase = toBase(args.amount, args.invoiceToBase);
  const delta = amountBase.minus(bookedBase);
  // The same gap in USD: what the settlement was worth in dollars against what
  // the obligation was booked at in dollars. Unknown if either side is.
  const amountMain = toMain(amountBase, args.usdRate);
  const bookedMain = toMain(bookedBase, args.invoiceUsdRate);
  const deltaMain = amountMain && bookedMain && amountMain.minus(bookedMain);
  return {
    cash,
    amountBase,
    // The effective invoice→base rate this settlement happened at, frozen on the
    // allocation so the row explains its own base figure.
    exchangeRate: args.invoiceToAccount.times(args.accountToBase),
    fxGainLossBase: args.direction === "SALE" ? delta : delta.negated(),
    amountMain,
    fxGainLossMain: deltaMain && (args.direction === "SALE" ? deltaMain : deltaMain.negated()),
  };
}

/** The frozen base totals that accompany a document's own-currency totals. */
export function baseTotals(
  subtotal: Prisma.Decimal,
  taxTotal: Prisma.Decimal,
  rate: Prisma.Decimal,
  usdRate: Prisma.Decimal | null,
) {
  const subtotalBase = toBase(subtotal, rate);
  const taxTotalBase = toBase(taxTotal, rate);
  // Measured in USD at the document's usdRate (lib/measure.ts), summed the
  // same way so the three agree.
  const subtotalMain = toMain(subtotalBase, usdRate);
  const taxTotalMain = toMain(taxTotalBase, usdRate);
  return {
    subtotalBase,
    taxTotalBase,
    // Summed from the two rather than converting the grand total, so the three
    // base figures agree with each other exactly — a reader who adds the first
    // two must land on the third.
    totalBase: subtotalBase.plus(taxTotalBase),
    subtotalMain,
    taxTotalMain,
    totalMain: plusMain(subtotalMain, taxTotalMain),
  };
}

// Which source line a physical pick fulfils, for the `invoiceLineId`/`orderLineId`
// reconciliation columns. The pickers group by PRODUCT (and `receivableOf`
// deliberately aggregates duplicate lines for the same product into one figure),
// so a pick is only attributable when that product occupies exactly ONE line.
// Where a product appears twice the link stays null rather than guessing — both
// columns are nullable precisely because the attribution can be genuinely
// ambiguous, and a wrong link is worse than none for reconciliation.
export function soleLineByProduct(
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

// Default page size for the order form's server-side product search. Thousands
// of SKUs make shipping the whole catalog to the client untenable, so the picker
// queries one page at a time (search + pagination) instead.
export const SELLABLE_PAGE_SIZE = 20;

export const orderInclude = {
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
      exchangeRate: true,
      usdRate: true,
      delivery: { select: { ref: true, deliveredAt: true } },
    },
  },
  receipts: {
    select: { id: true, ref: true, receivedAt: true, status: true },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.OrderInclude;

export const invoiceInclude = {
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
          account: { select: { id: true, name: true, nameEn: true, currency: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  },
  // Live late discounts (#21), for the payments tab. Undone ones stay on the
  // statement, where the reversal explains them.
  discounts: {
    where: { cancelledAt: null },
    select: { id: true, amount: true, amountMain: true, date: true, note: true, rounding: true },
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
      // The credit note's own frozen dollar figure — what the main-currency view
      // of the parent invoice subtracts, rather than re-converting `total`.
      totalMain: true,
      refundedAmount: true,
      // The refund's own frozen dollar figure, for the same reason: the exchange
      // gain or loss survives the restatement.
      refundedAmountMain: true,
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

// --- Printable stock documents ----------------------------------------------

// The postal identity of a counterparty — the list selects are deliberately thin,
// so the printable reads pull the full block.
export const partySelect = {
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

export const DAY_MS = 86_400_000;

export { lineAmounts };

import "server-only";
import { Prisma, type Currency, type RateType } from "@/lib/generated/prisma/client";
import {
  FxError,
  bankRateForDay,
  MEASURE_CURRENCY,
  getBaseCurrency,
  rateOn,
  rateRowOn,
  resolveRate,
  toBase,
} from "@/lib/fx";
import { plusUsd, toUsd } from "@/lib/measure";
import { businessDayStart } from "@/lib/reports/period";
import { getSettings } from "@/modules/settings/service";
import { lineAmounts } from "@/lib/purchase-cost";
import { paymentRatesNeedMethod } from "../payment-defaults";

export { paymentRatesNeedMethod };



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
      | "MIXED_CURRENCIES" // one payment tried to settle invoices in different currencies
      | "PAYMENT_METHOD_REQUIRED" // a USD debt paid in dinars must say cash or transfer
      | "NO_BANK_RATE_TODAY" // a transfer, and no USD bank rate entered on its day
      | "SALE_MUST_BE_USD" // a sale order outside USD that is not an existing draft's own
      | "COUNTER_MUST_BE_LYD" // a transfer on a counter sale that is not in base currency
      | "BANK_RATE_CHANGED", // the screen's bank rate is no longer the one the server would use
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
 *
 * A customer paying a USD debt in dinars says HOW (Phase 1c, Decisions 4–6):
 * cash at the cash rate in force, a transfer at its day's bank rate (مصرف). The
 * rate comes from the table and a typed one is ignored. `cashInvoiceToAccount`
 * is the cash rate for the same pair either way — what `paymentFx` measures the
 * bank rate difference against. Purchases, the counter and every other pair
 * keep the supplied rate, with no method.
 */
/**
 * Refuse a transfer struck at a bank rate the server would no longer use
 * (Phase 1c): the screen sends the bank rate it showed (`shown`) — today's —
 * and if a new one was entered since, the dinar figures on that screen are
 * stale. Only judged for a transfer dated today (business timezone): a
 * backdated one settles at its own day's rate, which the screen never showed.
 * Absent `shown` (a caller with no screen) is not checked. Compared as
 * numbers, so "7.5" and "7.500000" agree; something not a number never does.
 */
export async function assertShownBankRate(
  shown: string | null | undefined,
  rate: Prisma.Decimal,
  on: Date,
  now: Date = new Date(),
) {
  if (shown == null) return;
  const { timezone } = await getSettings();
  if (businessDayStart(on, timezone).getTime() !== businessDayStart(now, timezone).getTime()) return;
  let same = false;
  try {
    same = new Prisma.Decimal(shown).equals(rate);
  } catch {
    same = false;
  }
  if (!same) throw new InvoiceError("BANK_RATE_CHANGED");
}

export async function paymentRates(
  tx: Prisma.TransactionClient,
  args: {
    allocations: { invoiceId: string }[];
    accountCurrency: Currency;
    suppliedRate?: string | null;
    rateType?: RateType | null;
    /** The bank rate the payment screen showed — see `assertShownBankRate`. */
    shownRate?: string | null;
    /**
     * Whether this payment may be asked cash-or-transfer at all: a customer
     * paying. Not a vendor payment, and not the counter, which derives its rate
     * from the sale it settles in the same transaction.
     */
    askMethod: boolean;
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

  if (!args.askMethod || !paymentRatesNeedMethod(invoiceCurrency, args.accountCurrency)) {
    return {
      invoiceCurrency,
      // The negotiated leg: what the invoice's currency bought in the account's.
      invoiceToAccount: resolveRate(invoiceCurrency, args.accountCurrency, args.suppliedRate),
      // The measurement leg: what the account's currency is worth in base today.
      accountToBase: await rateOn(args.accountCurrency, args.on, tx),
      rateType: null,
      cashInvoiceToAccount: null,
    };
  }

  if (!args.rateType) throw new InvoiceError("PAYMENT_METHOD_REQUIRED");
  // Always the CASH table rate — the one the cash row's usdRate is read at.
  const cash = await rateOn(invoiceCurrency, args.on, tx);
  let invoiceToAccount = cash;
  if (args.rateType === "BANK") {
    const bank = await bankRateForDay(tx, args.on);
    if (!bank) throw new InvoiceError("NO_BANK_RATE_TODAY");
    await assertShownBankRate(args.shownRate, bank, args.on);
    invoiceToAccount = bank;
  }
  return {
    invoiceCurrency,
    invoiceToAccount,
    accountToBase: await rateOn(args.accountCurrency, args.on, tx),
    rateType: args.rateType,
    cashInvoiceToAccount: cash,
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
  /** How it was paid, when a method applies (see `paymentRates`). */
  rateType?: RateType | null;
  /** The cash rate for the same pair, when a method applies. */
  cashInvoiceToAccount?: Prisma.Decimal | null;
}) {
  const cash = money(args.amount.times(args.invoiceToAccount));
  const amountBase = toBase(cash, args.accountToBase);
  const bookedBase = toBase(args.amount, args.invoiceToBase);
  // A transfer brings in more dinars than the debt was worth at the cash rate.
  // That gap is the bank rate difference (Decision 8), not FX: booked on its
  // own and taken out of both FX figures. In base it is the dinars above the
  // cash-rate value; in USD that gap at the payment's usdRate.
  const bankRateDiffBase =
    args.rateType === "BANK" && args.cashInvoiceToAccount
      ? toBase(cash.minus(money(args.amount.times(args.cashInvoiceToAccount))), args.accountToBase)
      : null;
  const bankRateDiffUsd = bankRateDiffBase && toUsd(bankRateDiffBase, args.usdRate);
  const delta = amountBase.minus(bookedBase).minus(bankRateDiffBase ?? 0);
  // The same gap in USD: what the settlement was worth in dollars against what
  // the obligation was booked at in dollars. Unknown if either side is.
  const amountUsd = toUsd(amountBase, args.usdRate);
  const bookedUsd = toUsd(bookedBase, args.invoiceUsdRate);
  const deltaUsd = amountUsd && bookedUsd && amountUsd.minus(bookedUsd).minus(bankRateDiffUsd ?? 0);
  return {
    cash,
    amountBase,
    // The effective invoice→base rate this settlement happened at, frozen on the
    // allocation so the row explains its own base figure.
    exchangeRate: args.invoiceToAccount.times(args.accountToBase),
    fxGainLossBase: args.direction === "SALE" ? delta : delta.negated(),
    amountUsd,
    fxGainLossUsd: deltaUsd && (args.direction === "SALE" ? deltaUsd : deltaUsd.negated()),
    bankRateDiffBase,
    bankRateDiffUsd,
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
  const subtotalUsd = toUsd(subtotalBase, usdRate);
  const taxTotalUsd = toUsd(taxTotalBase, usdRate);
  return {
    subtotalBase,
    taxTotalBase,
    // Summed from the two rather than converting the grand total, so the three
    // base figures agree with each other exactly — a reader who adds the first
    // two must land on the third.
    totalBase: subtotalBase.plus(taxTotalBase),
    subtotalUsd,
    taxTotalUsd,
    totalUsd: plusUsd(subtotalUsd, taxTotalUsd),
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

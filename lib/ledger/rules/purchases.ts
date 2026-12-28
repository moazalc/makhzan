import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { cents, credit, currencyPerMain, debit, requireCost, requireMain, usdHeld } from "./lines";
import { RuleError, type RuleEntry, type RuleLine } from "./types";

const ZERO = new Prisma.Decimal(0);

/**
 * Splits a vendor invoice's USD subtotal between goods (lines with a product)
 * and everything else, in proportion to each line's own subtotal, so a
 * document discount spreads evenly. With every line at 0 it is all goods.
 */
export function splitPurchaseSubtotal(
  subtotalMain: Prisma.Decimal,
  lines: { productId: string | null; lineSubtotal: Prisma.Decimal }[],
): { goodsMain: Prisma.Decimal; otherMain: Prisma.Decimal } {
  const all = lines.reduce((s, l) => s.plus(l.lineSubtotal), ZERO);
  if (all.isZero()) return { goodsMain: subtotalMain, otherMain: ZERO };
  const goods = lines.filter((l) => l.productId).reduce((s, l) => s.plus(l.lineSubtotal), ZERO);
  const goodsMain = cents(subtotalMain.times(goods).div(all));
  return { goodsMain, otherMain: subtotalMain.minus(goodsMain) };
}

export type VendorInvoiceFacts = {
  invoiceId: string;
  /** Invoice.date */
  date: Date;
  /** Invoice.customerId (the vendor on a purchase) */
  vendorId: string;
  /** Invoice.currency */
  currency: Currency;
  /** Invoice.exchangeRate */
  exchangeRate: Prisma.Decimal;
  /** Invoice.usdRate */
  usdRate: Prisma.Decimal | null;
  /** Invoice.total */
  total: Prisma.Decimal;
  /** Invoice.subtotalMain */
  subtotalMain: Prisma.Decimal | null;
  /** Invoice.taxTotalMain */
  taxTotalMain: Prisma.Decimal | null;
  /** Invoice.totalMain */
  totalMain: Prisma.Decimal | null;
  /** InvoiceLine rows: productId and lineSubtotal */
  lines: { productId: string | null; lineSubtotal: Prisma.Decimal }[];
};

/**
 * Validating a vendor invoice: goods go in transit, free-text lines straight
 * to cost of goods sold, tax to tax, and the whole owed to the vendor.
 */
export function validateVendorInvoice(f: VendorInvoiceFacts): RuleEntry {
  const totalMain = requireMain(f.totalMain, "Invoice.totalMain");
  const subtotalMain = requireMain(f.subtotalMain, "Invoice.subtotalMain");
  const taxMain = requireMain(f.taxTotalMain, "Invoice.taxTotalMain");
  if (!subtotalMain.plus(taxMain).eq(totalMain)) {
    throw new RuleError("INVALID_FACTS", "Invoice.totalMain is not subtotalMain + taxTotalMain");
  }
  const { goodsMain, otherMain } = splitPurchaseSubtotal(subtotalMain, f.lines);
  const rate = currencyPerMain(f.currency, f.exchangeRate, f.usdRate);
  return {
    date: f.date,
    sourceType: "INVOICE",
    sourceId: f.invoiceId,
    lines: [
      ...debit({ system: "goodsInTransit" }, goodsMain, usdHeld(goodsMain)),
      ...debit({ system: "cogs" }, otherMain, usdHeld(otherMain)),
      ...debit({ system: "tax" }, taxMain, usdHeld(taxMain)),
      ...credit({ system: "payables" }, totalMain, { amount: f.total, currency: f.currency, rate }, { counterpartyId: f.vendorId }),
    ],
  };
}

/** A left-over in transit of this much or less is rounding; more is a stock difference. */
export const TRANSIT_ROUNDING_LIMIT_USD = new Prisma.Decimal("1.00");

export type ReceiptFacts = {
  receiptId: string;
  /** Receipt.receivedAt */
  date: Date;
  /** ReceiptLine rows */
  lines: {
    productId: string;
    /** ReceiptLine.quantity */
    quantity: Prisma.Decimal;
    /** ReceiptLine.unitCostMain */
    unitCostMain: Prisma.Decimal | null;
  }[];
  /** Set only on the receipt that completes the order: USD left in transit for this invoice before it. */
  transitLeftMain?: Prisma.Decimal | null;
};

/**
 * Receiving moves goods from transit to stock at each line's cost. The receipt
 * that completes the order clears everything left in transit; the gap to the
 * stock value is rounding up to $1.00, otherwise a stock difference.
 */
export function receiveGoods(f: ReceiptFacts): RuleEntry {
  const stockLines: RuleLine[] = [];
  let stockMain = ZERO;
  for (const l of f.lines) {
    const usd = cents(l.quantity.times(requireCost(l.unitCostMain, "ReceiptLine.unitCostMain")));
    stockMain = stockMain.plus(usd);
    stockLines.push(...debit({ system: "stock" }, usd, usdHeld(usd), { productId: l.productId }));
  }

  let transitMain = stockMain;
  let gapLines: RuleLine[] = [];
  if (f.transitLeftMain !== null && f.transitLeftMain !== undefined) {
    transitMain = f.transitLeftMain;
    const gap = transitMain.minus(stockMain);
    const account = gap.abs().lte(TRANSIT_ROUNDING_LIMIT_USD) ? "rounding" : "stockDifferences";
    gapLines = debit({ system: account }, gap, usdHeld(gap));
  }

  return {
    date: f.date,
    sourceType: "RECEIPT",
    sourceId: f.receiptId,
    lines: [...stockLines, ...gapLines, ...credit({ system: "goodsInTransit" }, transitMain, usdHeld(transitMain))],
  };
}

export type LandedCostFacts = {
  landedCostId: string;
  /** LandedCost.date */
  date: Date;
  /** LandedCostLine rows */
  lines: {
    /** LandedCostLine.amount, in its currency */
    amount: Prisma.Decimal;
    /** LandedCostLine.currency */
    currency: Currency;
    /** LandedCostLine.exchangeRate */
    exchangeRate: Prisma.Decimal;
    /** LandedCostLine.usdRate */
    usdRate: Prisma.Decimal | null;
    /** LandedCostLine.amountMain */
    amountMain: Prisma.Decimal | null;
  }[];
};

/** Entering a landed cost: Dr goods in transit, Cr landed costs to pay, each line at its USD. */
export function enterLandedCost(f: LandedCostFacts): RuleEntry {
  let total = ZERO;
  const owed: RuleLine[] = [];
  for (const l of f.lines) {
    const usd = requireMain(l.amountMain, "LandedCostLine.amountMain");
    total = total.plus(usd);
    owed.push(
      ...credit({ system: "landedCostsToPay" }, usd, {
        amount: l.amount,
        currency: l.currency,
        rate: currencyPerMain(l.currency, l.exchangeRate, l.usdRate),
      }),
    );
  }
  return {
    date: f.date,
    sourceType: "LANDED_COST",
    sourceId: f.landedCostId,
    lines: [...debit({ system: "goodsInTransit" }, total, usdHeld(total)), ...owed],
  };
}

/**
 * The USD share of a landed-cost line settled by a payment. A cumulative curve
 * (the whole line's USD once fully paid) makes instalments add up exactly.
 */
export function landedShareMain(a: {
  lineAmount: Prisma.Decimal;
  lineAmountMain: Prisma.Decimal;
  paidBefore: Prisma.Decimal;
  paying: Prisma.Decimal;
}): Prisma.Decimal {
  const c = (x: Prisma.Decimal) =>
    x.gte(a.lineAmount) ? a.lineAmountMain : cents(a.lineAmountMain.times(x).div(a.lineAmount));
  return c(a.paidBefore.plus(a.paying)).minus(c(a.paidBefore));
}

export type LandedCostPaymentFacts = {
  paymentId: string;
  /** the cash row's or credit entry's valueDate */
  date: Date;
  /** LandedCostPayment.lineAmount: the slice settled, in the line's own currency */
  lineAmount: Prisma.Decimal;
  /** LandedCostLine.currency */
  lineCurrency: Currency;
  /** LandedCostLine.exchangeRate (the line's booked rate) */
  lineExchangeRate: Prisma.Decimal;
  /** LandedCostLine.usdRate (the line's booked rate) */
  lineUsdRate: Prisma.Decimal | null;
  /** landedShareMain(...): the USD this payment settles at the line's booked rate */
  bookedMain: Prisma.Decimal;
  /** LandedCostPayment.amountMain */
  amountMain: Prisma.Decimal | null;
  paidFrom:
    | {
        method: "CASH";
        /** AccountTransaction.accountId */
        bankAccountId: string;
        /** BankAccount.currency (the account's) */
        currency: Currency;
        /** AccountTransaction.amountDelta, absolute value */
        amount: Prisma.Decimal;
        /** AccountTransaction.exchangeRate */
        exchangeRate: Prisma.Decimal;
        /** AccountTransaction.usdRate */
        usdRate: Prisma.Decimal | null;
      }
    | {
        method: "VENDOR";
        /** CreditEntry.counterpartyId */
        vendorId: string;
        /** CreditEntry.currency */
        currency: Currency;
        /** CreditEntry.amountDelta, absolute value */
        amount: Prisma.Decimal;
        /** CreditEntry.exchangeRate */
        exchangeRate: Prisma.Decimal;
        /** CreditEntry.usdRate */
        usdRate: Prisma.Decimal | null;
      };
};

/**
 * Paying a landed cost clears the liability at its booked USD. Cash (or the
 * vendor's payables, when the vendor fronted it) moves at the payment's USD;
 * the gap is realised FX.
 */
export function landedCostPayment(f: LandedCostPaymentFacts): RuleEntry {
  const paidMain = requireMain(f.amountMain, "LandedCostPayment.amountMain");
  const lineRate = currencyPerMain(f.lineCurrency, f.lineExchangeRate, f.lineUsdRate);
  const p = f.paidFrom;
  const paidHeld = { amount: p.amount, currency: p.currency, rate: currencyPerMain(p.currency, p.exchangeRate, p.usdRate) };
  const fx = f.bookedMain.minus(paidMain);

  const paidLines =
    p.method === "CASH"
      ? credit({ cash: p.bankAccountId }, paidMain, paidHeld, { bankAccountId: p.bankAccountId })
      : credit({ system: "payables" }, paidMain, paidHeld, { counterpartyId: p.vendorId });

  return {
    date: f.date,
    sourceType: "LANDED_COST_PAYMENT",
    sourceId: f.paymentId,
    lines: [
      ...debit({ system: "landedCostsToPay" }, f.bookedMain, { amount: f.lineAmount, currency: f.lineCurrency, rate: lineRate }),
      ...paidLines,
      ...credit({ system: "realisedFx" }, fx, usdHeld(fx)),
    ],
  };
}

export type AdjustLandedCostFacts = {
  adjustmentId: string;
  /** LandedCostAdjustment.date */
  date: Date;
  lines: { productId: string; stockMain: Prisma.Decimal; cogsMain: Prisma.Decimal }[];
  /** Posted out of transit only when fullyReceived; 0 otherwise. */
  remainderMain: Prisma.Decimal;
  fullyReceived: boolean;
  /** What leaves goods in transit: the sum of stock and cost of goods sold, plus the remainder when fully received. */
  transitMain: Prisma.Decimal;
};

/**
 * A landed cost changed after goods were received: each product's share goes
 * to stock (still on hand) and cost of goods sold (already sold), against goods
 * in transit. A negative delta flips every side.
 */
export function adjustLandedCost(f: AdjustLandedCostFacts): RuleEntry {
  const productLines: RuleLine[] = [];
  for (const l of f.lines) {
    productLines.push(
      ...debit({ system: "stock" }, l.stockMain, usdHeld(l.stockMain), { productId: l.productId }),
      ...debit({ system: "cogs" }, l.cogsMain, usdHeld(l.cogsMain), { productId: l.productId }),
    );
  }
  let remainderLines: RuleLine[] = [];
  if (f.fullyReceived) {
    const account = f.remainderMain.abs().lte(TRANSIT_ROUNDING_LIMIT_USD) ? "rounding" : "stockDifferences";
    remainderLines = debit({ system: account }, f.remainderMain, usdHeld(f.remainderMain));
  }
  return {
    date: f.date,
    sourceType: "LANDED_COST_ADJUSTMENT",
    sourceId: f.adjustmentId,
    lines: [...productLines, ...remainderLines, ...credit({ system: "goodsInTransit" }, f.transitMain, usdHeld(f.transitMain))],
  };
}

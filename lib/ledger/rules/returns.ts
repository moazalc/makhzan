import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { cents, credit, currencyPerUsd, debit, requireCost, requireUsd, usdHeld } from "./lines";
import { RuleError, type RuleEntry } from "./types";

const ZERO = new Prisma.Decimal(0);

export type CreditNoteFacts = {
  /** Invoice.id of the credit note */
  noteId: string;
  /** Invoice.date */
  date: Date;
  /** SALE for a customer return, PURCHASE for a vendor return */
  direction: "SALE" | "PURCHASE";
  /** Invoice.customerId (the customer or vendor) */
  counterpartyId: string;
  /** Invoice.currency */
  currency: Currency;
  /** Invoice.exchangeRate */
  exchangeRate: Prisma.Decimal;
  /** Invoice.usdRate */
  usdRate: Prisma.Decimal | null;
  /** Invoice.total, note currency */
  total: Prisma.Decimal;
  /** Invoice.creditOpened: the part of `total` that crossed to the other side */
  creditOpened: Prisma.Decimal;
  /** Invoice.subtotalUsd */
  subtotalUsd: Prisma.Decimal | null;
  /** Invoice.taxTotalUsd */
  taxTotalUsd: Prisma.Decimal | null;
  /** Invoice.totalUsd */
  totalUsd: Prisma.Decimal | null;
  /** Invoice.bankRateDiffUsd; null/0 except bank-priced counter returns */
  bankRateDiffUsd: Prisma.Decimal | null;
  /** The note's return movements; [] when nothing went back to stock */
  stockLines: {
    /** StockMovement.productId */
    productId: string;
    /** |StockMovement.qtyDelta| */
    quantity: Prisma.Decimal;
    /** StockMovement.unitCostUsd */
    unitCostUsd: Prisma.Decimal | null;
  }[];
};

const CENT = new Prisma.Decimal("0.01");

/**
 * The USD of the part of a credit note that crossed to the other side
 * (`creditOpened`), out of the note's stored `totalUsd`. Shared by the note and
 * its refunds so both clear the same figure.
 *
 * The stored totalUsd sums separately rounded parts, so converting the crossed
 * amount on its own can land a cent either side of it. A fully crossed note
 * takes the stored total, which leaves no kept part and no stray cent. On a
 * split note, a side that holds an amount but rounds to 0.00 USD takes 0.01
 * from the other side, so no held amount is dropped; a note under 0.02 USD
 * cannot be split that way and is refused.
 */
export function crossedUsdOf(n: {
  currency: Currency;
  exchangeRate: Prisma.Decimal;
  usdRate: Prisma.Decimal | null;
  total: Prisma.Decimal;
  creditOpened: Prisma.Decimal;
  totalUsd: Prisma.Decimal | null;
}): Prisma.Decimal {
  const totalUsd = requireUsd(n.totalUsd, "Invoice.totalUsd");
  if (n.creditOpened.isNegative() || n.creditOpened.greaterThan(n.total)) {
    throw new RuleError("INVALID_FACTS", "Invoice.creditOpened is outside the note's total");
  }
  if (n.creditOpened.isZero()) return ZERO;
  if (n.creditOpened.equals(n.total)) return totalUsd;
  currencyPerUsd(n.currency, n.exchangeRate, n.usdRate); // MISSING_USD on a non-USD note with no usdRate
  const raw = n.currency === "USD" ? n.creditOpened : cents(n.creditOpened.times(n.exchangeRate).div(n.usdRate!));
  let crossedUsd = Prisma.Decimal.min(Prisma.Decimal.max(raw, ZERO), totalUsd);
  const crossedEmpty = crossedUsd.isZero();
  const keptEmpty = totalUsd.minus(crossedUsd).isZero();
  if (crossedEmpty || keptEmpty) {
    if (totalUsd.lessThan(CENT.times(2))) {
      throw new RuleError("INVALID_FACTS", "the note is too small in USD to split between kept and crossed");
    }
    crossedUsd = crossedEmpty ? CENT : totalUsd.minus(CENT);
  }
  return crossedUsd;
}

/**
 * A validated credit note, sales lines and stock lines in one entry.
 * Sale: Dr salesReturns / bankRateDifference / tax, Cr receivables (what reduced
 * the debt) and customerCredit (what crossed); stock back in at its movement
 * cost (Dr stock, Cr cogs). Purchase: the mirror, with the price-vs-cost gap on
 * cogs.
 */
export function creditNote(f: CreditNoteFacts): RuleEntry {
  const sale = f.direction === "SALE";
  const totalUsd = requireUsd(f.totalUsd, "Invoice.totalUsd");
  const subtotalUsd = requireUsd(f.subtotalUsd, "Invoice.subtotalUsd");
  const taxUsd = requireUsd(f.taxTotalUsd, "Invoice.taxTotalUsd");
  const gapUsd = f.bankRateDiffUsd ?? ZERO;
  if (!totalUsd.equals(subtotalUsd.plus(taxUsd))) {
    throw new RuleError("INVALID_FACTS", "Invoice.totalUsd is not subtotalUsd + taxTotalUsd");
  }
  if (!sale && !gapUsd.isZero()) {
    throw new RuleError("INVALID_FACTS", "a purchase credit note has a bank rate difference");
  }

  const rate = currencyPerUsd(f.currency, f.exchangeRate, f.usdRate);
  const crossedUsd = crossedUsdOf(f);
  const keptUsd = totalUsd.minus(crossedUsd);
  const tags = { counterpartyId: f.counterpartyId };
  const keptHeld = { amount: f.total.minus(f.creditOpened), currency: f.currency, rate };
  const crossedHeld = { amount: f.creditOpened, currency: f.currency, rate };

  // Stock at the movement cost, one line per movement.
  const stock = f.stockLines.map((l) => ({
    productId: l.productId,
    usd: cents(l.quantity.times(requireCost(l.unitCostUsd, "StockMovement.unitCostUsd"))),
  }));
  const stockUsd = stock.reduce((sum, l) => sum.plus(l.usd), ZERO);

  if (sale) {
    return {
      date: f.date,
      sourceType: "CREDIT_NOTE",
      sourceId: f.noteId,
      lines: [
        ...debit({ system: "salesReturns" }, subtotalUsd.minus(gapUsd), usdHeld(subtotalUsd.minus(gapUsd))),
        ...debit({ system: "bankRateDifference" }, gapUsd, usdHeld(gapUsd)),
        ...debit({ system: "tax" }, taxUsd, usdHeld(taxUsd)),
        ...credit({ system: "receivables" }, keptUsd, keptHeld, tags),
        ...credit({ system: "customerCredit" }, crossedUsd, crossedHeld, tags),
        ...stock.flatMap((l) => [
          ...debit({ system: "stock" }, l.usd, usdHeld(l.usd), { productId: l.productId }),
          ...credit({ system: "cogs" }, l.usd, usdHeld(l.usd), { productId: l.productId }),
        ]),
      ],
    };
  }

  return {
    date: f.date,
    sourceType: "CREDIT_NOTE",
    sourceId: f.noteId,
    lines: [
      ...debit({ system: "payables" }, keptUsd, keptHeld, tags),
      ...debit({ system: "receivables" }, crossedUsd, crossedHeld, tags),
      ...credit({ system: "tax" }, taxUsd, usdHeld(taxUsd)),
      ...stock.flatMap((l) => credit({ system: "stock" }, l.usd, usdHeld(l.usd), { productId: l.productId })),
      // Price credited vs cost of the goods sent back: a negative difference flips to a debit.
      ...credit({ system: "cogs" }, subtotalUsd.minus(stockUsd), usdHeld(subtotalUsd.minus(stockUsd))),
    ],
  };
}

export type RefundFacts = {
  /** AccountTransaction.id of the refund */
  cashTxnId: string;
  /** AccountTransaction.valueDate */
  date: Date;
  /** The credit note's Invoice.direction: SALE refunds a customer, PURCHASE is refunded by a vendor */
  direction: "SALE" | "PURCHASE";
  /** Invoice.customerId of the note (the customer or vendor) */
  counterpartyId: string;
  /** AccountTransaction.accountId */
  bankAccountId: string;
  /**
   * Invoice.currency of the note. postRefund refuses an account in another
   * currency, so this is also BankAccount.currency and the cash amount is in it.
   */
  currency: Currency;
  /** AccountTransaction.amountDelta (signed: < 0 on a SALE refund, > 0 on a PURCHASE refund) */
  cashAmount: Prisma.Decimal;
  /** AccountTransaction.exchangeRate */
  cashExchangeRate: Prisma.Decimal;
  /** AccountTransaction.usdRate */
  cashUsdRate: Prisma.Decimal | null;
  /** AccountTransaction.amountDeltaUsd */
  cashUsd: Prisma.Decimal | null;
  /** Invoice.total of the note */
  total: Prisma.Decimal;
  /** Invoice.creditOpened of the note */
  creditOpened: Prisma.Decimal;
  /** Invoice.totalUsd of the note */
  totalUsd: Prisma.Decimal | null;
  /** Invoice.exchangeRate of the note */
  exchangeRate: Prisma.Decimal;
  /** Invoice.usdRate of the note */
  usdRate: Prisma.Decimal | null;
  /**
   * Invoice.refundedAmount of the note as it stood before this refund, i.e.
   * the sum of |AccountTransaction.amountDelta| over the note's earlier
   * CREDIT_NOTE_REFUND cash rows. Not the stored column read after the fact,
   * which already includes this refund and any later one.
   */
  refundedBefore: Prisma.Decimal;
};

/**
 * Cash handed back (sale) or received back (purchase) against the credit a
 * return opened. Sale: Dr customerCredit, Cr cash. Purchase: Dr cash, Cr
 * receivables. The party side clears at the note's booked USD along a
 * cumulative curve over the crossed amount (crossedUsdOf), so refunds that add
 * up to the credit opened clear exactly the USD the note booked. Cash moves at
 * its own USD; the gap is realised FX.
 */
export function creditNoteRefund(f: RefundFacts): RuleEntry {
  const sale = f.direction === "SALE";
  const cashUsd = requireUsd(f.cashUsd, "AccountTransaction.amountDeltaUsd").abs();
  if (!(sale ? f.cashAmount.lessThan(0) : f.cashAmount.greaterThan(0))) {
    throw new RuleError("INVALID_FACTS", "the refund's cash moves the wrong way");
  }
  if (f.creditOpened.lessThanOrEqualTo(0)) {
    throw new RuleError("INVALID_FACTS", "the note opened no credit to refund");
  }
  const amount = f.cashAmount.abs();
  if (f.refundedBefore.lessThan(0) || f.refundedBefore.plus(amount).greaterThan(f.creditOpened)) {
    throw new RuleError("INVALID_FACTS", "the refund is more than the credit the note opened");
  }
  const crossedUsd = crossedUsdOf(f);
  const c = (x: Prisma.Decimal) =>
    x.gte(f.creditOpened) ? crossedUsd : cents(crossedUsd.times(x).div(f.creditOpened));
  const partyUsd = c(f.refundedBefore.plus(amount)).minus(c(f.refundedBefore));
  const partyHeld = { amount, currency: f.currency, rate: currencyPerUsd(f.currency, f.exchangeRate, f.usdRate) };
  const cashHeld = {
    amount,
    currency: f.currency,
    rate: currencyPerUsd(f.currency, f.cashExchangeRate, f.cashUsdRate),
  };
  const cash = { cash: f.bankAccountId };
  const tags = { counterpartyId: f.counterpartyId };
  const cashTags = { bankAccountId: f.bankAccountId };

  const lines = sale
    ? [
        ...debit({ system: "customerCredit" }, partyUsd, partyHeld, tags),
        ...credit(cash, cashUsd, cashHeld, cashTags),
        // Dr party = Cr cash + Cr fx; a negative gap flips to a debit.
        ...credit({ system: "realisedFx" }, partyUsd.minus(cashUsd), usdHeld(partyUsd.minus(cashUsd))),
      ]
    : [
        ...debit(cash, cashUsd, cashHeld, cashTags),
        ...credit({ system: "receivables" }, partyUsd, partyHeld, tags),
        // Dr cash = Cr party + Cr fx.
        ...credit({ system: "realisedFx" }, cashUsd.minus(partyUsd), usdHeld(cashUsd.minus(partyUsd))),
      ];
  return { date: f.date, sourceType: "CREDIT_NOTE_REFUND", sourceId: f.cashTxnId, lines };
}

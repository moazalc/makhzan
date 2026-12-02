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
  /** Invoice.counterpartyId */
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
  if (f.creditOpened.isNegative() || f.creditOpened.greaterThan(f.total)) {
    throw new RuleError("INVALID_FACTS", "Invoice.creditOpened is outside the note's total");
  }
  // The stored totalUsd sums separately rounded parts, so converting the crossed
  // amount on its own can land a cent either side of it. A fully crossed note
  // takes the stored total, which leaves no kept part and no stray cent.
  let crossedUsd: Prisma.Decimal;
  if (f.creditOpened.isZero()) crossedUsd = ZERO;
  else if (f.creditOpened.equals(f.total)) crossedUsd = totalUsd;
  else {
    const raw = f.currency === "USD" ? f.creditOpened : cents(f.creditOpened.times(f.exchangeRate).div(f.usdRate!));
    crossedUsd = Prisma.Decimal.min(Prisma.Decimal.max(raw, ZERO), totalUsd);
  }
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
  direction: "SALE" | "PURCHASE";
  /** Invoice.counterpartyId */
  counterpartyId: string;
  /** AccountTransaction.bankAccountId */
  bankAccountId: string;
  /** BankAccount.currency */
  currency: Currency;
  /** AccountTransaction.amountDelta (signed) */
  cashAmount: Prisma.Decimal;
  /** AccountTransaction.exchangeRate */
  cashExchangeRate: Prisma.Decimal;
  /** AccountTransaction.usdRate */
  cashUsdRate: Prisma.Decimal | null;
  /** AccountTransaction.amountDeltaUsd */
  cashUsd: Prisma.Decimal | null;
  /** The SETTLEMENT CreditEntry.amountDelta (signed) */
  creditAmount: Prisma.Decimal;
  /** The SETTLEMENT CreditEntry.exchangeRate */
  creditExchangeRate: Prisma.Decimal;
  /** The SETTLEMENT CreditEntry.usdRate */
  creditUsdRate: Prisma.Decimal | null;
  /** The SETTLEMENT CreditEntry.amountDeltaUsd */
  creditUsd: Prisma.Decimal | null;
};

/**
 * Cash handed back (sale) or received back (purchase) against the credit a
 * return opened. Sale: Dr customerCredit, Cr cash. Purchase: Dr cash, Cr
 * receivables. The gap between the two USD figures is realised FX.
 */
export function creditNoteRefund(f: RefundFacts): RuleEntry {
  const sale = f.direction === "SALE";
  const cashUsd = requireUsd(f.cashUsd, "AccountTransaction.amountDeltaUsd").abs();
  const partyUsd = requireUsd(f.creditUsd, "CreditEntry.amountDeltaUsd").abs();
  const partyHeld = {
    amount: f.creditAmount.abs(),
    currency: f.currency,
    rate: currencyPerUsd(f.currency, f.creditExchangeRate, f.creditUsdRate),
  };
  const cashHeld = {
    amount: f.cashAmount.abs(),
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

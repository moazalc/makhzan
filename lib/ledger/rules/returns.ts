import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { cents, clearedMain, credit, currencyPerMain, debit, requireCost, requireMain, usdHeld } from "./lines";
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
  /** Invoice.subtotalMain */
  subtotalMain: Prisma.Decimal | null;
  /** Invoice.taxTotalMain */
  taxTotalMain: Prisma.Decimal | null;
  /** Invoice.totalMain */
  totalMain: Prisma.Decimal | null;
  /** Invoice.bankRateDiffMain; null/0 except bank-priced counter returns */
  bankRateDiffMain: Prisma.Decimal | null;
  /** The note's return movements; [] when nothing went back to stock */
  stockLines: {
    /** StockMovement.productId */
    productId: string;
    /** |StockMovement.qtyDelta| */
    quantity: Prisma.Decimal;
    /** StockMovement.unitCostMain */
    unitCostMain: Prisma.Decimal | null;
  }[];
};

const CENT = new Prisma.Decimal("0.01");

/**
 * The USD of the part of a credit note that crossed to the other side
 * (`creditOpened`), out of the note's stored `totalMain`. Shared by the note and
 * its refunds so both clear the same figure.
 *
 * The stored totalMain sums separately rounded parts, so converting the crossed
 * amount on its own can land a cent either side of it. A fully crossed note
 * takes the stored total, which leaves no kept part and no stray cent. On a
 * split note, a side that holds an amount but rounds to 0.00 USD takes 0.01
 * from the other side, so no held amount is dropped; a note under 0.02 USD
 * cannot be split that way and is refused.
 */
export function crossedMainOf(n: {
  currency: Currency;
  exchangeRate: Prisma.Decimal;
  usdRate: Prisma.Decimal | null;
  total: Prisma.Decimal;
  creditOpened: Prisma.Decimal;
  totalMain: Prisma.Decimal | null;
}): Prisma.Decimal {
  const totalMain = requireMain(n.totalMain, "Invoice.totalMain");
  if (n.creditOpened.isNegative() || n.creditOpened.greaterThan(n.total)) {
    throw new RuleError("INVALID_FACTS", "Invoice.creditOpened is outside the note's total");
  }
  if (n.creditOpened.isZero()) return ZERO;
  if (n.creditOpened.equals(n.total)) return totalMain;
  currencyPerMain(n.currency, n.exchangeRate, n.usdRate); // MISSING_USD on a non-USD note with no usdRate
  const raw = n.currency === "USD" ? n.creditOpened : cents(n.creditOpened.times(n.exchangeRate).div(n.usdRate!));
  let crossedMain = Prisma.Decimal.min(Prisma.Decimal.max(raw, ZERO), totalMain);
  const crossedEmpty = crossedMain.isZero();
  const keptEmpty = totalMain.minus(crossedMain).isZero();
  if (crossedEmpty || keptEmpty) {
    if (totalMain.lessThan(CENT.times(2))) {
      throw new RuleError("INVALID_FACTS", "the note is too small in USD to split between kept and crossed");
    }
    crossedMain = crossedEmpty ? CENT : totalMain.minus(CENT);
  }
  return crossedMain;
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
  const totalMain = requireMain(f.totalMain, "Invoice.totalMain");
  const subtotalMain = requireMain(f.subtotalMain, "Invoice.subtotalMain");
  const taxMain = requireMain(f.taxTotalMain, "Invoice.taxTotalMain");
  const gapMain = f.bankRateDiffMain ?? ZERO;
  if (!totalMain.equals(subtotalMain.plus(taxMain))) {
    throw new RuleError("INVALID_FACTS", "Invoice.totalMain is not subtotalMain + taxTotalMain");
  }
  if (!sale && !gapMain.isZero()) {
    throw new RuleError("INVALID_FACTS", "a purchase credit note has a bank rate difference");
  }

  const rate = currencyPerMain(f.currency, f.exchangeRate, f.usdRate);
  const crossedMain = crossedMainOf(f);
  const keptMain = totalMain.minus(crossedMain);
  const tags = { counterpartyId: f.counterpartyId };
  const keptHeld = { amount: f.total.minus(f.creditOpened), currency: f.currency, rate };
  const crossedHeld = { amount: f.creditOpened, currency: f.currency, rate };

  // Stock at the movement cost, one line per movement.
  const stock = f.stockLines.map((l) => ({
    productId: l.productId,
    usd: cents(l.quantity.times(requireCost(l.unitCostMain, "StockMovement.unitCostMain"))),
  }));
  const stockMain = stock.reduce((sum, l) => sum.plus(l.usd), ZERO);

  if (sale) {
    return {
      date: f.date,
      sourceType: "CREDIT_NOTE",
      sourceId: f.noteId,
      lines: [
        ...debit({ system: "salesReturns" }, subtotalMain.minus(gapMain), usdHeld(subtotalMain.minus(gapMain))),
        ...debit({ system: "bankRateDifference" }, gapMain, usdHeld(gapMain)),
        ...debit({ system: "tax" }, taxMain, usdHeld(taxMain)),
        ...credit({ system: "receivables" }, keptMain, keptHeld, tags),
        ...credit({ system: "customerCredit" }, crossedMain, crossedHeld, tags),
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
      ...debit({ system: "payables" }, keptMain, keptHeld, tags),
      ...debit({ system: "receivables" }, crossedMain, crossedHeld, tags),
      ...credit({ system: "tax" }, taxMain, usdHeld(taxMain)),
      ...stock.flatMap((l) => credit({ system: "stock" }, l.usd, usdHeld(l.usd), { productId: l.productId })),
      // Price credited vs cost of the goods sent back: a negative difference flips to a debit.
      ...credit({ system: "cogs" }, subtotalMain.minus(stockMain), usdHeld(subtotalMain.minus(stockMain))),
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
  /** Invoice.currency of the note */
  currency: Currency;
  /** What was refunded in the note's currency, and BankAccount.currency, when the cash was in another. */
  amount?: Prisma.Decimal;
  cashCurrency?: Currency;
  /** AccountTransaction.amountDelta (signed: < 0 on a SALE refund, > 0 on a PURCHASE refund) */
  cashAmount: Prisma.Decimal;
  /** AccountTransaction.exchangeRate */
  cashExchangeRate: Prisma.Decimal;
  /** AccountTransaction.usdRate */
  cashUsdRate: Prisma.Decimal | null;
  /** AccountTransaction.amountDeltaMain */
  cashMain: Prisma.Decimal | null;
  /** Invoice.total of the note */
  total: Prisma.Decimal;
  /** Invoice.creditOpened of the note */
  creditOpened: Prisma.Decimal;
  /** Invoice.totalMain of the note */
  totalMain: Prisma.Decimal | null;
  /** Invoice.exchangeRate of the note */
  exchangeRate: Prisma.Decimal;
  /** Invoice.usdRate of the note */
  usdRate: Prisma.Decimal | null;
  /**
   * Invoice.refundedAmount of the note as it stood before this refund, i.e.
   * the sum refunded, in the note's currency, over the note's earlier
   * CREDIT_NOTE_REFUND cash rows. Not the stored column read after the fact,
   * which already includes this refund and any later one.
   */
  refundedBefore: Prisma.Decimal;
};

/**
 * Cash handed back (sale) or received back (purchase) against the credit a
 * return opened. Sale: Dr customerCredit, Cr cash. Purchase: Dr cash, Cr
 * receivables. The party side clears at the note's booked USD along a
 * cumulative curve over the crossed amount (crossedMainOf), so refunds that add
 * up to the credit opened clear exactly the USD the note booked. Cash moves at
 * its own USD; the gap is realised FX.
 */
export function creditNoteRefund(f: RefundFacts): RuleEntry {
  const sale = f.direction === "SALE";
  const cashMain = requireMain(f.cashMain, "AccountTransaction.amountDeltaMain").abs();
  if (!(sale ? f.cashAmount.lessThan(0) : f.cashAmount.greaterThan(0))) {
    throw new RuleError("INVALID_FACTS", "the refund's cash moves the wrong way");
  }
  if (f.creditOpened.lessThanOrEqualTo(0)) {
    throw new RuleError("INVALID_FACTS", "the note opened no credit to refund");
  }
  const amount = f.amount ?? f.cashAmount.abs();
  if (f.refundedBefore.lessThan(0) || f.refundedBefore.plus(amount).greaterThan(f.creditOpened)) {
    throw new RuleError("INVALID_FACTS", "the refund is more than the credit the note opened");
  }
  const partyMain = clearedMain(crossedMainOf(f), f.creditOpened, f.refundedBefore, amount);
  const partyHeld = { amount, currency: f.currency, rate: currencyPerMain(f.currency, f.exchangeRate, f.usdRate) };
  const cashCurrency = f.cashCurrency ?? f.currency;
  const cashHeld = {
    amount: f.cashAmount.abs(),
    currency: cashCurrency,
    rate: currencyPerMain(cashCurrency, f.cashExchangeRate, f.cashUsdRate),
  };
  const cash = { cash: f.bankAccountId };
  const tags = { counterpartyId: f.counterpartyId };
  const cashTags = { bankAccountId: f.bankAccountId };

  const lines = sale
    ? [
        ...debit({ system: "customerCredit" }, partyMain, partyHeld, tags),
        ...credit(cash, cashMain, cashHeld, cashTags),
        // Dr party = Cr cash + Cr fx; a negative gap flips to a debit.
        ...credit({ system: "realisedFx" }, partyMain.minus(cashMain), usdHeld(partyMain.minus(cashMain))),
      ]
    : [
        ...debit(cash, cashMain, cashHeld, cashTags),
        ...credit({ system: "receivables" }, partyMain, partyHeld, tags),
        // Dr cash = Cr party + Cr fx.
        ...credit({ system: "realisedFx" }, cashMain.minus(partyMain), usdHeld(cashMain.minus(partyMain))),
      ];
  return { date: f.date, sourceType: "CREDIT_NOTE_REFUND", sourceId: f.cashTxnId, lines };
}

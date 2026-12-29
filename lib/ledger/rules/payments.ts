import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { credit, currencyPerMain, debit, requireMain, usdHeld } from "./lines";
import { partyLine, type PartyMove } from "./party";
import type { RuleEntry, RuleLine } from "./types";

export type PaymentFacts = {
  /** AccountTransaction.id */
  cashTxnId: string;
  /** AccountTransaction.valueDate */
  date: Date;
  /** Invoice.direction of the allocated invoices: SALE is money in from a customer, PURCHASE is money out to a vendor */
  direction: "SALE" | "PURCHASE";
  /** Invoice.customerId of the allocated invoices */
  counterpartyId: string;
  /** AccountTransaction.accountId */
  bankAccountId: string;
  /** BankAccount.currency */
  accountCurrency: Currency;
  /** AccountTransaction.amountDelta (signed) */
  cashAmount: Prisma.Decimal;
  /** AccountTransaction.rateToMain */
  cashRateToMain: Prisma.Decimal | null;
  /** CreditEntry rows this money opened beyond the invoices: paid over, kept as the party's credit */
  kept?: { move: PartyMove; amountMain: Prisma.Decimal | null; currency: Currency; rateToMain: Prisma.Decimal | null }[];
  allocations: {
    /** PaymentAllocation.amount, invoice currency */
    amount: Prisma.Decimal;
    /** PaymentAllocation.amountMain */
    amountMain: Prisma.Decimal | null;
    /** PaymentAllocation.fxGainLossMain */
    fxGainLossMain: Prisma.Decimal | null;
    /** PaymentAllocation.bankRateDiffMain */
    bankRateDiffMain: Prisma.Decimal | null;
    /** Invoice.currency */
    invoiceCurrency: Currency;
    /** Invoice.rateToMain */
    invoiceRateToMain: Prisma.Decimal | null;
  }[];
};

const ZERO = new Prisma.Decimal(0);

/**
 * One cash transaction paying one or more invoices is one entry. Cash moves at
 * the allocations' USD; the party line is what is left once the bank rate
 * difference and realised FX are taken out (the USD the debt was booked at).
 */
export function invoicePayment(f: PaymentFacts): RuleEntry {
  const sale = f.direction === "SALE";
  const party = { system: sale ? "receivables" : "payables" } as const;
  const tags = { counterpartyId: f.counterpartyId };
  const lines: RuleLine[] = [];
  let cashMain = ZERO;

  for (const a of f.allocations) {
    const amountMain = requireMain(a.amountMain, "PaymentAllocation.amountMain");
    const fx = a.fxGainLossMain ?? ZERO;
    const gap = a.bankRateDiffMain ?? ZERO;
    cashMain = cashMain.plus(amountMain);
    const partyMain = sale ? amountMain.minus(fx).minus(gap) : amountMain.plus(fx).minus(gap);
    const held = {
      amount: a.amount,
      currency: a.invoiceCurrency,
      rate: currencyPerMain(a.invoiceCurrency, a.invoiceRateToMain),
    };
    lines.push(
      ...(sale ? credit(party, partyMain, held, tags) : debit(party, partyMain, held, tags)),
      ...credit({ system: "realisedFx" }, fx, usdHeld(fx)),
      ...(sale
        ? credit({ system: "bankRateDifference" }, gap, usdHeld(gap))
        : debit({ system: "bankRateDifference" }, gap, usdHeld(gap))),
    );
  }

  for (const k of f.kept ?? []) {
    const main = requireMain(k.amountMain, "CreditEntry.amountDeltaMain");
    cashMain = cashMain.plus(main);
    lines.push(...partyLine(k.move, main, k.currency, currencyPerMain(k.currency, k.rateToMain)));
  }

  const cashHeld = {
    amount: f.cashAmount.abs(),
    currency: f.accountCurrency,
    rate: currencyPerMain(f.accountCurrency, f.cashRateToMain),
  };
  const cashTags = { bankAccountId: f.bankAccountId };
  const cashLines = sale
    ? debit({ cash: f.bankAccountId }, cashMain, cashHeld, cashTags)
    : credit({ cash: f.bankAccountId }, cashMain, cashHeld, cashTags);

  return { date: f.date, sourceType: "PAYMENT", sourceId: f.cashTxnId, lines: [...cashLines, ...lines] };
}

import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { credit, currencyPerUsd, debit, requireUsd, usdHeld } from "./lines";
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
  /** AccountTransaction.exchangeRate */
  cashExchangeRate: Prisma.Decimal;
  /** AccountTransaction.usdRate */
  cashUsdRate: Prisma.Decimal | null;
  allocations: {
    /** PaymentAllocation.amount, invoice currency */
    amount: Prisma.Decimal;
    /** PaymentAllocation.amountUsd */
    amountUsd: Prisma.Decimal | null;
    /** PaymentAllocation.fxGainLossUsd */
    fxGainLossUsd: Prisma.Decimal | null;
    /** PaymentAllocation.bankRateDiffUsd */
    bankRateDiffUsd: Prisma.Decimal | null;
    /** Invoice.currency */
    invoiceCurrency: Currency;
    /** Invoice.exchangeRate */
    invoiceExchangeRate: Prisma.Decimal;
    /** Invoice.usdRate */
    invoiceUsdRate: Prisma.Decimal | null;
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
  let cashUsd = ZERO;

  for (const a of f.allocations) {
    const amountUsd = requireUsd(a.amountUsd, "PaymentAllocation.amountUsd");
    const fx = a.fxGainLossUsd ?? ZERO;
    const gap = a.bankRateDiffUsd ?? ZERO;
    cashUsd = cashUsd.plus(amountUsd);
    const partyUsd = sale ? amountUsd.minus(fx).minus(gap) : amountUsd.plus(fx).minus(gap);
    const held = {
      amount: a.amount,
      currency: a.invoiceCurrency,
      rate: currencyPerUsd(a.invoiceCurrency, a.invoiceExchangeRate, a.invoiceUsdRate),
    };
    lines.push(
      ...(sale ? credit(party, partyUsd, held, tags) : debit(party, partyUsd, held, tags)),
      ...credit({ system: "realisedFx" }, fx, usdHeld(fx)),
      ...(sale
        ? credit({ system: "bankRateDifference" }, gap, usdHeld(gap))
        : debit({ system: "bankRateDifference" }, gap, usdHeld(gap))),
    );
  }

  const cashHeld = {
    amount: f.cashAmount.abs(),
    currency: f.accountCurrency,
    rate: currencyPerUsd(f.accountCurrency, f.cashExchangeRate, f.cashUsdRate),
  };
  const cashTags = { bankAccountId: f.bankAccountId };
  const cashLines = sale
    ? debit({ cash: f.bankAccountId }, cashUsd, cashHeld, cashTags)
    : credit({ cash: f.bankAccountId }, cashUsd, cashHeld, cashTags);

  return { date: f.date, sourceType: "PAYMENT", sourceId: f.cashTxnId, lines: [...cashLines, ...lines] };
}

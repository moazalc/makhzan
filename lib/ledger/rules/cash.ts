import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { clearedUsd, credit, currencyPerUsd, debit, requireUsd, usdHeld, usdOf } from "./lines";
import { debitDelta, partyLine, type PartyMove } from "./party";
import { RuleError, type RuleEntry, type RuleLine } from "./types";

/** One AccountTransaction of the transfer. */
type Leg = {
  /** AccountTransaction.accountId */
  bankAccountId: string;
  /** BankAccount.currency */
  currency: Currency;
  /** AccountTransaction.amountDelta (signed) */
  amountDelta: Prisma.Decimal;
  /** AccountTransaction.amountDeltaUsd */
  amountDeltaUsd: Prisma.Decimal | null;
  /** AccountTransaction.exchangeRate */
  exchangeRate: Prisma.Decimal;
  /** AccountTransaction.usdRate */
  usdRate: Prisma.Decimal | null;
};

export type TransferFacts = {
  /** AccountTransfer.id */
  transferId: string;
  /** AccountTransfer.valueDate */
  date: Date;
  /** The TRANSFER_OUT row */
  out: Leg;
  /** The TRANSFER_IN row */
  into: Leg;
};

/**
 * Money between two of our own accounts. Each side moves at its own stored
 * USD; the gap when changing currency goes to bankRateDifference, where it
 * cancels the gain booked when a customer paid at the bank rate.
 */
export function bankTransfer(f: TransferFacts): RuleEntry {
  if (!f.out.amountDelta.lt(0) || !f.into.amountDelta.gt(0)) {
    throw new RuleError("INVALID_FACTS", "a transfer takes from one account and adds to the other");
  }
  const outUsd = requireUsd(f.out.amountDeltaUsd, "AccountTransaction.amountDeltaUsd").abs();
  const intoUsd = requireUsd(f.into.amountDeltaUsd, "AccountTransaction.amountDeltaUsd");
  const gap = intoUsd.minus(outUsd);
  const cashLine = (side: typeof debit, leg: Leg, usd: Prisma.Decimal) =>
    side(
      { cash: leg.bankAccountId },
      usd,
      {
        amount: leg.amountDelta,
        currency: leg.currency,
        rate: currencyPerUsd(leg.currency, leg.exchangeRate, leg.usdRate),
      },
      { bankAccountId: leg.bankAccountId },
    );
  return {
    date: f.date,
    sourceType: "BANK_TRANSFER",
    sourceId: f.transferId,
    lines: [
      ...cashLine(debit, f.into, intoUsd),
      ...cashLine(credit, f.out, outUsd),
      ...credit({ system: "bankRateDifference" }, gap, usdHeld(gap)),
    ],
  };
}

export type ManualCashFacts = {
  /** AccountTransaction.id */
  cashTxnId: string;
  /** AccountTransaction.valueDate */
  date: Date;
  /** AccountTransaction.type */
  type: "OPENING" | "ADJUSTMENT" | "MANUAL_IN" | "MANUAL_OUT";
  /** AccountTransaction.accountId */
  bankAccountId: string;
  /** BankAccount.currency */
  currency: Currency;
  /** AccountTransaction.amountDelta (signed) */
  amountDelta: Prisma.Decimal;
  /** AccountTransaction.exchangeRate; on a reversal, the reversed row's, so the pair cancels in USD */
  exchangeRate: Prisma.Decimal;
  /** AccountTransaction.usdRate; on a reversal, the reversed row's */
  usdRate: Prisma.Decimal | null;
  /** The CreditEntry rows whose cashTxnId is this row; [] for OPENING and ADJUSTMENT */
  credits: PartyMove[];
};

const ZERO = new Prisma.Decimal(0);

/**
 * A hand-entered cash row. The other side is openingBalances, cashDifferences,
 * or the party balances it moved, which share the cash's USD.
 *
 * A reversal runs through here too, on its own rows: undoing a receipt can land
 * on the other side of the party's balance, so mirroring the entry would lie.
 */
export function manualCash(f: ManualCashFacts): RuleEntry {
  const usd = usdOf(f.amountDelta, f.currency, f.exchangeRate, f.usdRate);
  const rate = currencyPerUsd(f.currency, f.exchangeRate, f.usdRate);
  const lines: RuleLine[] = debit(
    { cash: f.bankAccountId },
    usd,
    { amount: f.amountDelta, currency: f.currency, rate },
    { bankAccountId: f.bankAccountId },
  );

  if (f.type === "OPENING" || f.type === "ADJUSTMENT") {
    if (f.credits.length > 0) throw new RuleError("INVALID_FACTS", `${f.type} cash moves no party balance`);
    const system = f.type === "OPENING" ? "openingBalances" : "cashDifferences";
    lines.push(...credit({ system }, usd, usdHeld(usd)));
  } else {
    const total = f.amountDelta.abs();
    let before = ZERO;
    for (const m of f.credits) {
      // Money in must credit the party, money out must debit it.
      const share = f.amountDelta.isNegative() ? debitDelta(m) : debitDelta(m).negated();
      lines.push(...partyLine(m, clearedUsd(usd.abs(), total, before, share), f.currency, rate));
      before = before.plus(share);
    }
    if (!before.equals(total)) {
      throw new RuleError("INVALID_FACTS", `party balances moved ${before}, the cash moved ${total}`);
    }
  }

  return { date: f.date, sourceType: "MANUAL_CASH", sourceId: f.cashTxnId, lines };
}

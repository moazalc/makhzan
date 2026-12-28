import type { Currency, Prisma } from "@/lib/generated/prisma/client";
import { credit, currencyPerMain, debit, requireMain, usdHeld, usdOf, type Held } from "./lines";
import { partyLines, type PartyMove } from "./party";
import { RuleError, type RuleEntry, type RuleLine } from "./types";

/** One AccountTransaction of the transfer. */
type Leg = {
  /** AccountTransaction.accountId */
  bankAccountId: string;
  /** BankAccount.currency */
  currency: Currency;
  /** AccountTransaction.amountDelta (signed) */
  amountDelta: Prisma.Decimal;
  /** AccountTransaction.amountDeltaMain */
  amountDeltaMain: Prisma.Decimal | null;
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
 * USD; a gap between two currencies is exchange gain or loss.
 */
export function bankTransfer(f: TransferFacts): RuleEntry {
  if (!f.out.amountDelta.lt(0) || !f.into.amountDelta.gt(0)) {
    throw new RuleError("INVALID_FACTS", "a transfer takes from one account and adds to the other");
  }
  const outMain = requireMain(f.out.amountDeltaMain, "AccountTransaction.amountDeltaMain").abs();
  const intoMain = requireMain(f.into.amountDeltaMain, "AccountTransaction.amountDeltaMain");
  const gap = intoMain.minus(outMain);
  const cashLine = (side: typeof debit, leg: Leg, usd: Prisma.Decimal) =>
    side(
      { cash: leg.bankAccountId },
      usd,
      {
        amount: leg.amountDelta,
        currency: leg.currency,
        rate: currencyPerMain(leg.currency, leg.exchangeRate, leg.usdRate),
      },
      { bankAccountId: leg.bankAccountId },
    );
  return {
    date: f.date,
    sourceType: "BANK_TRANSFER",
    sourceId: f.transferId,
    lines: [
      ...cashLine(debit, f.into, intoMain),
      ...cashLine(credit, f.out, outMain),
      ...credit({ system: "realisedFx" }, gap, usdHeld(gap)),
    ],
  };
}

export type ManualCashFacts = {
  /** AccountTransaction.id */
  cashTxnId: string;
  /** AccountTransaction.valueDate */
  date: Date;
  /** AccountTransaction.type */
  type: "OPENING" | "ADJUSTMENT" | "MANUAL_IN" | "MANUAL_OUT" | "OWNER_IN" | "OWNER_OUT";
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
  /** Those rows' currency and what the cash settled of it, when that is not the cash's own. */
  debt?: Held | null;
};

/**
 * A hand-entered cash row. The other side is openingBalances, cashDifferences,
 * the owner's capital or drawings, or the party balances it moved, which share the cash's USD.
 *
 * A reversal runs through here too, on its own rows: undoing a receipt can land
 * on the other side of the party's balance, so mirroring the entry would lie.
 */
export function manualCash(f: ManualCashFacts): RuleEntry {
  const usd = usdOf(f.amountDelta, f.currency, f.exchangeRate, f.usdRate);
  const rate = currencyPerMain(f.currency, f.exchangeRate, f.usdRate);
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
  } else if (f.type === "OWNER_IN" || f.type === "OWNER_OUT") {
    if (f.credits.length > 0) throw new RuleError("INVALID_FACTS", `${f.type} cash moves no party balance`);
    // A withdrawal's USD is negative, so the same credit() lands on the debit side.
    const system = f.type === "OWNER_IN" ? "ownerCapital" : "ownerDrawings";
    lines.push(...credit({ system }, usd, usdHeld(usd)));
  } else {
    const debt = f.debt ?? { amount: f.amountDelta.abs(), currency: f.currency, rate };
    // Money in must credit the party, money out must debit it.
    const side = f.amountDelta.isNegative() ? "debit" : "credit";
    lines.push(...partyLines(f.credits, side, debt.amount, usd.abs(), debt.currency, debt.rate));
  }

  return { date: f.date, sourceType: "MANUAL_CASH", sourceId: f.cashTxnId, lines };
}

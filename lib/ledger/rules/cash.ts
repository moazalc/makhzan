import { Prisma, type Currency } from "@/lib/generated/prisma/client";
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
  /** AccountTransaction.rateToMain */
  rateToMain: Prisma.Decimal | null;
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
        rate: currencyPerMain(leg.currency, leg.rateToMain),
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
  /** AccountTransaction.rateToMain; on a reversal, the reversed row's, so the pair cancels in USD */
  rateToMain: Prisma.Decimal | null;
  /**
   * The CreditEntry rows whose cashTxnId is this row; [] for OPENING and ADJUSTMENT.
   * `worth` is CreditEntry.amountDeltaMain, for a debt that is not in the main currency.
   */
  credits: (PartyMove & { worth?: Prisma.Decimal | null })[];
  /** Those rows' currency and what the cash settled of it, when that is not the cash's own. */
  debt?: Held & { currency: Currency } | null;
};

/**
 * A hand-entered cash row. The other side is openingBalances, cashDifferences,
 * the owner's capital or drawings, or the party balances it moved, which share the cash's USD.
 *
 * A reversal runs through here too, on its own rows: undoing a receipt can land
 * on the other side of the party's balance, so mirroring the entry would lie.
 */
export function manualCash(f: ManualCashFacts): RuleEntry {
  const usd = usdOf(f.amountDelta, f.currency, f.rateToMain);
  const rate = currencyPerMain(f.currency, f.rateToMain);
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
    const parties = partyLines(f.credits, side, debt.amount, usd.abs(), debt.currency, debt.rate);
    // A debt in another currency leaves at what it was booked at; what the money
    // brought beyond that is exchange gain or loss.
    if (f.credits.length > 0 && f.credits.length === parties.length && f.credits.every((c) => c.worth)) {
      f.credits.forEach((c, i) => (parties[i] = {
        ...parties[i]!,
        usd: c.worth!.abs(),
        rate: c.amountDelta.dividedBy(c.worth!).abs(),
      }));
      const booked = parties.reduce((sum, l) => sum.plus(l.usd), new Prisma.Decimal(0));
      const gain = side === "credit" ? usd.abs().minus(booked) : booked.minus(usd.abs());
      parties.push(...credit({ system: "realisedFx" }, gain, usdHeld(gain)));
    }
    lines.push(...parties);
  }

  return { date: f.date, sourceType: "MANUAL_CASH", sourceId: f.cashTxnId, lines };
}

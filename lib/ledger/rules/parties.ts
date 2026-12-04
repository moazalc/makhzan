import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { credit, currencyPerUsd, debit, usdHeld, usdOf } from "./lines";
import { debitDelta, partyLine, type PartyMove } from "./party";
import { RuleError, type RuleEntry } from "./types";

/** One CreditEntry with sourceType MANUAL and no cashTxnId. */
export type PartyEntryFacts = PartyMove & {
  /** CreditEntry.id */
  creditEntryId: string;
  /** CreditEntry.valueDate */
  date: Date;
  /** CreditEntry.type */
  type: "OPENING" | "ADJUSTMENT";
  /** CreditEntry.currency */
  currency: Currency;
  /** CreditEntry.exchangeRate; on a reversal, the reversed row's, so the pair cancels in USD */
  exchangeRate: Prisma.Decimal;
  /** CreditEntry.usdRate; on a reversal, the reversed row's */
  usdRate: Prisma.Decimal | null;
};

/** A party balance stated or corrected by hand, against openingBalances or debtAdjustments. */
export function partyEntry(f: PartyEntryFacts): RuleEntry {
  const usd = usdOf(f.amountDelta.abs(), f.currency, f.exchangeRate, f.usdRate);
  const rate = currencyPerUsd(f.currency, f.exchangeRate, f.usdRate);
  const system = f.type === "OPENING" ? "openingBalances" : "debtAdjustments";
  const otherSide = debitDelta(f).isNegative() ? debit : credit;
  return {
    date: f.date,
    sourceType: "PARTY_ENTRY",
    sourceId: f.creditEntryId,
    lines: [...partyLine(f, usd, f.currency, rate), ...otherSide({ system }, usd, usdHeld(usd))],
  };
}

export type SettlementFacts = {
  /** PartySettlement.id */
  settlementId: string;
  /** PartySettlement.valueDate */
  date: Date;
  /** Its two CreditEntry rows */
  legs: (PartyMove & {
    /** CreditEntry.currency */
    currency: Currency;
    /** CreditEntry.exchangeRate */
    exchangeRate: Prisma.Decimal;
    /** CreditEntry.usdRate */
    usdRate: Prisma.Decimal | null;
  })[];
};

/**
 * Debt moved between two party positions with no cash. Each leg moves at its
 * own USD; what the agreed rate leaves between them is realised FX.
 */
export function partySettlement(f: SettlementFacts): RuleEntry {
  const debits = f.legs.filter((l) => debitDelta(l).gt(0)).length;
  const credits = f.legs.filter((l) => debitDelta(l).lt(0)).length;
  if (f.legs.length !== 2 || debits !== 1 || credits !== 1) {
    throw new RuleError("INVALID_FACTS", "a settlement has one leg that costs us and one that gains it back");
  }
  let gap = new Prisma.Decimal(0); // debits beyond credits
  const lines = f.legs.flatMap((l) => {
    const usd = usdOf(l.amountDelta.abs(), l.currency, l.exchangeRate, l.usdRate);
    gap = debitDelta(l).isNegative() ? gap.minus(usd) : gap.plus(usd);
    return partyLine(l, usd, l.currency, currencyPerUsd(l.currency, l.exchangeRate, l.usdRate));
  });
  lines.push(...credit({ system: "realisedFx" }, gap, usdHeld(gap)));
  return { date: f.date, sourceType: "PARTY_SETTLEMENT", sourceId: f.settlementId, lines };
}

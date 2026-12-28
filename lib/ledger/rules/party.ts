import { Prisma, type CreditDirection, type Currency } from "@/lib/generated/prisma/client";
import { clearedMain, credit, debit } from "./lines";
import { RuleError, type RuleLine } from "./types";

/** One CreditEntry row. */
export type PartyMove = {
  /** CreditEntry.counterpartyId */
  counterpartyId: string;
  /** ThirdParty.isVendor */
  isVendor: boolean;
  /** CreditEntry.direction */
  direction: CreditDirection;
  /** CreditEntry.amountDelta (signed) */
  amountDelta: Prisma.Decimal;
};

/** What the move puts on the debit side: RECEIVABLE up or PAYABLE down is positive. */
export function debitDelta(m: PartyMove): Prisma.Decimal {
  return m.direction === "RECEIVABLE" ? m.amountDelta : m.amountDelta.negated();
}

/**
 * The line for one move. RECEIVABLE is always receivables; PAYABLE is payables
 * for a vendor, otherwise the credit a customer holds with us.
 */
export function partyLine(m: PartyMove, usd: Prisma.Decimal, currency: Currency, rate: Prisma.Decimal): RuleLine[] {
  const system = m.direction === "RECEIVABLE" ? "receivables" : m.isVendor ? "payables" : "customerCredit";
  const side = debitDelta(m).isNegative() ? credit : debit;
  return side({ system }, usd, { amount: m.amountDelta, currency, rate }, { counterpartyId: m.counterpartyId });
}

/**
 * The lines for moves that belong to one event. All of them must fall on
 * `side` and add up to `total`; they share `usd` so no cent is lost between them.
 */
export function partyLines(
  moves: PartyMove[],
  side: "debit" | "credit",
  total: Prisma.Decimal,
  usd: Prisma.Decimal,
  currency: Currency,
  rate: Prisma.Decimal,
): RuleLine[] {
  let before = new Prisma.Decimal(0);
  const lines = moves.flatMap((m) => {
    const share = side === "debit" ? debitDelta(m) : debitDelta(m).negated();
    const shareMain = clearedMain(usd, total, before, share);
    before = before.plus(share);
    return partyLine(m, shareMain, currency, rate);
  });
  if (!before.equals(total)) {
    throw new RuleError("INVALID_FACTS", `party balances moved ${before}, expected ${total}`);
  }
  return lines;
}

import type { CreditDirection, Currency, Prisma } from "@/lib/generated/prisma/client";
import { credit, debit } from "./lines";
import type { RuleLine } from "./types";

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

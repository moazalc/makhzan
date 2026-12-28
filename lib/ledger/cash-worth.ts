import { Prisma } from "@/lib/generated/prisma/client";
import { credit, usdHeld } from "./rules/lines";
import type { RuleEntry, RuleLine } from "./rules/types";
import type { SourceType } from "./source";

// ---------------------------------------------------------------------------
// Cash leaves the books at what it cost (R7 of the main currency design). A
// rule prices its cash line at the day's value, which is what the other side of
// the entry needs; here the cash line becomes the account's book worth and the
// gap goes to exchange gain/loss. One place, so no rule can forget it.
//
// A row from before book worth has none stored, and its entry is left as it is.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;
type CashRow = { accountId: string; bookWorthDeltaMain: Prisma.Decimal | null };
const select = { accountId: true, bookWorthDeltaMain: true } as const;

/** The cash rows a source's entry is about. */
async function cashRowsOf(tx: Tx, type: SourceType, id: string): Promise<CashRow[]> {
  const byId = async (txnId: string | null | undefined) =>
    txnId ? tx.accountTransaction.findMany({ where: { id: txnId }, select }) : [];
  const bySource = (sourceType: string) =>
    tx.accountTransaction.findMany({
      where: { sourceType, sourceId: id },
      // A loan's first cash row is its payout; repayments book their own entries.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 1,
      select,
    });
  switch (type) {
    case "PAYMENT":
    case "CREDIT_NOTE_REFUND":
    case "EXPENSE_PAYMENT":
    case "MANUAL_CASH":
    case "OLD_SALARY_CASH":
      return byId(id);
    case "BANK_TRANSFER":
      return tx.accountTransaction.findMany({ where: { transferId: id }, select });
    case "LANDED_COST_PAYMENT":
      return byId((await tx.landedCostPayment.findUnique({ where: { id }, select: { cashTxnId: true } }))?.cashTxnId);
    case "LOAN_REPAYMENT":
      return byId((await tx.creditEntry.findUnique({ where: { id }, select: { cashTxnId: true } }))?.cashTxnId);
    case "LOAN":
      return bySource("LOAN");
    case "SALARY_PAYMENT":
      return bySource("SALARY");
    case "SALARY_ADVANCE":
      return bySource("ADVANCE");
    case "ADVANCE_REPAYMENT":
      return bySource("ADVANCE_REPAYMENT");
    default:
      return [];
  }
}

/** The entry with its cash at book worth. */
export async function atBookWorth(tx: Tx, type: SourceType, id: string, entry: RuleEntry): Promise<RuleEntry> {
  if (!entry.lines.some((l) => "cash" in l.account)) return entry;
  const rows = await cashRowsOf(tx, type, id);
  const lines: RuleLine[] = [];
  // One line for the whole entry: dinars moved between two accounts gain nothing.
  let gain = new Prisma.Decimal(0);
  for (const l of entry.lines) {
    const account = "cash" in l.account ? l.account.cash : null;
    const worth = account ? rows.find((r) => r.accountId === account)?.bookWorthDeltaMain : null;
    const value = l.side === "debit" ? l.usd : l.usd.negated();
    if (!worth || worth.equals(value)) {
      lines.push(l);
      continue;
    }
    // Debiting more than the value, or crediting less, is a gain.
    gain = gain.plus(worth.minus(value));
    lines.push({ ...l, side: worth.isNegative() ? "credit" : "debit", usd: worth.abs() });
  }
  if (gain.isZero()) return { ...entry, lines };
  return { ...entry, lines: [...lines, ...credit({ system: "realisedFx" }, gain, usdHeld(gain))] };
}

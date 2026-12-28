import type { Prisma } from "@/lib/generated/prisma/client";
import { LedgerError, type LedgerDb } from "./accounts";
import { postJournal } from "./post";

/** The newest POSTED entry for a source that is neither a reversal nor reversed. */
export async function activeEntryFor(db: LedgerDb, sourceType: string, sourceId: string): Promise<string | null> {
  const row = await db.journalEntry.findFirst({
    where: { sourceType, sourceId, status: "POSTED", kind: { not: "REVERSAL" }, reversedBy: { is: null } },
    orderBy: [{ createdAt: "desc" }, { number: "desc" }],
    select: { id: true },
  });
  return row?.id ?? null;
}

/**
 * Posts the mirror of an entry: every line with its sides swapped (same
 * amount, currency, rate and tags), linked by reversesId. Only a POSTED entry
 * that is not itself a reversal can be reversed (LEDGER_NOT_REVERSIBLE), and
 * only once (LEDGER_ALREADY_REVERSED). The unique reversesId stays as the
 * database's backstop against two reversals racing.
 */
export async function reverseJournal(
  tx: Prisma.TransactionClient,
  args: { entryId: string; date: Date; reason: string; createdById?: string | null },
): Promise<{ id: string; number: string; period: string }> {
  const original = await tx.journalEntry.findUniqueOrThrow({
    where: { id: args.entryId },
    include: { lines: { orderBy: { id: "asc" } }, reversedBy: { select: { id: true } } },
  });
  if (original.status !== "POSTED" || original.kind === "REVERSAL") {
    throw new LedgerError("LEDGER_NOT_REVERSIBLE", `Entry ${original.id} is ${original.status} ${original.kind}`);
  }
  if (original.reversedBy) {
    throw new LedgerError("LEDGER_ALREADY_REVERSED", `Entry ${original.id} is reversed by ${original.reversedBy.id}`);
  }
  return postJournal(tx, {
    date: args.date,
    kind: "REVERSAL",
    sourceType: original.sourceType,
    sourceId: original.sourceId,
    reason: args.reason,
    reversesId: original.id,
    createdById: args.createdById,
    // A revaluation's lines hold amount 0 (Decision 7); its mirror must too.
    allowZeroAmount: original.kind === "REVALUATION",
    lines: original.lines.map((l) => ({
      accountId: l.accountId,
      debitMain: l.creditMain,
      creditMain: l.debitMain,
      amount: l.amount,
      currency: l.currency,
      rate: l.rate,
      counterpartyId: l.counterpartyId,
      productId: l.productId,
      warehouseId: l.warehouseId,
      bankAccountId: l.bankAccountId,
      employeeId: l.employeeId,
    })),
  });
}

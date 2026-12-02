import type { Prisma } from "@/lib/generated/prisma/client";
import type { LedgerDb } from "./accounts";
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
 * amount, currency, rate and tags), linked by reversesId. reversesId is
 * unique, so a second reversal of the same entry is refused by the database.
 */
export async function reverseJournal(
  tx: Prisma.TransactionClient,
  args: { entryId: string; date: Date; reason: string; createdById?: string | null },
): Promise<{ id: string; number: string; period: string }> {
  const original = await tx.journalEntry.findUniqueOrThrow({
    where: { id: args.entryId },
    include: { lines: { orderBy: { id: "asc" } } },
  });
  return postJournal(tx, {
    date: args.date,
    kind: "REVERSAL",
    sourceType: original.sourceType,
    sourceId: original.sourceId,
    reason: args.reason,
    reversesId: original.id,
    createdById: args.createdById,
    lines: original.lines.map((l) => ({
      accountId: l.accountId,
      debitUsd: l.creditUsd,
      creditUsd: l.debitUsd,
      amount: l.amount,
      currency: l.currency,
      rate: l.rate,
      counterpartyId: l.counterpartyId,
      productId: l.productId,
      warehouseId: l.warehouseId,
      bankAccountId: l.bankAccountId,
    })),
  });
}

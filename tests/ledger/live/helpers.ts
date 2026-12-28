import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "../../helpers/db";
import { activeEntryFor } from "@/lib/ledger/reverse";

/** The active entry's id for a source; fails the test when there is none. */
export async function activeFor(sourceType: string, sourceId: string): Promise<string> {
  const id = await activeEntryFor(prisma, sourceType, sourceId);
  if (!id) throw new Error(`no active entry for ${sourceType} ${sourceId}`);
  return id;
}

/** Net USD (debit − credit) on a system account across the whole journal. */
export async function netMain(systemKey: string): Promise<string> {
  const rows = await prisma.journalLine.findMany({ where: { account: { systemKey } }, select: { debitMain: true, creditMain: true } });
  return rows.reduce((s, r) => s.plus(r.debitMain).minus(r.creditMain), new Prisma.Decimal(0)).toFixed(2);
}

/** Unresolved failures, as "SOURCE code: message" for a readable assertion. */
export async function openFailures(): Promise<string[]> {
  const rows = await prisma.journalFailure.findMany({ where: { resolvedAt: null } });
  return rows.map((r) => `${r.sourceType} ${r.code}: ${r.message}`);
}

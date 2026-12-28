import "server-only";
import { Prisma, type JournalKind } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { ListParams } from "@/lib/list-params";
import { contains, searchWhere } from "@/lib/search";
import { resolveEntrySources, type SourceLink } from "./sources";
import { sourceTypesNamed } from "./source-labels";

// ---------------------------------------------------------------------------
// Reading the journal (books 3a). Only POSTED entries count anywhere on the
// books screens (plan Decision 3); pending and rejected entries arrive in 3b.
// ---------------------------------------------------------------------------

export const ENTRY_SORTABLE = ["date", "number"] as const;

export type EntryListParams = ListParams & {
  dateFrom?: Date;
  dateTo?: Date;
  kinds?: JournalKind[];
  sources?: string[];
  accountId?: string;
  partyId?: string;
};

export type EntryRow = {
  id: string;
  number: string;
  date: Date;
  period: string;
  kind: JournalKind;
  sourceType: string | null;
  sourceId: string | null;
  reason: string | null;
  totalMain: Prisma.Decimal;
  source: SourceLink | null;
};

function entryWhere(p: EntryListParams): Prisma.JournalEntryWhereInput {
  const and: Prisma.JournalEntryWhereInput[] = [{ status: "POSTED" }];
  if (p.dateFrom || p.dateTo) and.push({ date: { ...(p.dateFrom ? { gte: p.dateFrom } : {}), ...(p.dateTo ? { lte: p.dateTo } : {}) } });
  if (p.kinds?.length) and.push({ kind: { in: p.kinds } });
  if (p.sources?.length) and.push({ sourceType: { in: p.sources } });
  if (p.accountId) and.push({ lines: { some: { accountId: p.accountId } } });
  if (p.partyId) and.push({ lines: { some: { counterpartyId: p.partyId } } });
  // Every visible column is searchable: the Document column shows the source's plain name.
  const search = searchWhere(p.q, (t): Prisma.JournalEntryWhereInput[] => [
    { number: contains(t) },
    { reason: contains(t) },
    { sourceType: contains(t) },
    { sourceType: { in: sourceTypesNamed(t) } },
  ]);
  if (search) and.push(search);
  return { AND: and };
}

export async function listEntries(p: EntryListParams): Promise<{ rows: EntryRow[]; total: number }> {
  const where = entryWhere(p);
  const dir = p.sort?.dir ?? "desc";
  const orderBy: Prisma.JournalEntryOrderByWithRelationInput[] =
    p.sort?.field === "number" ? [{ number: dir }] : [{ date: dir }, { number: dir }];
  const [entries, total] = await Promise.all([
    prisma.journalEntry.findMany({
      where,
      orderBy,
      skip: (p.page - 1) * p.pageSize,
      take: p.pageSize,
      select: { id: true, number: true, date: true, period: true, kind: true, sourceType: true, sourceId: true, reason: true },
    }),
    prisma.journalEntry.count({ where }),
  ]);
  const sums = entries.length
    ? await prisma.journalLine.groupBy({ by: ["entryId"], where: { entryId: { in: entries.map((e) => e.id) } }, _sum: { debitMain: true } })
    : [];
  const totals = new Map(sums.map((s) => [s.entryId, s._sum.debitMain ?? new Prisma.Decimal(0)]));
  const rows = await resolveEntrySources(entries.map((e) => ({ ...e, totalMain: totals.get(e.id) ?? new Prisma.Decimal(0) })));
  return { rows, total };
}

const lineInclude = {
  account: { select: { id: true, code: true, name: true, nameEn: true } },
  counterparty: { select: { id: true, name: true } },
  product: { select: { id: true, ref: true, label: true } },
  warehouse: { select: { id: true, name: true } },
  bankAccount: { select: { id: true, name: true } },
  employee: { select: { id: true, name: true } },
} satisfies Prisma.JournalLineInclude;

async function loadEntry(id: string) {
  return prisma.journalEntry.findFirst({
    where: { id, status: "POSTED" },
    include: {
      lines: { orderBy: { id: "asc" }, include: lineInclude },
      reverses: { select: { id: true, number: true } },
      reversedBy: { select: { id: true, number: true } },
      createdBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
    },
  });
}

export type EntryDetail = NonNullable<Awaited<ReturnType<typeof loadEntry>>> & { source: SourceLink | null };

export async function getEntry(id: string): Promise<EntryDetail | null> {
  const entry = await loadEntry(id);
  if (!entry) return null;
  const [resolved] = await resolveEntrySources([entry]);
  return resolved;
}

export type JournalFacets = {
  accounts: { id: string; code: string; name: string; nameEn: string | null }[];
  parties: { id: string; name: string }[];
  sources: string[];
};

/** The options the journal's filters offer: only what actually appears in the journal. */
export async function journalFacets(): Promise<JournalFacets> {
  const posted = { entry: { status: "POSTED" as const } };
  const [accounts, parties, sources] = await Promise.all([
    prisma.ledgerAccount.findMany({
      where: { lines: { some: posted } },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, nameEn: true },
    }),
    prisma.thirdParty.findMany({
      where: { journalLines: { some: posted } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.journalEntry.findMany({
      where: { status: "POSTED", sourceType: { not: null } },
      distinct: ["sourceType"],
      orderBy: { sourceType: "asc" },
      select: { sourceType: true },
    }),
  ]);
  return { accounts, parties, sources: sources.map((s) => s.sourceType as string) };
}

import "server-only";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { attachableOf, type AttachableType } from "@/lib/attachments/entities";
import { SELECT, toRow, type AttachmentRow } from "./service";

// ---------------------------------------------------------------------------
// Attachments for MANY records of one type, in one query.
//
// `listAttachments` answers "this record's files" and is what an
// <AttachmentsCard> renders. This file answers the other question a detail page
// asks — "every file behind this account's movements" — which is the same
// question asked of a few hundred ids at once.
//
// It is separate from service.ts rather than another export there because the
// two have different shapes AND a different failure mode. A per-record read is
// one permission check on one record. A rollup is one check standing in for
// hundreds, which is only sound because every id in a batch shares an
// `entityType` and therefore shares a permission — the same reasoning
// `getPrimaryImages` documents. Keeping that argument in its own file is what
// stops somebody later adding a `entityTypes[]` parameter that quietly breaks
// it.
//
// NOTHING here decorates a row with what it hangs off. A voucher number, a
// value date and an amount are banking's facts, and the joins that produce them
// belong in the module that owns them — this returns attachment rows keyed by
// entity id and lets the caller marry them up.
// ---------------------------------------------------------------------------

/**
 * Every attachment on any of `entityIds`, oldest first.
 *
 * Returns a Map rather than a flat list: every caller needs to know WHICH
 * record each file came from in order to label it, and a flat list would have
 * every one of them rebuilding the same grouping.
 *
 * Enforces the type's read permission ONCE for the whole batch — see the header
 * for why that is sound. An empty `entityIds` short-circuits before the check,
 * because there is nothing to be permitted to see.
 */
export async function listAttachmentsFor(
  entityType: AttachableType,
  entityIds: readonly string[],
): Promise<Map<string, AttachmentRow[]>> {
  const found = new Map<string, AttachmentRow[]>();
  if (entityIds.length === 0) return found;

  await enforce(attachableOf(entityType).read);

  const rows = await prisma.attachment.findMany({
    where: { entityType, entityId: { in: [...entityIds] } },
    orderBy: { createdAt: "asc" },
    select: SELECT,
  });

  for (const row of rows) {
    const bucket = found.get(row.entityId) ?? [];
    bucket.push(toRow(row));
    found.set(row.entityId, bucket);
  }
  return found;
}

/**
 * How many files each of `entityIds` carries — the paperclip on a ledger row.
 *
 * A count rather than `listAttachmentsFor(...).size`: a list page wants one
 * number per row and has no use for the file metadata, and a table of two
 * hundred transactions should not drag two hundred attachments' worth of
 * columns across the wire to render an icon.
 *
 * Ids with no files are ABSENT from the map rather than present as zero, so
 * callers read `map.get(id) ?? 0` and never have to distinguish the two.
 */
export async function countAttachmentsFor(
  entityType: AttachableType,
  entityIds: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (entityIds.length === 0) return counts;

  await enforce(attachableOf(entityType).read);

  const rows = await prisma.attachment.groupBy({
    by: ["entityId"],
    where: { entityType, entityId: { in: [...entityIds] } },
    _count: { _all: true },
  });

  for (const row of rows) counts.set(row.entityId, row._count._all);
  return counts;
}

/**
 * Each record's newest file, by attachment id — what a paperclip opens when it
 * is a link rather than just an indicator. Same permission as the count.
 */
export async function latestAttachmentFor(
  entityType: AttachableType,
  entityIds: readonly string[],
): Promise<Map<string, string>> {
  const latest = new Map<string, string>();
  if (entityIds.length === 0) return latest;

  await enforce(attachableOf(entityType).read);

  const rows = await prisma.attachment.findMany({
    where: { entityType, entityId: { in: [...entityIds] } },
    distinct: ["entityId"],
    orderBy: [{ entityId: "asc" }, { createdAt: "desc" }],
    select: { id: true, entityId: true },
  });
  for (const row of rows) latest.set(row.entityId, row.id);
  return latest;
}

/**
 * The same count across TWO entity types, summed per key.
 *
 * The آجل ledger needs it: a settlement's paper sits on the cash leg
 * (`AccountTransaction`) while an opening balance's sits on the entry itself
 * (`CreditEntry`), so "does this statement line have a document?" is one
 * question answered from two tables. Callers pass the mapping from their own
 * row id to each side's id and get back one number per row.
 *
 * Both types' read permissions are enforced, by the two calls below.
 */
export async function countAttachmentsAcross(
  rows: readonly {
    key: string;
    sources: readonly { entityType: AttachableType; entityId: string | null }[];
  }[],
): Promise<Map<string, number>> {
  const byType = new Map<AttachableType, Set<string>>();
  for (const row of rows) {
    for (const source of row.sources) {
      if (!source.entityId) continue;
      const ids = byType.get(source.entityType) ?? new Set<string>();
      ids.add(source.entityId);
      byType.set(source.entityType, ids);
    }
  }

  const counts = new Map<AttachableType, Map<string, number>>();
  for (const [entityType, ids] of byType) {
    counts.set(entityType, await countAttachmentsFor(entityType, [...ids]));
  }

  const out = new Map<string, number>();
  for (const row of rows) {
    let total = 0;
    for (const source of row.sources) {
      if (!source.entityId) continue;
      total += counts.get(source.entityType)?.get(source.entityId) ?? 0;
    }
    if (total > 0) out.set(row.key, total);
  }
  return out;
}

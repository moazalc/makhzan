import "server-only";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { contains, searchWhere } from "@/lib/search";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import {
  typesInModule,
  visibleAttachableTypes,
  type AttachableType,
  type AttachmentKindKey,
  type AttachmentModule,
} from "@/lib/attachments/entities";
import { SELECT, toRow, type AttachmentRow } from "@/modules/attachments/service";
import { resolveEntityRefs, refKey, type EntityRef } from "./refs";

// ---------------------------------------------------------------------------
// The Documents list — every uploaded file in the app, in one table.
//
// Everywhere else, attachments are read one record at a time: the Attachments
// card on an expense asks for that expense's files. This asks the question no
// record's page can answer — "where is the customs declaration, I don't
// remember what it was filed against" — which until now had no answer short of
// opening records until one turned up.
//
// ## Permissions: read the note on `visibleAttachableTypes`
//
// This module has NO permission key of its own, deliberately, and neither does
// the page. lib/attachments/entities.ts explains why an attachment must not get
// one: a file borrows the permission of the record it hangs off, so a
// `documents:read` grant would be a door through every wall in the app, opened
// with one checkbox.
//
// So the list is narrowed to the entity types the reader can already read, and
// everything the narrowed query returns is theirs to see. The row count, the
// byte total and the filter options all derive from that same narrowed `where`,
// so none of them can disclose even the EXISTENCE of a file the reader has no
// business knowing about. Someone with no attachable read permission at all
// gets an empty table, never a 403 — the same worst case as the settings hub.
//
// The one thing this module does NOT offer is a CSV/Excel export, and the same
// reasoning is why: lib/export/types.ts requires a resource to name "the
// resource's own `:read` key", which the endpoint enforces alongside
// `data:export`. There is no such key here and inventing one would be inventing
// exactly the grant this design refuses. Bulk extraction of every document in
// the app across every module is also the single act that key was split out to
// make grantable on purpose (see `data:export` in the permission catalog), so
// it should not arrive as a side effect of adding a list.
//
// Reads only, so plain permission checks rather than the command envelope
// (architecture §3.6) — and no `enforce()` at all, because there is no single
// key to enforce. The narrowing IS the check.
// ---------------------------------------------------------------------------

export const DOCUMENTS_SORTABLE = [
  "createdAt",
  "originalName",
  "size",
  "uploadedByName",
] as const;

export type ListDocumentsParams = ListParams & {
  /** Module chips. Narrows the type set; does not widen it. */
  module?: AttachmentModule[];
  entityType?: AttachableType[];
  kind?: AttachmentKindKey[];
  uploadedById?: string;
  from?: Date;
  to?: Date;
};

export type DocumentRow = AttachmentRow & {
  /** Narrowed from the row's `string` — the query only ever returns declared types. */
  entityType: AttachableType;
  /**
   * The record this file hangs off. Null when that record has been deleted:
   * the pair is not a foreign key, so its attachment rows outlive it. This list
   * is the only screen in the app where such a file is visible at all.
   */
  entity: EntityRef | null;
};

export type DocumentListResult = {
  rows: DocumentRow[];
  total: number;
  /**
   * Bytes across every row matching the current filters, not just this page —
   * so "how much is payroll's paperwork costing us" is a filter away. Computed
   * from the same `where` as `total`, so it can never describe rows the reader
   * cannot see.
   */
  totalSize: number;
};

/**
 * The entity types this request may query: those the viewer can read, then
 * narrowed by the module and type filters.
 *
 * Both filters INTERSECT the permitted set rather than replacing it, which is
 * what stops a hand-edited URL from reaching another module's files — asking
 * for `?type=Expense` without `expenses:manage` yields a type set that does not
 * contain Expense, not an Expense query.
 */
async function permittedTypes(
  params: ListDocumentsParams,
): Promise<AttachableType[]> {
  let types = await getVisibleTypes();

  if (params.module?.length) {
    const inModules = new Set(params.module.flatMap(typesInModule));
    types = types.filter((type) => inModules.has(type));
  }
  if (params.entityType?.length) {
    const selected = new Set<string>(params.entityType);
    types = types.filter((type) => selected.has(type));
  }
  return types;
}

function buildWhere(
  params: ListDocumentsParams,
  types: AttachableType[],
): Prisma.AttachmentWhereInput {
  const where: Prisma.AttachmentWhereInput = { entityType: { in: types } };

  if (params.kind?.length) where.kind = { in: params.kind };
  if (params.uploadedById) where.uploadedById = params.uploadedById;
  if (params.from || params.to) {
    where.createdAt = {
      ...(params.from && { gte: params.from }),
      ...(params.to && { lte: params.to }),
    };
  }

  // The two things a person searching for a document actually remembers: what
  // the file was called, and what they wrote on it when they filed it. NOT the
  // parent record's reference — that lives in another sixteen tables and cannot
  // be reached from here, which is what the module and type filters are for.
  const search = searchWhere(params.q, (term) => [
    { originalName: contains(term) },
    { caption: contains(term) },
  ]);
  if (search) where.AND = search.AND;

  return where;
}

export async function listDocuments(
  params: ListDocumentsParams,
): Promise<DocumentListResult> {
  const types = await permittedTypes(params);
  // Nothing this viewer may see, or a filter combination that excludes
  // everything. Short-circuited rather than sent to Postgres as `IN ()`.
  if (types.length === 0) return { rows: [], total: 0, totalSize: 0 };

  const where = buildWhere(params, types);
  const orderBy: Prisma.AttachmentOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [found, total, sum] = await Promise.all([
    prisma.attachment.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      select: SELECT,
    }),
    prisma.attachment.count({ where }),
    prisma.attachment.aggregate({ where, _sum: { size: true } }),
  ]);

  // `SELECT`/`toRow` are the attachments module's own, so a file listed here and
  // the same file listed on its record's card are byte-identical objects — the
  // reason rollup.ts shares them too. The one addition is the parent's identity,
  // which is this list's whole reason to exist.
  const rows = found.map(toRow) as DocumentRow[];
  const refs = await resolveEntityRefs(rows);

  return {
    rows: rows.map((row) => ({
      ...row,
      entity: refs.get(refKey(row.entityType, row.entityId)) ?? null,
    })),
    total,
    totalSize: sum._sum.size ?? 0,
  };
}

/**
 * The entity types this viewer may read, for the page that has to build its own
 * filter options out of them. Same narrowing the list applies, exposed so the
 * chips can offer exactly what the query can return — a filter that can never
 * match is the bug `auditFilters` was written to avoid.
 */
export async function getVisibleTypes(): Promise<AttachableType[]> {
  const user = await getCurrentUser();
  return visibleAttachableTypes((key) => can(user, key));
}

/**
 * Distinct uploaders, for the "uploaded by" filter's options.
 *
 * Scoped to the types the viewer may read, like everything else here: who has
 * filed payroll paperwork is itself a fact about payroll, and offering a name
 * whose every document is invisible would produce a filter that always returns
 * nothing.
 */
export async function getDocumentUploaders(): Promise<
  { id: string; label: string }[]
> {
  const types = await getVisibleTypes();
  if (types.length === 0) return [];

  const rows = await prisma.attachment.groupBy({
    by: ["uploadedById", "uploadedByName"],
    where: { entityType: { in: types }, uploadedById: { not: null } },
    orderBy: { uploadedByName: "asc" },
  });

  // Grouping keys on the frozen name snapshot too, so someone who has since
  // been renamed appears twice; collapse to the most recent label per id — the
  // same fold `getAuditActors` performs on the trail.
  const byId = new Map<string, string>();
  for (const row of rows) {
    if (!row.uploadedById) continue;
    byId.set(row.uploadedById, row.uploadedByName ?? row.uploadedById);
  }
  return [...byId].map(([id, label]) => ({ id, label }));
}

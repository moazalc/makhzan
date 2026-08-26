import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type { AuditResult } from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { contains, searchWhere } from "@/lib/search";

// ---------------------------------------------------------------------------
// Reads over the audit trail. Reads only — nothing in the application writes
// this table except lib/command.ts and lib/auth-events.ts, and nothing at all
// updates or deletes a row (the retention job arrives with the settings store).
//
// Deliberately NOT on the command envelope: `command()` is for mutations, and
// per §3.6 reads keep plain `enforce()`. An audit row per view of the audit log
// would be the largest single source of rows in the table.
// ---------------------------------------------------------------------------

export const AUDIT_SORTABLE = ["at", "action", "userEmail", "result"] as const;

export type ListAuditParams = ListParams & {
  action?: string[];
  userId?: string;
  result?: AuditResult[];
  entityType?: string[];
  from?: Date;
  to?: Date;
};

export type AuditRow = {
  id: string;
  at: Date;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  /**
   * The actor's CURRENT avatar, joined live — deliberately not a snapshot.
   *
   * The name beside it is frozen because it is evidence: "who did this, as they
   * were known at the time" is part of the record. A face is not evidence, it
   * is a lookup aid for a human scanning a list, so showing today's photo next
   * to the name recorded in 2024 misrepresents nothing. Snapshotting the path
   * instead would copy a storage reference into a history row and dangle it the
   * moment the user replaced their picture — and prisma/storage-sweep.ts never
   * sweeps column-held files, so nothing would repair it.
   *
   * Null for a deleted actor (`userId` is SetNull) and for a row with no actor
   * at all; both render the existing treatment.
   */
  userImagePath: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  entityRef: string | null;
  result: AuditResult;
  error: string | null;
  before: unknown;
  after: unknown;
  meta: unknown;
  ip: string | null;
  requestId: string | null;
};

function buildWhere(params: ListAuditParams): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};

  if (params.action?.length) where.action = { in: params.action };
  if (params.result?.length) where.result = { in: params.result };
  if (params.entityType?.length) where.entityType = { in: params.entityType };
  if (params.userId) where.userId = params.userId;
  if (params.from || params.to) {
    where.at = { ...(params.from && { gte: params.from }), ...(params.to && { lte: params.to }) };
  }

  // Search covers the two things a human actually knows: the document they are
  // looking for and who they think did it.
  const search = searchWhere(params.q, (t) => [
    { entityRef: contains(t) },
    { userEmail: contains(t) },
    { userName: contains(t) },
  ]);
  if (search) where.AND = search.AND;

  return where;
}

/**
 * The live actor join. One extra join on a 25-row page — negligible, and it is
 * what puts a face beside the frozen name (see `AuditRow.userImagePath`).
 */
const ACTOR = { user: { select: { imagePath: true } } } satisfies Prisma.AuditLogInclude;

type WithActor = Prisma.AuditLogGetPayload<{ include: typeof ACTOR }>;

function toRow({ user, ...row }: WithActor): AuditRow {
  return { ...row, userImagePath: user?.imagePath ?? null };
}

export async function listAuditLogs(params: ListAuditParams) {
  await enforce("audit:read");
  const where = buildWhere(params);

  const orderBy: Prisma.AuditLogOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { at: "desc" };

  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: ACTOR,
    }),
    prisma.auditLog.count({ where }),
  ]);

  return { rows: rows.map(toRow), total };
}

/**
 * The per-entity Activity tab — the place this data actually gets read. Hits the
 * `(entityType, entityId, at desc)` index directly.
 *
 * Requires `audit:read`, so a detail page must check `can(user, "audit:read")`
 * before rendering the card rather than letting the denial blow up the page.
 */
export async function getEntityAudit(
  entityType: string,
  entityId: string,
  take = 20,
): Promise<AuditRow[]> {
  await enforce("audit:read");
  const rows = await prisma.auditLog.findMany({
    where: { entityType, entityId },
    orderBy: { at: "desc" },
    take,
    include: ACTOR,
  });
  return rows.map(toRow);
}

/** Distinct actors, for the "user" filter's options. */
export async function getAuditActors(): Promise<{ id: string; label: string }[]> {
  await enforce("audit:read");
  const rows = await prisma.auditLog.groupBy({
    by: ["userId", "userEmail", "userName"],
    where: { userId: { not: null } },
    orderBy: { userEmail: "asc" },
  });

  // groupBy keys on the denormalized snapshot too, so a user who changed their
  // name appears twice; collapse to the most recent label per id.
  const byId = new Map<string, string>();
  for (const row of rows) {
    if (!row.userId) continue;
    byId.set(row.userId, row.userName ?? row.userEmail ?? row.userId);
  }
  return [...byId].map(([id, label]) => ({ id, label }));
}

/** Distinct entity types present in the trail, for the "entity" filter. */
export async function getAuditEntityTypes(): Promise<string[]> {
  await enforce("audit:read");
  const rows = await prisma.auditLog.groupBy({
    by: ["entityType"],
    where: { entityType: { not: null } },
    orderBy: { entityType: "asc" },
  });
  return rows.map((row) => row.entityType).filter((v): v is string => Boolean(v));
}

/** Distinct actions present in the trail, so the filter only offers real ones. */
export async function getAuditActions(): Promise<string[]> {
  await enforce("audit:read");
  const rows = await prisma.auditLog.groupBy({
    by: ["action"],
    orderBy: { action: "asc" },
  });
  return rows.map((row) => row.action);
}

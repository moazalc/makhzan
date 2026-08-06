import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { command, type CommandCtx } from "@/lib/command";
import { diff } from "@/lib/audit";
import type { ThirdPartyInput } from "./schema";
import { contains, searchWhere } from "@/lib/search";

// Columns the list may be sorted by (see the sort allowlist contract in §8).
export const THIRD_PARTY_SORTABLE = ["code", "name", "city", "createdAt"] as const;

export type ThirdPartyTypeFilter = "customer" | "vendor" | undefined;
export type ThirdPartyStatusFilter = "active" | "archived";

export type ListThirdPartiesParams = ListParams & {
  type?: ThirdPartyTypeFilter;
  status?: ThirdPartyStatusFilter;
};

// The authoritative read/write path. Business logic + RBAC live here; queries,
// actions and pages are thin wrappers over it. Each function starts with
// `enforce("third-parties:<action>")` so access can't be bypassed.

export async function listThirdParties(params: ListThirdPartiesParams) {
  await enforce("third-parties:read");
  const where: Prisma.ThirdPartyWhereInput = {
    status: params.status === "archived" ? "ARCHIVED" : "ACTIVE",
  };

  if (params.type === "customer") where.isCustomer = true;
  if (params.type === "vendor") where.isVendor = true;

  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { displayName: contains(t) },
    { firstName: contains(t) },
    { lastName: contains(t) },
    { code: contains(t) },
    { email: contains(t) },
    { phone: contains(t) },
    { mobile: contains(t) },
    { city: contains(t) },
  ]);
  if (search) where.AND = search.AND;

  const orderBy: Prisma.ThirdPartyOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await Promise.all([
    prisma.thirdParty.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
    }),
    prisma.thirdParty.count({ where }),
  ]);

  return { rows, total };
}

export async function getThirdParty(id: string) {
  await enforce("third-parties:read");
  return prisma.thirdParty.findUnique({ where: { id } });
}

// Summary counts for the dashboard.
export async function getThirdPartyStats() {
  await enforce("third-parties:read");
  const [total, customers, vendors, archived] = await Promise.all([
    prisma.thirdParty.count({ where: { status: "ACTIVE" } }),
    prisma.thirdParty.count({ where: { status: "ACTIVE", isCustomer: true } }),
    prisma.thirdParty.count({ where: { status: "ACTIVE", isVendor: true } }),
    prisma.thirdParty.count({ where: { status: "ARCHIVED" } }),
  ]);
  return { total, customers, vendors, archived };
}

export async function getRecentThirdParties(take = 5) {
  await enforce("third-parties:read");
  return prisma.thirdParty.findMany({
    where: { status: "ACTIVE" },
    orderBy: { createdAt: "desc" },
    take,
  });
}

// ---------------------------------------------------------------------------
// Mutations. This module is the reference implementation of the command
// envelope (lib/command.ts, spec §3.6): permission → transaction → handler →
// audit row in the same transaction → post-commit events.
//
// Each command is paired with a thin shim keeping the original signature, so
// actions.ts and every existing caller are unchanged. `command()` takes exactly
// one input value, which is the only reason the shims exist; they cost a line
// and they keep the migration diff inside this file.
// ---------------------------------------------------------------------------

const createThirdPartyCmd = command({
  permission: "third-parties:create",
  audit: { action: "third-party.create", entityType: "ThirdParty" },
  async handler(ctx, input: ThirdPartyInput) {
    const code = await nextCode(ctx.tx);
    const created = await ctx.tx.thirdParty.create({
      data: { code, ...toData(input) },
    });

    // A creation has no pre-image; recording the row as `after` gives the
    // Activity tab something to show for "created" instead of an empty diff.
    ctx.audit({
      entityId: created.id,
      entityRef: created.code,
      after: created,
    });
    ctx.emit({
      type: "third-party.created",
      entityType: "ThirdParty",
      entityId: created.id,
      entityRef: created.code,
    });
    return created;
  },
});

export function createThirdParty(input: ThirdPartyInput) {
  return createThirdPartyCmd(input);
}

const updateThirdPartyCmd = command({
  permission: "third-parties:update",
  audit: { action: "third-party.update", entityType: "ThirdParty" },
  async handler(ctx, { id, input }: { id: string; input: ThirdPartyInput }) {
    const before = await ctx.tx.thirdParty.findUniqueOrThrow({ where: { id } });
    const after = await ctx.tx.thirdParty.update({
      where: { id },
      data: toData(input),
    });

    // `diff` returns null when the form was saved unchanged — the audit row
    // still records that someone saved, with no before/after noise.
    ctx.audit({ entityId: id, entityRef: after.code, ...(diff(before, after) ?? {}) });
    ctx.emit({
      type: "third-party.updated",
      entityType: "ThirdParty",
      entityId: id,
      entityRef: after.code,
    });
    return after;
  },
});

export function updateThirdParty(id: string, input: ThirdPartyInput) {
  return updateThirdPartyCmd({ id, input });
}

// Archive and restore are the same write with a different target status, but
// they stay two commands: they are two different things to a reader of the
// audit log, and collapsing them would make "who archived this customer"
// unanswerable without opening the diff.
const archiveThirdPartyCmd = command({
  permission: "third-parties:archive",
  audit: { action: "third-party.archive", entityType: "ThirdParty" },
  handler: (ctx, id: string) => setStatus(ctx, id, "ARCHIVED", "third-party.archived"),
});

export function archiveThirdParty(id: string) {
  return archiveThirdPartyCmd(id);
}

const restoreThirdPartyCmd = command({
  permission: "third-parties:archive",
  audit: { action: "third-party.restore", entityType: "ThirdParty" },
  handler: (ctx, id: string) => setStatus(ctx, id, "ACTIVE", "third-party.restored"),
});

export function restoreThirdParty(id: string) {
  return restoreThirdPartyCmd(id);
}

// Shared by the two commands above. Extracted as a plain function taking `ctx`
// rather than having one command call the other: a command inside a command
// would open a nested transaction (lib/command.ts).
async function setStatus(
  ctx: CommandCtx,
  id: string,
  status: "ACTIVE" | "ARCHIVED",
  event: string,
) {
  const before = await ctx.tx.thirdParty.findUniqueOrThrow({
    where: { id },
    select: { status: true },
  });
  const after = await ctx.tx.thirdParty.update({ where: { id }, data: { status } });

  ctx.audit({
    entityId: id,
    entityRef: after.code,
    before: { status: before.status },
    after: { status: after.status },
  });
  ctx.emit({ type: event, entityType: "ThirdParty", entityId: id, entityRef: after.code });
  return after;
}

// Maps validated input to the persisted row. `name` is derived from the person's
// name for individuals; undefined optionals become explicit null so edits clear.
function toData(input: ThirdPartyInput) {
  const name =
    input.kind === "INDIVIDUAL"
      ? [input.firstName, input.lastName].filter(Boolean).join(" ")
      : (input.name ?? "");

  return {
    kind: input.kind,
    name,
    firstName: input.firstName ?? null,
    lastName: input.lastName ?? null,
    displayName: input.displayName ?? null,
    isCustomer: input.isCustomer,
    isVendor: input.isVendor,
    email: input.email ?? null,
    phone: input.phone ?? null,
    mobile: input.mobile ?? null,
    website: input.website ?? null,
    addressLine1: input.addressLine1 ?? null,
    addressLine2: input.addressLine2 ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    postalCode: input.postalCode ?? null,
    country: input.country?.toUpperCase() ?? null,
    // Already narrowed to the Currency enum by the schema — no toUpperCase()
    // needed now that a lowercase code is rejected rather than repaired.
    currency: input.currency ?? null,
    notePublic: input.notePublic ?? null,
    notePrivate: input.notePrivate ?? null,
  } satisfies Prisma.ThirdPartyUncheckedCreateInput | Prisma.ThirdPartyUpdateInput;
}

// Sequential human code (T0001, T0002, …). Codes are zero-padded to 4 so a
// lexicographic max equals the numeric max. Runs inside the create transaction;
// the `@unique` on `code` is the backstop against a race.
async function nextCode(tx: Prisma.TransactionClient): Promise<string> {
  const last = await tx.thirdParty.findFirst({
    orderBy: { code: "desc" },
    select: { code: true },
  });
  const n = last ? parseInt(last.code.replace(/\D/g, ""), 10) || 0 : 0;
  return `T${String(n + 1).padStart(4, "0")}`;
}

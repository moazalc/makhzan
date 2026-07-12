import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import type { ThirdPartyInput } from "./schema";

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

  if (params.q) {
    where.OR = [
      { name: { contains: params.q, mode: "insensitive" } },
      { code: { contains: params.q, mode: "insensitive" } },
      { email: { contains: params.q, mode: "insensitive" } },
    ];
  }

  const orderBy: Prisma.ThirdPartyOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await prisma.$transaction([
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
  const [total, customers, vendors, archived] = await prisma.$transaction([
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

export async function createThirdParty(input: ThirdPartyInput) {
  await enforce("third-parties:create");
  return prisma.$transaction(async (tx) => {
    const code = await nextCode(tx);
    return tx.thirdParty.create({ data: { code, ...toData(input) } });
  });
}

export async function updateThirdParty(id: string, input: ThirdPartyInput) {
  await enforce("third-parties:update");
  return prisma.thirdParty.update({ where: { id }, data: toData(input) });
}

export async function archiveThirdParty(id: string) {
  await enforce("third-parties:archive");
  return prisma.thirdParty.update({
    where: { id },
    data: { status: "ARCHIVED" },
  });
}

export async function restoreThirdParty(id: string) {
  await enforce("third-parties:archive");
  return prisma.thirdParty.update({
    where: { id },
    data: { status: "ACTIVE" },
  });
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
    currency: input.currency?.toUpperCase() ?? null,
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

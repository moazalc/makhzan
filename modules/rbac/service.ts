import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import type { RoleInput } from "./schema";
import { contains, searchWhere } from "@/lib/search";

// Sortable columns for the roles list (sort allowlist — see architecture §8).
export const ROLE_SORTABLE = ["name", "createdAt"] as const;

// Thrown when a write targets a system role. Surfaced as a form-level code.
export class SystemRoleError extends Error {
  constructor() {
    super("Cannot modify a system role");
    this.name = "SystemRoleError";
  }
}

export async function listRoles(params: ListParams) {
  await enforce("roles:read");

  const where: Prisma.RoleWhereInput = {};
  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { description: contains(t) },
  ]);
  if (search) where.AND = search.AND;

  const orderBy: Prisma.RoleOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { name: "asc" };

  const [rows, total] = await Promise.all([
    prisma.role.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: { _count: { select: { permissions: true, users: true } } },
    }),
    prisma.role.count({ where }),
  ]);

  return { rows, total };
}

export async function getRole(id: string) {
  await enforce("roles:read");
  const role = await prisma.role.findUnique({
    where: { id },
    include: { permissions: { select: { permission: { select: { key: true } } } } },
  });
  if (!role) return null;
  return {
    ...role,
    permissionKeys: role.permissions.map((p) => p.permission.key),
  };
}

export async function createRole(input: RoleInput) {
  await enforce("roles:manage");
  return prisma.$transaction(async (tx) => {
    const ids = await permissionIds(tx, input.permissionKeys);
    return tx.role.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        permissions: { create: ids.map((permissionId) => ({ permissionId })) },
      },
    });
  });
}

export async function updateRole(id: string, input: RoleInput) {
  await enforce("roles:manage");
  return prisma.$transaction(async (tx) => {
    const existing = await tx.role.findUnique({
      where: { id },
      select: { isSystem: true },
    });
    if (!existing) throw new SystemRoleError(); // treated as a failed write
    if (existing.isSystem) throw new SystemRoleError();

    const ids = await permissionIds(tx, input.permissionKeys);
    // Reset grants to exactly the submitted set.
    await tx.rolePermission.deleteMany({ where: { roleId: id } });
    return tx.role.update({
      where: { id },
      data: {
        name: input.name,
        description: input.description ?? null,
        permissions: { create: ids.map((permissionId) => ({ permissionId })) },
      },
    });
  });
}

export async function deleteRole(id: string) {
  await enforce("roles:manage");
  const existing = await prisma.role.findUnique({
    where: { id },
    select: { isSystem: true },
  });
  if (!existing) return;
  if (existing.isSystem) throw new SystemRoleError();
  await prisma.role.delete({ where: { id } });
}

// Resolves validated permission keys to their table ids. Unknown keys were
// already filtered by the schema; this drops any that still don't exist.
async function permissionIds(
  tx: Prisma.TransactionClient,
  keys: string[],
): Promise<string[]> {
  if (keys.length === 0) return [];
  const rows = await tx.permission.findMany({
    where: { key: { in: keys } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

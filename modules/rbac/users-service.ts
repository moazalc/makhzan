import "server-only";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import type { CreateUserInput, UpdateUserInput } from "./users-schema";

// Sortable columns for the users list (sort allowlist — see architecture §8).
export const USER_SORTABLE = ["name", "email", "createdAt"] as const;

// Thrown when an admin tries to disable their own account.
export class SelfActionError extends Error {
  constructor() {
    super("You can't disable your own account");
    this.name = "SelfActionError";
  }
}

export type UserRow = {
  id: string;
  name: string;
  email: string;
  isSuperAdmin: boolean;
  disabled: boolean;
  role: { id: string; name: string } | null;
};

export async function listUsers(
  params: ListParams,
): Promise<{ rows: UserRow[]; total: number }> {
  await enforce("users:read");

  const where: Prisma.UserWhereInput = {};
  if (params.q) {
    where.OR = [
      { name: { contains: params.q, mode: "insensitive" } },
      { email: { contains: params.q, mode: "insensitive" } },
    ];
  }

  const orderBy: Prisma.UserOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { name: "asc" };

  const [users, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      select: {
        id: true,
        name: true,
        email: true,
        isSuperAdmin: true,
        disabled: true,
        // One role per user for now; take the first if more are ever assigned.
        roles: {
          take: 1,
          select: { role: { select: { id: true, name: true } } },
        },
      },
    }),
    prisma.user.count({ where }),
  ]);

  const rows = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    isSuperAdmin: u.isSuperAdmin,
    disabled: u.disabled,
    role: u.roles[0]?.role ?? null,
  }));

  return { rows, total };
}

export async function getUser(id: string) {
  await enforce("users:read");
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      isSuperAdmin: true,
      disabled: true,
      roles: { take: 1, select: { roleId: true } },
    },
  });
  if (!user) return null;
  return { ...user, roleId: user.roles[0]?.roleId ?? null };
}

// Role options for the assignment picker.
export async function listAssignableRoles() {
  await enforce("users:read");
  return prisma.role.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

// Sets a user's single role (or clears it when roleId is null). Replaces any
// existing assignment — the UserRole join stays multi-role-ready, but the UI is
// one-role-per-user for now.
export async function assignRole(userId: string, roleId: string | null) {
  await enforce("users:manage");
  await prisma.$transaction(async (tx) => {
    await tx.userRole.deleteMany({ where: { userId } });
    if (roleId) {
      await tx.userRole.create({ data: { userId, roleId } });
    }
  });
}

// Creates a credential (email + password) user, mirroring the seed's account
// shape so the standard sign-in flow verifies against it.
export async function createUser(input: CreateUserInput) {
  await enforce("users:manage");
  const userId = randomUUID();
  const passwordHash = await hashPassword(input.password);
  await prisma.user.create({
    data: {
      id: userId,
      name: input.name,
      email: input.email,
      emailVerified: true,
      accounts: {
        create: {
          id: randomUUID(),
          accountId: userId,
          providerId: "credential",
          password: passwordHash,
        },
      },
      ...(input.roleId ? { roles: { create: { roleId: input.roleId } } } : {}),
    },
  });
  return { id: userId };
}

// Updates identity + role + active state, optionally resetting the password.
// Disabling revokes existing sessions so the account is locked out immediately.
export async function updateUser(id: string, input: UpdateUserInput) {
  await enforce("users:manage");

  if (input.disabled) {
    const actor = await getCurrentUser();
    if (actor?.id === id) throw new SelfActionError();
  }

  const passwordHash = input.newPassword
    ? await hashPassword(input.newPassword)
    : null;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: { name: input.name, email: input.email, disabled: input.disabled },
    });
    await tx.userRole.deleteMany({ where: { userId: id } });
    if (input.roleId) {
      await tx.userRole.create({ data: { userId: id, roleId: input.roleId } });
    }
    if (passwordHash) {
      await tx.account.updateMany({
        where: { userId: id, providerId: "credential" },
        data: { password: passwordHash },
      });
    }
    if (input.disabled) {
      await tx.session.deleteMany({ where: { userId: id } });
    }
  });
}

// Inline active/disable toggle (row action). Same self-disable guard + session
// revocation as updateUser.
export async function setUserDisabled(id: string, disabled: boolean) {
  await enforce("users:manage");
  if (disabled) {
    const actor = await getCurrentUser();
    if (actor?.id === id) throw new SelfActionError();
  }
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { disabled } });
    if (disabled) {
      await tx.session.deleteMany({ where: { userId: id } });
    }
  });
}

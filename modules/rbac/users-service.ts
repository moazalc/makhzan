import "server-only";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { writeAudit } from "@/lib/audit";
import { command } from "@/lib/command";
import { put, remove, type StoredFile } from "@/lib/storage";
import { getClientInfo, getRequestId } from "@/lib/request-context";
import type { CreateUserInput, UpdateUserInput } from "./users-schema";
import { contains, searchWhere } from "@/lib/search";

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
  /** The avatar's stored path — the version token in its URL, nothing more. */
  imagePath: string | null;
  /** All of them: getCurrentUser unions the permissions across every role. */
  roles: { id: string; name: string }[];
};

export async function listUsers(
  params: ListParams,
): Promise<{ rows: UserRow[]; total: number }> {
  await enforce("users:read");

  const where: Prisma.UserWhereInput = {};
  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { email: contains(t) },
  ]);
  if (search) where.AND = search.AND;

  const orderBy: Prisma.UserOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { name: "asc" };

  const [users, total] = await Promise.all([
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
        imagePath: true,
        roles: {
          orderBy: { role: { name: "asc" } },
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
    imagePath: u.imagePath,
    roles: u.roles.map((r) => r.role),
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
      imagePath: true,
      roles: { select: { roleId: true } },
    },
  });
  if (!user) return null;
  return { ...user, roleIds: user.roles.map((r) => r.roleId) };
}

// Role options for the assignment picker.
export async function listAssignableRoles() {
  await enforce("users:read");
  return prisma.role.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

/**
 * Replace a user's role set, and record it. Shared by createUser, updateUser and
 * the standalone assignment path so all three audit identically.
 *
 * Runs inside the caller's transaction rather than being a `command()`: the
 * roles must land atomically with the name/email/disabled change that comes
 * with them, and a command opens its own transaction (spec §3.2 — do not nest).
 * Hence the explicit `writeAudit`, which is the sanctioned escape hatch for a
 * mutation that isn't on the envelope yet.
 *
 * The audit row carries role NAMES, not ids: "who gave the new hire the
 * Accountant role" has to stay readable after that role is renamed or deleted.
 * Nothing is written when the set is unchanged — a no-op is not an event.
 */
async function setRoles(
  tx: Prisma.TransactionClient,
  userId: string,
  roleIds: string[],
): Promise<void> {
  const wanted = [...new Set(roleIds)];

  const existing = await tx.userRole.findMany({
    where: { userId },
    select: { roleId: true, role: { select: { name: true } } },
  });
  const had = new Set(existing.map((r) => r.roleId));
  const unchanged =
    had.size === wanted.length && wanted.every((id) => had.has(id));
  if (unchanged) return;

  await tx.userRole.deleteMany({ where: { userId } });
  if (wanted.length > 0) {
    await tx.userRole.createMany({
      data: wanted.map((roleId) => ({ userId, roleId })),
    });
  }

  const after = await tx.role.findMany({
    where: { id: { in: wanted } },
    select: { name: true },
    orderBy: { name: "asc" },
  });
  const target = await tx.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });

  const [actor, client, requestId] = await Promise.all([
    getCurrentUser(),
    getClientInfo(),
    getRequestId(),
  ]);

  await writeAudit(tx, {
    action: "user.role.assign",
    entityType: "User",
    entityId: userId,
    entityRef: target?.email ?? null,
    userId: actor?.id ?? null,
    userEmail: actor?.email ?? null,
    userName: actor?.name ?? null,
    before: { roles: existing.map((r) => r.role.name).sort() },
    after: { roles: after.map((r) => r.name) },
    ip: client.ip,
    userAgent: client.userAgent,
    requestId,
  });
}

/** Replace a user's roles from the list UI. */
export async function assignRoles(userId: string, roleIds: string[]) {
  await enforce("users:manage");
  await prisma.$transaction((tx) => setRoles(tx, userId, roleIds));
}

// Creates a credential (email + password) user, mirroring the seed's account
// shape so the standard sign-in flow verifies against it.
export async function createUser(input: CreateUserInput) {
  await enforce("users:manage");
  const userId = randomUUID();
  const passwordHash = await hashPassword(input.password);
  await prisma.$transaction(async (tx) => {
    await tx.user.create({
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
      },
    });
    await setRoles(tx, userId, input.roleIds);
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
    await setRoles(tx, id, input.roleIds);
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

// --- Avatar (admin-for-anyone) ----------------------------------------------

// Audited, unlike the self-service path in modules/profile: this is an act on
// SOMEONE ELSE'S account, and "who put that picture on my profile" deserves an
// answer. The permission is `users:manage`, the same one that can rename them.

type SetAvatarArgs = {
  userId: string;
  file: File;
  stored: { value: StoredFile | null };
};

const setUserAvatarCmd = command({
  permission: "users:manage",
  audit: { action: "user.avatar.update", entityType: "User" },
  async handler(ctx, { userId, file, stored }: SetAvatarArgs) {
    const before = await ctx.tx.user.findUnique({
      where: { id: userId },
      select: { email: true, imagePath: true },
    });

    const saved = await put("avatar", file);
    stored.value = saved;

    await ctx.tx.user.update({
      where: { id: userId },
      data: { imagePath: saved.path },
    });

    ctx.audit({
      entityId: userId,
      entityRef: before?.email ?? null,
      meta: { name: saved.originalName, mime: saved.mime, size: saved.size },
    });

    // The path the column USED to hold, so the caller can drop those bytes once
    // the row is committed.
    return before?.imagePath ?? null;
  },
});

/** Set another user's picture, replacing whatever they had. */
export async function setUserAvatar({
  userId,
  file,
}: {
  userId: string;
  file: File;
}): Promise<void> {
  const stored: { value: StoredFile | null } = { value: null };
  let replaced: string | null = null;
  try {
    replaced = await setUserAvatarCmd({ userId, file, stored });
  } catch (error) {
    // Rolled back: the row still points at the old file, so the new bytes go.
    if (stored.value) await remove(stored.value.path).catch(() => {});
    throw error;
  }
  // Committed: nothing references the previous file any more.
  if (replaced) await remove(replaced).catch(() => {});
}

const clearUserAvatarCmd = command({
  permission: "users:manage",
  audit: { action: "user.avatar.update", entityType: "User" },
  async handler(ctx, { userId }: { userId: string }) {
    const before = await ctx.tx.user.findUnique({
      where: { id: userId },
      select: { email: true, imagePath: true },
    });
    await ctx.tx.user.update({ where: { id: userId }, data: { imagePath: null } });
    ctx.audit({
      entityId: userId,
      entityRef: before?.email ?? null,
      meta: { cleared: true },
    });
    return before?.imagePath ?? null;
  },
});

/** Remove another user's picture. Row first, bytes second — see clearBranding. */
export async function clearUserAvatar(userId: string): Promise<void> {
  const removed = await clearUserAvatarCmd({ userId });
  if (removed) await remove(removed).catch(() => {});
}

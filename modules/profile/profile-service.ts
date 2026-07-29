import "server-only";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/rbac/session";
import type { PreferencesInput, UpdateNameInput } from "./profile-schema";

// The signed-in user acting on their own account. Functions here resolve the
// actor from the session rather than taking an id — a user can only ever read
// or mutate themselves through this module, so there is no id to spoof.
// Password changes are handled by Better Auth's client endpoint, not here.

export class NotAuthenticatedError extends Error {}

async function requireActorId(): Promise<string> {
  const actor = await getCurrentUser();
  if (!actor) throw new NotAuthenticatedError();
  return actor.id;
}

// Read-only view for the profile page: identity + the read-only "my access"
// summary (roles, super-admin, join date). RBAC is admin-managed, so these are
// shown but never editable here.
export async function getMyProfile() {
  const id = await requireActorId();
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      name: true,
      email: true,
      createdAt: true,
      isSuperAdmin: true,
      roles: { select: { role: { select: { name: true } } } },
      employee: { select: { id: true } },
    },
  });
  if (!user) throw new NotAuthenticatedError();
  return {
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
    isSuperAdmin: user.isSuperAdmin,
    roles: user.roles.map((r) => r.role.name),
    employeeId: user.employee?.id ?? null,
  };
}

export async function updateMyName(input: UpdateNameInput) {
  const id = await requireActorId();
  await prisma.user.update({
    where: { id },
    data: { name: input.name },
  });
}

// --- Per-user preferences (§4.4) --------------------------------------------

export type MyPreferences = {
  locale: string | null;
  theme: string | null;
  pageSize: number | null;
  defaultWarehouseId: string | null;
  defaultBankAccountId: string | null;
};

const NO_PREFERENCES: MyPreferences = {
  locale: null,
  theme: null,
  pageSize: null,
  defaultWarehouseId: null,
  defaultBankAccountId: null,
};

/** The actor's own preferences. All-null means "inherit the org defaults". */
export async function getMyPreferences(): Promise<MyPreferences> {
  const id = await requireActorId();
  const row = await prisma.userPreference.findUnique({
    where: { userId: id },
    select: {
      locale: true,
      theme: true,
      pageSize: true,
      defaultWarehouseId: true,
      defaultBankAccountId: true,
    },
  });
  return row ?? NO_PREFERENCES;
}

/**
 * Save the actor's preferences. Not a `command()`: there is no permission to
 * enforce (a user always owns their own preferences), and an audit row per
 * theme toggle would be noise in a log whose value is being readable.
 */
export async function updateMyPreferences(input: PreferencesInput) {
  const id = await requireActorId();
  return prisma.userPreference.upsert({
    where: { userId: id },
    update: input,
    create: { userId: id, ...input },
  });
}

// --- Active sessions (§4.6) -------------------------------------------------

export type MySession = {
  id: string;
  token: string;
  createdAt: Date;
  expiresAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
  /** The session this request is being made from — it can't be revoked here. */
  current: boolean;
};

/**
 * The actor's live sessions, newest first. Read directly from the table because
 * that IS the source of truth Better Auth maintains; revocation, however, goes
 * through Better Auth's own endpoints (see the sessions card) rather than a
 * DELETE here, so its internal caches stay consistent.
 */
export async function listMySessions(): Promise<MySession[]> {
  const id = await requireActorId();
  const active = await auth.api.getSession({ headers: await headers() });
  const currentToken = active?.session.token ?? null;

  const rows = await prisma.session.findMany({
    where: { userId: id, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      token: true,
      createdAt: true,
      expiresAt: true,
      ipAddress: true,
      userAgent: true,
    },
  });

  return rows.map((row) => ({ ...row, current: row.token === currentToken }));
}

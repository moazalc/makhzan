import "server-only";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/rbac/session";
import type { UpdateNameInput } from "./profile-schema";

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

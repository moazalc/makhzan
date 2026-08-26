import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { PermissionKey } from "@/lib/rbac/permissions";
import type { CurrentUser } from "@/lib/rbac/session";
import { setViewer } from "./viewer-state";

// ---------------------------------------------------------------------------
// Viewer helpers. These set what the mocked `getCurrentUser` returns AND create
// a real `user` row, because service writes record `userId` on ledger rows and a
// fabricated id would violate the FK.
//
// Note the shape mirrors CurrentUser exactly: if the real session ever gains a
// field, this stops compiling — which is the point.
// ---------------------------------------------------------------------------

type ViewerOptions = {
  name?: string;
  email?: string;
  disabled?: boolean;
  /** A stored avatar path, for a test that cares what the shell renders. */
  imagePath?: string | null;
};

async function createUserRow(options: ViewerOptions & { isSuperAdmin: boolean }) {
  const id = randomUUID();
  return prisma.user.create({
    data: {
      id,
      name: options.name ?? "Test User",
      email: options.email ?? `test-${id}@example.test`,
      emailVerified: true,
      isSuperAdmin: options.isSuperAdmin,
      disabled: options.disabled ?? false,
      imagePath: options.imagePath ?? null,
    },
  });
}

/** A user holding exactly the given permissions and nothing else. */
export async function asUser(
  permissions: PermissionKey[] = [],
  options: ViewerOptions = {},
): Promise<CurrentUser> {
  const row = await createUserRow({ ...options, isSuperAdmin: false });
  const viewer: CurrentUser = {
    id: row.id,
    name: row.name,
    email: row.email,
    imagePath: row.imagePath,
    isSuperAdmin: false,
    permissions: new Set<string>(permissions),
  };
  setViewer(viewer);
  return viewer;
}

/** A super admin — `can()` short-circuits, so every permission passes. */
export async function asSuperAdmin(options: ViewerOptions = {}): Promise<CurrentUser> {
  const row = await createUserRow({ ...options, isSuperAdmin: true });
  const viewer: CurrentUser = {
    id: row.id,
    name: row.name,
    email: row.email,
    imagePath: row.imagePath,
    isSuperAdmin: true,
    permissions: new Set<string>(),
  };
  setViewer(viewer);
  return viewer;
}

/** No session at all — `can(null, …)` is false, so everything is denied. */
export function asAnonymous(): void {
  setViewer(null);
}

/** Switch to an already-created viewer (e.g. back to an admin after a denial test). */
export function useViewer(viewer: CurrentUser | null): void {
  setViewer(viewer);
}

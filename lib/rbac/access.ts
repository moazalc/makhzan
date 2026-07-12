// Pure access predicate — client-safe (no server-only imports), so the topbar
// and sidebar can reuse the exact rule the server enforces. Super admins
// short-circuit; everyone else is checked against their flattened permission
// set.

import type { PermissionKey } from "./permissions";

export type Viewer = {
  isSuperAdmin: boolean;
  permissions: ReadonlySet<string>;
};

// Serializable form of a Viewer for crossing the server → client boundary (a Set
// can't be a Client Component prop).
export type AccessSnapshot = {
  isSuperAdmin: boolean;
  permissions: string[];
};

export function can(viewer: Viewer | null | undefined, key: PermissionKey): boolean {
  if (!viewer) return false;
  return viewer.isSuperAdmin || viewer.permissions.has(key);
}

// Builds a `can`-style predicate from a snapshot, for the client nav. Keys in
// the nav registry are plain strings, so this accepts `string`.
export function accessChecker(
  snapshot: AccessSnapshot,
): (key: string) => boolean {
  const permissions = new Set(snapshot.permissions);
  return (key) => snapshot.isSuperAdmin || permissions.has(key);
}

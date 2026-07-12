import "server-only";
import { can } from "./access";
import { getCurrentUser } from "./session";
import type { PermissionKey } from "./permissions";

// Thrown by `enforce()` when the current user lacks a permission. Server actions
// catch it to surface a form-level message; Server Component reads let it bubble
// to the nearest `forbidden.tsx` boundary.
export class ForbiddenError extends Error {
  constructor(public readonly permission: PermissionKey) {
    super(`Forbidden: missing permission "${permission}"`);
    this.name = "ForbiddenError";
  }
}

// Authoritative gate. Every read/write in the service layer starts here, so the
// permission check can't be bypassed by a page or action calling in directly.
export async function enforce(key: PermissionKey): Promise<void> {
  const user = await getCurrentUser();
  if (!can(user, key)) throw new ForbiddenError(key);
}

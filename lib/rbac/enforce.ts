import "server-only";
import { can } from "./access";
import { getCurrentUser } from "./session";
import { getLogger } from "@/lib/request-context";
import type { PermissionKey } from "./permissions";

// Thrown by `enforce()` when the current user lacks a permission. Server actions
// catch it to surface a form-level message; a Server Component read lets it
// bubble to the nearest error boundary — a page that wants a proper 403 instead
// calls `guardPage()` first (see ./guard.ts).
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
  if (can(user, key)) return;

  // A denial is logged at `warn`: this is the intrusion signal — someone probing
  // URLs, or a stale client invoking an action it no longer may. Phase 1's audit
  // log will persist the same event; this makes it visible today.
  const log = await getLogger();
  log.warn("permission denied", {
    permission: key,
    userId: user?.id ?? null,
    userEmail: user?.email ?? null,
  });

  throw new ForbiddenError(key);
}

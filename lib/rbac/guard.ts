import "server-only";
import { forbidden } from "next/navigation";
import { can } from "./access";
import { getCurrentUser } from "./session";
import { getLogger } from "@/lib/request-context";
import type { PermissionKey } from "./permissions";

/**
 * Page-level permission gate for Server Components.
 *
 * Call it at the top of a page whose whole purpose the viewer must be permitted
 * to see. A denial renders `app/(app)/forbidden.tsx` with a real 403 status,
 * instead of the generic error boundary offering a pointless "try again".
 *
 * This is **presentation, not the security boundary.** The authoritative check
 * is still `enforce()` inside `service.ts` (architecture §7) — this only makes
 * the denial legible. A page that forgets to call it is not insecure; it just
 * renders the wrong error page.
 *
 * Why a second function instead of teaching `enforce()` to do this: `forbidden()`
 * works by throwing a Next-internal navigation signal. In a Server Action that
 * signal would escape the action and replace the whole page with a 403, losing
 * the field-level FORBIDDEN message the forms are built around — and it has no
 * meaning at all outside a request (route handlers, scripts, tests). So the
 * service layer keeps throwing `ForbiddenError`, and pages opt into this.
 *
 * Usage:
 *   export default async function Page() {
 *     await guardPage("users:read");
 *     …
 *   }
 */
export async function guardPage(...keys: PermissionKey[]): Promise<void> {
  const user = await getCurrentUser();
  // Every listed key is required (AND). For "any of these", call it once with
  // the single key that actually gates the page.
  const missing = keys.filter((key) => !can(user, key));
  if (missing.length === 0) return;

  // Logged like an `enforce()` denial: the service never ran, so nothing else
  // would record that someone reached for this page.
  const log = await getLogger();
  log.warn("page denied", {
    permissions: missing,
    userId: user?.id ?? null,
    userEmail: user?.email ?? null,
  });

  forbidden();
}

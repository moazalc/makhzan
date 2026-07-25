import "server-only";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { writeAudit, type AuditRecord } from "@/lib/audit";

// ---------------------------------------------------------------------------
// Authentication events → the audit log (spec §3.8).
//
// These bypass lib/command.ts deliberately: there is no permission to enforce
// (on a failed sign-in there is no user yet) and no business transaction to
// join. They go straight to `writeAudit`.
//
// Why they matter more than they look: a failed sign-in carrying the attempted
// email is the brute-force signal, and it is the one thing in this table nobody
// can produce after the fact. The attempted PASSWORD is never recorded — not
// hashed, not truncated, not "just the length".
// ---------------------------------------------------------------------------

/**
 * Record an auth event. Never throws: an audit failure must not be able to stop
 * someone signing in, and the request that would surface the error is the one
 * request where the user can do least about it.
 */
export async function recordAuthEvent(record: AuditRecord): Promise<void> {
  try {
    await writeAudit(prisma, record);
  } catch (error) {
    logger.error("auth audit write failed", { action: record.action, error });
  }
}

/** ip + user agent from a raw request, matching lib/request-context.ts's rules. */
export function clientFromHeaders(headers: Headers): {
  ip: string | null;
  userAgent: string | null;
} {
  const forwarded = headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || headers.get("x-real-ip")?.trim() || null;
  return { ip: ip || null, userAgent: headers.get("user-agent") };
}

/** The denormalized actor snapshot, looked up once by id. */
export async function actorById(userId: string | null | undefined) {
  if (!userId) return { userId: null, userEmail: null, userName: null };
  const user = await prisma.user
    .findUnique({ where: { id: userId }, select: { email: true, name: true } })
    .catch(() => null);
  return { userId, userEmail: user?.email ?? null, userName: user?.name ?? null };
}

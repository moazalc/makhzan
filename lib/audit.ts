import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type { PrismaClient } from "@/lib/generated/prisma/client";
import type { AuditResult } from "@/lib/generated/prisma/enums";
import type { AuditAction } from "@/lib/audit-actions";

// ---------------------------------------------------------------------------
// The audit primitives: what a row contains, how a change is reduced to a
// minimal diff, and how it is written. `lib/command.ts` is the only routine
// caller — everything else goes through the envelope. Direct `writeAudit` use is
// for the handful of events that have no command behind them (auth lifecycle,
// where there is no session yet to enforce a permission against).
//
// The table is append-only by convention: nothing here updates or deletes.
// ---------------------------------------------------------------------------

export type { AuditResult };

/**
 * Field names whose values never reach the audit table, matched
 * case-insensitively on the KEY at any depth. A `passwordHash` sitting in an
 * audit row is a security incident, and the audit log is the one table most
 * likely to be exported, printed and emailed — so redaction happens here, on
 * the way in, not at call sites.
 *
 * Kept separate from lib/logger.ts's list on purpose: logs are transient, audit
 * rows are permanent, and the two may need to diverge.
 */
export const REDACTED_KEYS = [
  "password",
  "passwordhash",
  "newpassword",
  "currentpassword",
  "confirmpassword",
  "token",
  "sessiontoken",
  "secret",
  "authorization",
  "cookie",
  "apikey",
  "accesstoken",
  "refreshtoken",
] as const;

const REDACTED = new Set<string>(REDACTED_KEYS);
const MAX_DEPTH = 6;

/**
 * Anything → a value `Json` can hold, with redaction applied.
 *
 * The cases that matter here: Prisma `Decimal` (not JSON-serializable, and
 * flattening it into `{s,e,d}` would make money unreadable), `Date` (ISO string
 * so a diff renders and sorts), and `BigInt`. Cycles and runaway depth are
 * capped rather than thrown on — an audit write must never be the thing that
 * fails a business transaction.
 */
export function auditSafe(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return null;
  if (depth > MAX_DEPTH) return "[MAX_DEPTH]";

  const type = typeof value;
  if (type === "string" || type === "boolean") return value;
  if (type === "number") return Number.isFinite(value as number) ? value : String(value);
  if (type === "bigint") return (value as bigint).toString();
  if (type === "function" || type === "symbol") return `[${type}]`;

  if (value instanceof Date) return value.toISOString();
  if (Prisma.Decimal.isDecimal(value)) return value.toString();
  if (value instanceof Error) return `${value.name}: ${value.message}`;

  if (typeof value === "object") {
    if (seen.has(value)) return "[CIRCULAR]";
    seen.add(value);

    if (Array.isArray(value)) return value.map((item) => auditSafe(item, depth + 1, seen));

    // A class instance that knows how to represent itself (Decimal is handled
    // above; Buffer, URL and friends land here) beats walking its private fields.
    const proto = Object.getPrototypeOf(value) as object | null;
    if (proto && proto !== Object.prototype) {
      const toJSON = (value as { toJSON?: unknown }).toJSON;
      if (typeof toJSON === "function") {
        return auditSafe((toJSON as () => unknown).call(value), depth + 1, seen);
      }
      const asString = String(value);
      if (asString !== "[object Object]") return asString;
    }

    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = REDACTED.has(key.toLowerCase())
        ? "[REDACTED]"
        : auditSafe(nested, depth + 1, seen);
    }
    return out;
  }

  return String(value);
}

/** Fields never worth diffing: they change on every write and say nothing. */
const ALWAYS_IGNORED = ["updatedAt", "createdAt"];

/**
 * Shallow field-level diff of two rows, reduced to the keys that actually
 * changed and made JSON-safe. Returns `null` when nothing changed, which is the
 * caller's cue that the write was a no-op.
 *
 * Deliberately shallow and deliberately minimal: a full row snapshot per save
 * would make this the largest table in the database within a year, and nobody
 * reading "who changed the price" wants to scroll past 40 unchanged columns.
 * Nested objects (an invoice's lines) compare by their serialized form — a
 * change anywhere inside shows the whole sub-object on both sides, which is the
 * honest answer for a shallow diff.
 */
export function diff<T extends object>(
  before: T | null | undefined,
  after: T | null | undefined,
  options?: { ignore?: string[] },
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const ignore = new Set([...ALWAYS_IGNORED, ...(options?.ignore ?? [])]);

  const keys = new Set([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ]);

  const beforeOut: Record<string, unknown> = {};
  const afterOut: Record<string, unknown> = {};
  let changed = false;

  for (const key of keys) {
    if (ignore.has(key)) continue;

    const a = auditSafe((before as Record<string, unknown> | null | undefined)?.[key]);
    const b = auditSafe((after as Record<string, unknown> | null | undefined)?.[key]);
    if (JSON.stringify(a) === JSON.stringify(b)) continue;

    beforeOut[key] = a;
    afterOut[key] = b;
    changed = true;
  }

  return changed ? { before: beforeOut, after: afterOut } : null;
}

/** Everything one audit row can carry. `action` is the only required field. */
export type AuditRecord = {
  action: AuditAction;
  result?: AuditResult;
  entityType?: string | null;
  entityId?: string | null;
  entityRef?: string | null;
  userId?: string | null;
  userEmail?: string | null;
  userName?: string | null;
  error?: string | null;
  before?: unknown;
  after?: unknown;
  meta?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
};

type Db = Prisma.TransactionClient | PrismaClient;

/**
 * Insert one audit row. Pass the transaction client when the row describes a
 * change made in that transaction — that is the whole point: the trail either
 * commits with the change or rolls back with it, and can never claim something
 * happened that didn't.
 *
 * `userId` is passed through as a foreign key, so a fabricated id would throw;
 * the denormalized `userEmail`/`userName` are what survive the user's deletion.
 */
export async function writeAudit(db: Db, record: AuditRecord): Promise<void> {
  await db.auditLog.create({
    data: {
      action: record.action,
      result: record.result ?? "OK",
      entityType: record.entityType ?? null,
      entityId: record.entityId ?? null,
      entityRef: record.entityRef ?? null,
      userId: record.userId ?? null,
      userEmail: record.userEmail ?? null,
      userName: record.userName ?? null,
      error: record.error ?? null,
      before: toJson(record.before),
      after: toJson(record.after),
      meta: toJson(record.meta),
      ip: record.ip ?? null,
      userAgent: record.userAgent ?? null,
      requestId: record.requestId ?? null,
    },
  });
}

// Prisma distinguishes "column set to SQL NULL" from "column set to JSON null";
// an absent value should be the former, hence Prisma.DbNull rather than null.
function toJson(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (value === undefined || value === null) return Prisma.DbNull;
  const safe = auditSafe(value);
  if (safe === null) return Prisma.DbNull;
  return safe as Prisma.InputJsonValue;
}

/** `Error` → the one-line string the `error` column holds. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

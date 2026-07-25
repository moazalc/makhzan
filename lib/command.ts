import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce, ForbiddenError } from "@/lib/rbac/enforce";
import { getCurrentUser, type CurrentUser } from "@/lib/rbac/session";
import { getClientInfo, getLogger, getRequestId } from "@/lib/request-context";
import { describeError, writeAudit, type AuditRecord } from "@/lib/audit";
import { dispatchEvents, type DomainEvent } from "@/lib/events";
import type { AuditAction } from "@/lib/audit-actions";
import type { PermissionKey } from "@/lib/rbac/permissions";

// ---------------------------------------------------------------------------
// The command envelope — the one place a mutation passes through.
//
// Why this exists (spec §1.1): RBAC survives being one `enforce()` line per
// function because it *is* one line. Audit and notifications are not: doing
// them per call site means touching ~168 service functions today and every new
// one forever, and the one that gets forgotten is the one that mattered. So the
// seam runs, in order:
//
//   permission check → transaction → handler → audit row (same transaction)
//   → commit → post-commit event dispatch
//
// Adoption is incremental by design. A service function that still calls
// `enforce()` directly keeps working, untouched, forever; `enforce()` remains
// exported and valid. Migrate a module when there is a reason to.
//
// What this is NOT: a place to catch errors. `ForbiddenError` and the domain
// errors (`SystemRoleError`, `SelfActionError`, `NegativeStockError`, …)
// propagate unchanged, because the action layer catches them BY TYPE to build
// its field-level messages. The envelope observes; it never swallows.
// ---------------------------------------------------------------------------

/** Everything a handler is allowed to know about its invocation. */
export type CommandCtx = {
  /**
   * The transaction the handler runs in. Pass it down to every helper that
   * writes (`applyMovement(tx, …)`, `postTransaction(tx, …)`) — a write that
   * uses the global `prisma` client instead escapes the transaction and will
   * survive a rollback.
   */
  tx: Prisma.TransactionClient;
  /** Non-null: `enforce()` already ran, and it denies an absent session. */
  user: CurrentUser;
  requestId: string;
  /** Queue a domain event; dispatched AFTER the transaction commits. */
  emit: (event: DomainEvent) => void;
  /** Refine what gets written to the audit row. Merges; call it more than once. */
  audit: (patch: Partial<AuditDraft>) => void;
};

export type AuditDraft = {
  /** From the fixed vocabulary in lib/audit-actions.ts. */
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  /** Human ref — "T0042", "INV-2026-0001". What someone actually searches for. */
  entityRef?: string | null;
  before?: unknown;
  after?: unknown;
  meta?: Record<string, unknown>;
};

export type CommandDef<I, O> = {
  permission: PermissionKey;
  /** Static part of the audit record; the handler refines it via `ctx.audit()`. */
  audit: Pick<AuditDraft, "action" | "entityType"> | false;
  /** Prisma tx options — invoices/banking need Serializable in places. */
  txOptions?: {
    isolationLevel?: Prisma.TransactionIsolationLevel;
    timeout?: number;
    maxWait?: number;
  };
  handler: (ctx: CommandCtx, input: I) => Promise<O>;
};

/**
 * Wrap a mutation. The returned function keeps the signature call sites already
 * use, with one constraint: a command takes exactly one input value. Multi-arg
 * service functions become `{ id, input }` — during a migration, keep a thin
 * `export async function updateX(id, input) { return updateXCmd({ id, input }) }`
 * shim so the diff stays inside service.ts.
 *
 * Do NOT call a command from inside another command's handler: that opens a
 * nested transaction. Extract the shared logic into a plain
 * `async function core(tx, …)` and have both commands call it.
 */
export function command<I, O>(def: CommandDef<I, O>): (input: I) => Promise<O> {
  return async function run(input: I): Promise<O> {
    const requestId = await getRequestId();

    // 1. Permission. A denial is the single most valuable thing in this table —
    //    it is the intrusion signal — so it is recorded before rethrowing. There
    //    is no transaction open yet, hence the plain client.
    try {
      await enforce(def.permission);
    } catch (error) {
      if (error instanceof ForbiddenError && def.audit) {
        await safeAudit({
          ...(await actorFields()),
          action: def.audit.action,
          entityType: def.audit.entityType,
          result: "FORBIDDEN",
          error: describeError(error),
          meta: { permission: def.permission },
          requestId,
        });
      }
      throw error;
    }

    // `enforce` passed, so there is a session: `can(null, …)` is false for every
    // key, super admin included.
    const user = (await getCurrentUser()) as CurrentUser;
    const client = await getClientInfo();

    let draft: AuditDraft | null = def.audit
      ? { action: def.audit.action, entityType: def.audit.entityType }
      : null;
    const events: DomainEvent[] = [];

    let result: O;
    try {
      result = await prisma.$transaction(async (tx) => {
        const out = await def.handler(
          {
            tx,
            user,
            requestId,
            emit: (event) => void events.push(event),
            audit: (patch) => {
              if (draft) draft = { ...draft, ...patch };
            },
          },
          input,
        );

        // 2. The audit row goes in the SAME transaction as the change. If the
        //    handler throws after this point the row rolls back with it, so the
        //    trail can never claim something happened that didn't.
        if (draft) {
          await writeAudit(tx, {
            ...actorOf(user),
            ...draft,
            result: "OK",
            ip: client.ip,
            userAgent: client.userAgent,
            requestId,
          });
        }

        return out;
      }, def.txOptions);
    } catch (error) {
      // 3. The OK row is gone with the rollback; record the failure separately,
      //    outside the (now dead) transaction.
      const log = await getLogger();
      log.error("command failed", {
        action: def.audit ? def.audit.action : null,
        permission: def.permission,
        userId: user.id,
        error,
      });

      if (def.audit) {
        await safeAudit({
          ...actorOf(user),
          action: def.audit.action,
          entityType: def.audit.entityType,
          result: "ERROR",
          error: describeError(error),
          ip: client.ip,
          userAgent: client.userAgent,
          requestId,
        });
      }
      throw error;
    }

    // 4. Only now — the work is durable, so a notification about it is true.
    await dispatchEvents(events, { userId: user.id, requestId });

    return result;
  };
}

function actorOf(user: CurrentUser) {
  return { userId: user.id, userEmail: user.email, userName: user.name };
}

async function actorFields() {
  const user = await getCurrentUser();
  const client = await getClientInfo();
  return {
    userId: user?.id ?? null,
    userEmail: user?.email ?? null,
    userName: user?.name ?? null,
    ip: client.ip,
    userAgent: client.userAgent,
  };
}

/**
 * An out-of-transaction audit write that cannot become the reason a request
 * fails. Used for the FORBIDDEN and ERROR rows, where something has already
 * gone wrong and the caller is about to see the real error: losing the audit
 * row is bad, replacing a meaningful `ForbiddenError` with a Prisma error from
 * the logger is worse.
 */
async function safeAudit(record: AuditRecord): Promise<void> {
  try {
    await writeAudit(prisma, record);
  } catch (error) {
    const log = await getLogger();
    log.error("audit write failed", { action: record.action, error });
  }
}

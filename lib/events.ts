import "server-only";
import { logger } from "@/lib/logger";

// ---------------------------------------------------------------------------
// Domain events. A command handler queues them with `ctx.emit()`; the envelope
// dispatches them AFTER its transaction commits, never inside it — a
// notification about an invoice that rolled back is a bug that is very hard to
// take back once it has left the building as an email.
//
// Today the dispatcher only logs. Phase 5 (email & notifications) replaces the
// body of `dispatchEvents` with real subscribers; nothing at the call sites
// changes, which is the point of emitting from day one.
// ---------------------------------------------------------------------------

export type DomainEvent = {
  /** Mirrors the audit vocabulary in past tense: "third-party.updated". */
  type: string;
  entityType?: string;
  entityId?: string | null;
  entityRef?: string | null;
  meta?: Record<string, unknown>;
};

export type EventContext = {
  userId?: string | null;
  requestId?: string | null;
};

/**
 * Deliver queued events. Never throws: a failed notification must not turn a
 * committed business transaction into an error the user sees, because the work
 * is already done and retrying the action would double it.
 */
export async function dispatchEvents(
  events: readonly DomainEvent[],
  context: EventContext = {},
): Promise<void> {
  if (events.length === 0) return;

  for (const event of events) {
    try {
      logger.debug("domain event", {
        event: event.type,
        entityType: event.entityType,
        entityId: event.entityId,
        ...context,
      });
    } catch (error) {
      logger.error("event dispatch failed", { event: event.type, error });
    }
  }
}

import { Prisma } from "@/lib/generated/prisma/client";
import type { OpenInvoiceRow } from "./service";

// ---------------------------------------------------------------------------
// How late ONE party's open invoices are, for the party page.
//
// The same predicate as `getOpenInvoiceSummary` (the dashboard), written as a
// pure function over rows the page already has: an invoice is late iff its due
// date is before now minus the grace period, and its bucket is measured from
// that cutoff. Two definitions of "late" is how the dashboard would say a
// customer is fine while their own page says they are 40 days behind.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

export type DueState =
  | { kind: "late"; days: number }
  | { kind: "due"; days: number }
  | { kind: "none" };

/**
 * Where one invoice stands against its due date, for its row. Stated from the
 * due date itself ("12 days late"), not from the grace cutoff — the customer
 * agreed to the date, not to our slack — but it only reads as LATE once the
 * grace period has passed, so the row and the aging bar agree.
 */
export function dueState(dueDate: string | null, graceDays: number, now: Date): DueState {
  if (!dueDate) return { kind: "none" };
  const due = new Date(dueDate).getTime();
  const cutoff = now.getTime() - graceDays * DAY_MS;
  if (due < cutoff) return { kind: "late", days: Math.floor((now.getTime() - due) / DAY_MS) };
  return { kind: "due", days: Math.max(0, Math.ceil((due - now.getTime()) / DAY_MS)) };
}

export type PartyAging = {
  currency: string;
  late: Prisma.Decimal;
  /** 1–30 days past the grace cutoff, then 31–60, then 60+. */
  d30: Prisma.Decimal;
  d60: Prisma.Decimal;
  d90: Prisma.Decimal;
};

/** Per currency — positions, never summed across currencies. Only currencies with something late. */
export function ageOpenInvoices(
  rows: Pick<OpenInvoiceRow, "currency" | "dueDate" | "remaining">[],
  graceDays: number,
  now: Date,
): PartyAging[] {
  const cutoff = now.getTime() - graceDays * DAY_MS;
  const byCurrency = new Map<string, PartyAging>();
  for (const row of rows) {
    if (!row.dueDate) continue;
    const due = new Date(row.dueDate).getTime();
    if (due >= cutoff) continue;
    const zero = new Prisma.Decimal(0);
    const bucket = byCurrency.get(row.currency) ?? {
      currency: row.currency,
      late: zero,
      d30: zero,
      d60: zero,
      d90: zero,
    };
    const amount = new Prisma.Decimal(row.remaining);
    const daysLate = Math.floor((cutoff - due) / DAY_MS);
    bucket.late = bucket.late.plus(amount);
    if (daysLate < 30) bucket.d30 = bucket.d30.plus(amount);
    else if (daysLate < 60) bucket.d60 = bucket.d60.plus(amount);
    else bucket.d90 = bucket.d90.plus(amount);
    byCurrency.set(row.currency, bucket);
  }
  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

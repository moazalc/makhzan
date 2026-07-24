import type { InvoiceStatus } from "@/lib/generated/prisma/client";

// A credit note's stored `status` never leaves VALIDATED — refunds only move
// `refundedAmount`, never the row's status. So the "unpaid / partly paid / paid"
// chip has to be DERIVED from how much of the note has actually been handed back,
// or it would read "Unpaid" forever even after a full refund. DRAFT and
// CANCELLED pass straight through; everything else is decided by the refund
// progress. (PURCHASE credit notes have no refund flow yet, so they stay at the
// "unpaid" end, which is accurate — nothing has come back.)
export function creditNoteDisplayStatus(row: {
  status: InvoiceStatus;
  total: { toString(): string };
  refundedAmount: { toString(): string };
}): InvoiceStatus {
  if (row.status === "DRAFT" || row.status === "CANCELLED") return row.status;
  const total = Number(row.total.toString());
  const refunded = Number(row.refundedAmount.toString());
  if (total > 0 && refunded >= total) return "PAID";
  if (refunded > 0) return "PARTIALLY_PAID";
  return "VALIDATED";
}

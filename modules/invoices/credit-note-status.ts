import type { InvoiceStatus } from "@/lib/generated/prisma/client";

/**
 * What happened to the money on a return, which is what its status chip says.
 *
 * A return's stored `status` never leaves VALIDATED — refunds only move
 * `refundedAmount` — so the chip is DERIVED, measured against `creditOpened`
 * (the part of the return that put the party in credit):
 *
 *   ABSORBED         nothing opened: the return just came off what they owed
 *   CREDIT           credit opened, none of it paid back yet
 *   PARTLY_REFUNDED  some of it paid back
 *   REFUNDED         all of it paid back
 *
 * Same on both sides: a vendor return refunds too (`postRefund` handles both
 * directions). DRAFT (old drafts only) and CANCELLED pass straight through.
 */
export const RETURN_STATUSES = ["ABSORBED", "CREDIT", "PARTLY_REFUNDED", "REFUNDED"] as const;
export type ReturnMoneyStatus = (typeof RETURN_STATUSES)[number];
export type ReturnStatus = ReturnMoneyStatus | Extract<InvoiceStatus, "DRAFT" | "CANCELLED">;

type Amount = { toString(): string };

export function returnStatus(row: {
  status: InvoiceStatus;
  creditOpened: Amount;
  refundedAmount: Amount;
}): ReturnStatus {
  if (row.status === "DRAFT" || row.status === "CANCELLED") return row.status;
  const opened = Number(row.creditOpened.toString());
  const refunded = Number(row.refundedAmount.toString());
  // A return from before `creditOpened` existed can have been refunded without
  // opening credit of its own (the old cap allowed it). Money left; say so.
  if (opened <= 0) return refunded > 0 ? "REFUNDED" : "ABSORBED";
  if (refunded >= opened) return "REFUNDED";
  if (refunded > 0) return "PARTLY_REFUNDED";
  return "CREDIT";
}

import type { CreditDirection } from "@/lib/generated/prisma/client";
import type { StatusTone } from "@/components/ui/status-badge";
import type { StatementLine } from "./statement";

// ---------------------------------------------------------------------------
// What a statement row IS, in the words a reader uses — "Invoice", "Payment",
// "Credit note" — for the badge on each row.
//
// The entry type alone cannot say it: an invoice and a credit note are both
// entries whose source is an INVOICE, told apart only by which way they moved
// the balance, and a payment is any entry a cash movement settled. So the kind
// is derived from the three facts together, here, once.
// ---------------------------------------------------------------------------

export type LineKind =
  | "invoice"
  | "creditNote"
  | "discount"
  | "payment"
  | "opening"
  | "adjustment"
  | "loan"
  | "transfer"
  | "expense"
  | "landedCost"
  | "other";

/** Whether the row raised the balance on its side — a charge, not a payment. */
function raises(line: Pick<StatementLine, "debit" | "credit">, direction: CreditDirection) {
  return direction === "RECEIVABLE" ? line.debit !== null : line.credit !== null;
}

export function lineKind(
  line: Pick<StatementLine, "type" | "sourceType" | "settledVia" | "debit" | "credit">,
  direction: CreditDirection,
): LineKind {
  switch (line.type) {
    case "OPENING":
      return "opening";
    case "ADJUSTMENT":
      return "adjustment";
    case "PARTY_SETTLEMENT":
      return "transfer";
    case "LOAN_GIVEN":
    case "LOAN_REPAID":
      return "loan";
    case "DISCOUNT":
      return "discount";
  }
  // Money actually moved against it: whatever the source, the reader's word is
  // "payment".
  if (line.settledVia) return "payment";
  switch (line.sourceType) {
    case "INVOICE":
      return raises(line, direction) ? "invoice" : "creditNote";
    case "LOAN":
      return "loan";
    case "EXPENSE":
      return "expense";
    case "LANDED_COST":
      return "landedCost";
    case "SETTLEMENT":
      return "transfer";
  }
  return line.type === "SETTLEMENT" ? "payment" : "other";
}

export const LINE_KIND_TONE: Record<LineKind, StatusTone> = {
  invoice: "info",
  creditNote: "warning",
  discount: "warning",
  payment: "success",
  opening: "neutral",
  adjustment: "neutral",
  loan: "info",
  transfer: "neutral",
  expense: "neutral",
  landedCost: "neutral",
  other: "neutral",
};

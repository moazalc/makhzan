import type { StatusTone } from "@/components/ui/status-badge";

// Where each document type decides what its status *means*. The colour of a tone
// lives in one place (StatusBadge); the meaning of a status lives here. Split by
// document kind on purpose: VALIDATED is an unpaid liability on an invoice but a
// completed hand-off on a goods receipt — same word, opposite sentiment.
export type ResolvedStatus = { tone: StatusTone; strike?: boolean };

// Invoices, vendor invoices, and credit notes — money-owed semantics.
// (Credit-note chips pass their *derived* status; see creditNoteDisplayStatus.)
export function paymentDocTone(status: string): ResolvedStatus {
  switch (status) {
    case "VALIDATED":
      return { tone: "danger" }; // validated but unpaid = outstanding
    case "PARTIALLY_PAID":
      return { tone: "warning" };
    case "PAID":
      return { tone: "success" };
    case "CANCELLED":
      return { tone: "neutral", strike: true };
    default: // DRAFT and anything new
      return { tone: "neutral" };
  }
}

// Goods receipts — VALIDATED means the stock actually arrived: that's good.
export function receiptTone(status: string): ResolvedStatus {
  switch (status) {
    case "VALIDATED":
      return { tone: "success" };
    case "CANCELLED":
      return { tone: "neutral", strike: true };
    default:
      return { tone: "neutral" };
  }
}

// Sales/purchase orders — CONFIRMED is an active, committed order.
export function orderTone(status: string): ResolvedStatus {
  switch (status) {
    case "CONFIRMED":
      return { tone: "info" }; // active, committed order
    case "DELIVERED":
      return { tone: "success" };
    case "CANCELLED":
      return { tone: "danger", strike: true };
    default:
      return { tone: "neutral" };
  }
}

// Payment status on payslips / expenses (UNPAID / PARTIAL / PAID).
export function payableTone(status: string): ResolvedStatus {
  switch (status) {
    case "PAID":
      return { tone: "success" };
    case "PARTIAL":
      return { tone: "warning" };
    case "UNPAID":
      return { tone: "danger" };
    default:
      return { tone: "neutral" };
  }
}

// Loans (OPEN / SETTLED / REVERSED).
export function loanTone(status: string): ResolvedStatus {
  switch (status) {
    case "OPEN":
      return { tone: "info" }; // still outstanding, being repaid
    case "SETTLED":
      return { tone: "success" };
    case "REVERSED":
      return { tone: "danger", strike: true };
    default:
      return { tone: "neutral" };
  }
}

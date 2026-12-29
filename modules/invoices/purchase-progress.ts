import { isolate } from "@/lib/bidi";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatMoney } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import type { ProgressStep } from "./components/sale-progress";
import type { ReceivingState } from "./service";

// ---------------------------------------------------------------------------
// Where a purchase has got to: order → vendor's bill → goods in → paid
// (2026-09-22 redesign). The purchase mirror of `saleSteps`, drawn by the same
// `SaleProgress` line on the PO page and on the vendor invoice page. The bill
// comes before the goods because receiving needs a validated bill — it is what
// fixes the cost the goods land at.
// ---------------------------------------------------------------------------

export type PurchaseProgressInput = {
  order: { id: string; ref: string; status: string } | null;
  invoice: {
    id: string;
    label: string;
    status: string;
    date: Date;
    validatedAt: Date | null;
    total: string;
    paid: string;
    currency: string;
    /** Nothing left to pay. */
    settled: boolean;
  } | null;
  /**
   * How much of the order has come in, and when it last did. Null when there
   * is nothing to receive — no order behind the bill, or no stock on it.
   */
  receiving: { state: ReceivingState; lastAt: Date | null; receiptId: string | null } | null;
  locale: Locale;
  calendar: Calendar;
  t: Dictionary["purchases"]["progress"];
};

/** The steps, in order. Pure, so the rules can be tested without a page. */
export function purchaseSteps({
  order,
  invoice,
  receiving,
  locale,
  calendar,
  t,
}: PurchaseProgressInput): ProgressStep[] {
  const date = (d: Date) => formatDate(d, { locale, calendar });
  const steps: ProgressStep[] = [];
  const cancelled = invoice?.status === "CANCELLED" || (!invoice && order?.status === "CANCELLED");

  if (order) {
    steps.push({
      key: "order",
      label:
        order.status === "DRAFT" ? t.orderDraft : order.status === "CANCELLED" ? t.orderCancelled : t.confirmed,
      detail: order.ref,
      href: `/invoices/purchases/orders/${order.id}`,
      state: order.status === "DRAFT" ? "current" : order.status === "CANCELLED" ? "cancelled" : "done",
    });
  }

  if (!invoice) {
    steps.push({ key: "invoice", label: t.notBilled, state: cancelled ? "cancelled" : "todo" });
  } else {
    const draft = invoice.status === "DRAFT";
    steps.push({
      key: "invoice",
      label: invoice.status === "CANCELLED" ? t.cancelled : draft ? t.billDraft : t.billed,
      detail: draft ? invoice.label : `${isolate(invoice.label)} · ${isolate(date(invoice.validatedAt ?? invoice.date))}`,
      href: `/invoices/purchases/${invoice.id}`,
      state: invoice.status === "CANCELLED" ? "cancelled" : draft ? "current" : "done",
    });
  }

  if (receiving) {
    steps.push({
      key: "receipt",
      label:
        receiving.state === "full"
          ? t.received
          : receiving.state === "partial"
            ? t.partlyReceived
            : t.notReceived,
      detail: receiving.lastAt ? date(receiving.lastAt) : null,
      // One receipt is that receipt; several are listed on the order.
      href: receiving.receiptId
        ? `/invoices/purchases/receipts/${receiving.receiptId}`
        : null,
      state: cancelled
        ? "cancelled"
        : receiving.state === "full"
          ? "done"
          : receiving.state === "partial"
            ? "partial"
            : "todo",
    });
  }

  const paid = Number(invoice?.paid ?? 0);
  steps.push({
    key: "payment",
    label: !invoice
      ? t.unpaid
      : invoice.settled
        ? t.paid
        : paid > 0
          ? fill(t.partlyPaid, {
              paid: formatMoney(invoice.paid, invoice.currency, locale),
              total: formatMoney(invoice.total, invoice.currency, locale),
            })
          : t.unpaid,
    state: cancelled
      ? "cancelled"
      : invoice?.settled && invoice.status !== "DRAFT"
        ? "done"
        : paid > 0
          ? "partial"
          : "todo",
  });
  return steps;
}

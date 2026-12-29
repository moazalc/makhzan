import { isolate } from "@/lib/bidi";
import Link from "next/link";
import { Check, CircleDashed, CircleDot, X } from "lucide-react";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatMoney } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import { cn } from "@/lib/utils";


// ---------------------------------------------------------------------------
// Where a sale has got to: order → invoice → delivered → paid (2026-09-22
// redesign). The same line on the order page and on the invoice page, so a
// reader landing on either sees the whole sale and can step to the other
// document. It replaced two loose badges ("Validated", "Not delivered") and a
// link to the order hidden in the ⋯ menu.
// ---------------------------------------------------------------------------

export type StepState = "done" | "partial" | "current" | "todo" | "cancelled";

export type ProgressStep = {
  // "receipt" is the purchase side's delivery — see purchase-progress.
  key: "order" | "invoice" | "delivery" | "receipt" | "payment";
  label: string;
  detail?: string | null;
  href?: string | null;
  state: StepState;
};

type T = Dictionary["invoices"]["sale"]["progress"];

export type SaleProgressInput = {
  order: { id: string; ref: string; status: string; date: Date } | null;
  invoice: {
    id: string;
    label: string;
    status: string;
    date: Date;
    validatedAt: Date | null;
    deliveredAt: Date | null;
    total: string;
    paid: string;
    currency: string;
    /** Nothing left to collect — paid, or credited to nothing. */
    settled: boolean;
  } | null;
  /** False when nothing on the sale is stock (a service) — no delivery step. */
  hasGoods: boolean;
  locale: Locale;
  calendar: Calendar;
  t: T;
};

/** The steps, in order. Pure, so the rules can be tested without a page. */
export function saleSteps({ order, invoice, hasGoods, locale, calendar, t }: SaleProgressInput): ProgressStep[] {
  const date = (d: Date) => formatDate(d, { locale, calendar });
  const steps: ProgressStep[] = [];
  const cancelled = invoice?.status === "CANCELLED" || (!invoice && order?.status === "CANCELLED");

  if (order) {
    steps.push({
      key: "order",
      label:
        order.status === "DRAFT"
          ? t.orderDraft
          : order.status === "CANCELLED"
            ? t.orderCancelled
            : t.confirmed,
      detail: order.ref,
      href: `/invoices/orders/${order.id}`,
      state: order.status === "DRAFT" ? "current" : order.status === "CANCELLED" ? "cancelled" : "done",
    });
  }

  if (!invoice) {
    steps.push({ key: "invoice", label: t.notInvoiced, state: cancelled ? "cancelled" : "todo" });
  } else {
    const draft = invoice.status === "DRAFT";
    steps.push({
      key: "invoice",
      label: invoice.status === "CANCELLED" ? t.cancelled : draft ? t.invoiceDraft : t.invoiced,
      detail: draft ? invoice.label : `${isolate(invoice.label)} · ${isolate(date(invoice.validatedAt ?? invoice.date))}`,
      href: `/invoices/${invoice.id}`,
      state: invoice.status === "CANCELLED" ? "cancelled" : draft ? "current" : "done",
    });
  }

  if (hasGoods) {
    steps.push({
      key: "delivery",
      label: invoice?.deliveredAt ? t.delivered : t.notDelivered,
      detail: invoice?.deliveredAt ? date(invoice.deliveredAt) : null,
      state: cancelled ? "cancelled" : invoice?.deliveredAt ? "done" : "todo",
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

const ICON = {
  done: Check,
  partial: CircleDot,
  current: CircleDot,
  todo: CircleDashed,
  cancelled: X,
} as const;

const TONE: Record<StepState, string> = {
  done: "bg-success text-white",
  partial: "bg-warning/20 text-warning",
  current: "bg-primary/15 text-primary",
  todo: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

export function SaleProgress({ steps }: { steps: ProgressStep[] }) {
  return (
    <ol className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-0">
      {steps.map((step, i) => {
        const Icon = ICON[step.state];
        const body = (
          <span className="flex items-center gap-2.5">
            <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", TONE[step.state])}>
              <Icon className="size-4" />
            </span>
            <span className="min-w-0">
              <span
                className={cn(
                  "block text-sm font-medium",
                  step.state === "todo" && "text-muted-foreground",
                  step.state === "cancelled" && "text-muted-foreground line-through",
                )}
              >
                {step.label}
              </span>
              {step.detail && (
                <span className="block truncate text-xs text-muted-foreground">{step.detail}</span>
              )}
            </span>
          </span>
        );
        return (
          <li key={step.key} className="flex items-center sm:flex-1 sm:last:flex-none">
            {step.href ? (
              <Link href={step.href} className="rounded-md hover:bg-muted/60 sm:-m-1.5 sm:p-1.5">
                {body}
              </Link>
            ) : (
              body
            )}
            {i < steps.length - 1 && (
              <span aria-hidden className="mx-3 hidden h-px flex-1 bg-border sm:block" />
            )}
          </li>
        );
      })}
    </ol>
  );
}

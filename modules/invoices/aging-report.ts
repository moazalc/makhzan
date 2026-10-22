import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import type { ReportParams, ReportResult } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// Aging — who owes us, and how late.
//
// The DOCUMENT lens, not the ledger one. architecture §16 keeps those
// deliberately distinct, and "aging" universally means open documents: a list
// of invoices somebody can be shown and asked about, not a FIFO unwinding of a
// running balance.
//
// The outstanding figure comes from `invoiceRemaining` — the same function the
// payment paths and the statement already use. That is deliberate and it is the
// most important line in this file: that arithmetic was written out four times
// once, and the fourth copy drifted into telling a party their opening balance
// was "held by open invoices". This report does not add a fifth.
//
// Which is also why this is not one clever SQL statement. Aging reads only OPEN
// documents — bounded by how many invoices are unpaid, not by history — so
// pulling them and folding them in TypeScript costs little and keeps the
// definition in one place. If it ever stops being cheap, the fix is a snapshot
// of THIS report, not a re-implementation of the arithmetic.
// ---------------------------------------------------------------------------

export type AgingRow = {
  id: string;
  label: string;
  current: string;
  d1to30: string;
  d31to60: string;
  d61to90: string;
  d90plus: string;
  total: string;
  /** How many open documents sit behind the figure. */
  documents: number;
};

export type AgingExtra = {
  /** Receivable and payable are separate reports on one page. Never netted (R6). */
  side: "receivable" | "payable";
  /** A position keeps its currency (R1), so one is chosen rather than summed. */
  currency: string;
};

const ZERO = new Prisma.Decimal(0);
const DAY_MS = 86_400_000;

type Bucket = "current" | "d1to30" | "d31to60" | "d61to90" | "d90plus";

/**
 * Which bucket a lateness in days falls in.
 *
 * FIXED, not configurable. A configurable bucket set is how two people end up
 * comparing two reports that disagree and neither of them is wrong.
 *
 * Zero days late is CURRENT: an invoice due today has not been missed.
 */
function bucketFor(daysLate: number): Bucket {
  if (daysLate <= 0) return "current";
  if (daysLate <= 30) return "d1to30";
  if (daysLate <= 60) return "d31to60";
  if (daysLate <= 90) return "d61to90";
  return "d90plus";
}

const emptyBuckets = (): Record<Bucket, Prisma.Decimal> => ({
  current: ZERO,
  d1to30: ZERO,
  d31to60: ZERO,
  d61to90: ZERO,
  d90plus: ZERO,
});

export async function runAging(
  params: ReportParams<AgingExtra>,
): Promise<ReportResult<AgingRow>> {
  await enforce("reports:receivables");
  await enforce("invoices:read");

  // Aging is a POSITION, so the period's end is an as-of date rather than a
  // window: a document raised after it did not exist yet, and one raised before
  // it counts however old the period's start is.
  const asOf = new Date(params.period.to.getTime() - 1);
  const direction = params.extra.side === "payable" ? "PURCHASE" : "SALE";

  const invoices = await prisma.invoice.findMany({
    where: {
      direction,
      type: "INVOICE",
      // PAID is excluded here as an optimisation only; `invoiceRemaining` is
      // still what decides, because an over-credited PARTIALLY_PAID invoice can
      // also come out at or below zero.
      status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
      date: { lte: asOf },
    },
    select: {
      id: true,
      currency: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      date: true,
      dueDate: true,
      customerId: true,
      customer: { select: { name: true, displayName: true } },
      // A credit note reduces the invoice it credits rather than appearing as
      // its own aged row: a return is not a debt somebody owes us late.
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });

  const perParty = new Map<
    string,
    { label: string; buckets: Record<Bucket, Prisma.Decimal>; documents: number }
  >();
  const currencies = new Set<string>();
  let agedFromInvoiceDate = 0;

  for (const invoice of invoices) {
    currencies.add(invoice.currency);
    if (invoice.currency !== params.extra.currency) continue;

    const remaining = invoiceRemaining(invoice);
    // Not floored at zero upstream, deliberately — an over-credited invoice
    // means the party is in credit, which is not an aged debt and is somebody
    // else's report.
    if (remaining.lessThanOrEqualTo(0)) continue;

    // dueDate is nullable and often unset in practice. Dropping those invoices
    // would understate what is owed; calling them current would hide the oldest
    // debts in the business. The fallback is counted, and the screen names it.
    const due = invoice.dueDate ?? invoice.date;
    if (!invoice.dueDate) agedFromInvoiceDate += 1;

    const daysLate = Math.floor((asOf.getTime() - due.getTime()) / DAY_MS);
    const bucket = bucketFor(daysLate);

    const entry =
      perParty.get(invoice.customerId) ??
      {
        label: invoice.customer.displayName || invoice.customer.name,
        buckets: emptyBuckets(),
        documents: 0,
      };
    entry.buckets[bucket] = entry.buckets[bucket].plus(remaining);
    entry.documents += 1;
    perParty.set(invoice.customerId, entry);
  }

  const rows: AgingRow[] = [...perParty].map(([id, entry]) => ({
    id,
    label: entry.label,
    ...renderBuckets(entry.buckets),
    documents: entry.documents,
  }));

  // Biggest debt first: the order anyone chasing money would work through.
  rows.sort((a, b) => Number(b.total) - Number(a.total));

  return {
    rows,
    totals: rows.length ? totalsOf(rows) : null,
    meta: {
      rowCount: rows.length,
      // The report is denominated in the CHOSEN currency, not the books' base:
      // a position keeps its own.
      baseCurrency: params.extra.currency,
      currencies: [...currencies].sort(),
      agedFromInvoiceDate,
    },
  };
}

function renderBuckets(buckets: Record<Bucket, Prisma.Decimal>) {
  const total = Object.values(buckets).reduce((sum, value) => sum.plus(value), ZERO);
  const at = (bucket: Bucket) => buckets[bucket].toDecimalPlaces(2).toString();
  return {
    current: at("current"),
    d1to30: at("d1to30"),
    d31to60: at("d31to60"),
    d61to90: at("d61to90"),
    d90plus: at("d90plus"),
    total: total.toDecimalPlaces(2).toString(),
  };
}

function totalsOf(rows: AgingRow[]): AgingRow {
  const sum = (pick: (row: AgingRow) => string) =>
    rows.reduce((acc, row) => acc.plus(pick(row)), ZERO).toDecimalPlaces(2).toString();

  return {
    id: "__total__",
    label: "",
    current: sum((r) => r.current),
    d1to30: sum((r) => r.d1to30),
    d31to60: sum((r) => r.d31to60),
    d61to90: sum((r) => r.d61to90),
    d90plus: sum((r) => r.d90plus),
    total: sum((r) => r.total),
    documents: rows.reduce((acc, row) => acc + row.documents, 0),
  };
}

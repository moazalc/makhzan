import "server-only";
import {
  Prisma,
  type CreditDirection,
  type Currency,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// Manual ledger entries (spec §4).
//
// The ledger is otherwise strictly document-driven: every AccountTransaction is
// posted by an invoice, expense, transfer, payslip or loan. This file is the one
// place a human writes one directly — and the governing rule is that they may
// always ADD and never CHANGE. Blocking additions does not produce integrity, it
// produces fabricated documents: a user who needs a balance corrected and has no
// honest mechanism will invent a dishonest one. A row reading "adjustment: cash
// count short 20" is strictly better than a fictional expense.
//
// This file COORDINATES. It contains no new posting logic and no new balance
// arithmetic — every write goes through postTransaction / postCreditEntry, the
// same choke points every other module uses.
// ---------------------------------------------------------------------------

const ZERO = new Prisma.Decimal(0);

// --- §4.4 The invoice-backed debt guard -------------------------------------

export type SettleableInvoice = {
  id: string;
  /** The permanent number once validated; the internal draft handle otherwise. */
  label: string;
  remaining: Prisma.Decimal;
};

export type SettleableAmount = {
  outstanding: Prisma.Decimal;
  invoiceBacked: Prisma.Decimal;
  /** outstanding − invoiceBacked, floored at zero: the manually settleable part. */
  settleable: Prisma.Decimal;
  invoices: SettleableInvoice[];
};

/**
 * How much of a party's obligation may be settled BY HAND.
 *
 * Invoices track their own `paidAmount` through PaymentAllocation rows, and a
 * CreditEntry settlement moves the party's balance without touching any invoice.
 * So a manual settlement that consumed invoice-backed debt would zero the
 * party's balance while leaving the invoices UNPAID forever. Only the remainder
 * — debt with no open invoice behind it — is manually settleable; the rest must
 * be recorded as an invoice payment so the invoice closes too.
 *
 * A SALE invoice backs a RECEIVABLE, a PURCHASE invoice backs a PAYABLE — the
 * same mapping `validateInvoice` uses when it posts the ACCRUED entry. Credit
 * notes are excluded: they REDUCE an obligation and are already reflected in the
 * CreditBalance this reads.
 */
export async function getSettleableAmount(params: {
  counterpartyId: string;
  currency: Currency;
  direction: CreditDirection;
}): Promise<SettleableAmount> {
  await enforce("banking:read");

  const balance = await prisma.creditBalance.findUnique({
    where: {
      counterpartyId_currency_direction: {
        counterpartyId: params.counterpartyId,
        currency: params.currency,
        direction: params.direction,
      },
    },
    select: { balance: true },
  });
  const outstanding = balance?.balance ?? ZERO;

  const open = await prisma.invoice.findMany({
    where: {
      customerId: params.counterpartyId,
      currency: params.currency,
      type: "INVOICE",
      direction: params.direction === "RECEIVABLE" ? "SALE" : "PURCHASE",
      status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
    },
    select: { id: true, ref: true, number: true, total: true, paidAmount: true },
    orderBy: { date: "asc" },
  });

  const invoices: SettleableInvoice[] = [];
  let invoiceBacked = ZERO;
  for (const invoice of open) {
    const remaining = invoice.total.minus(invoice.paidAmount);
    if (remaining.lessThanOrEqualTo(0)) continue;
    invoiceBacked = invoiceBacked.plus(remaining);
    invoices.push({ id: invoice.id, label: invoice.number ?? invoice.ref, remaining });
  }

  // Floored at zero: an obligation smaller than its open invoices is a real
  // state (a credit note, an overpayment), and it means nothing is manually
  // settleable — not that a negative amount is.
  const gap = outstanding.minus(invoiceBacked);
  const settleable = gap.lessThan(0) ? ZERO : gap;

  return { outstanding, invoiceBacked, settleable, invoices };
}

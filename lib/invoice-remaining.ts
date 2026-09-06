import { Prisma } from "@/lib/generated/prisma/client";

// ---------------------------------------------------------------------------
// What is still collectable on an invoice.
//
// Deliberately in `lib/` and deliberately PURE — no Prisma client, no
// `server-only` — because both `modules/invoices` and `modules/banking` need it
// and the dependency only runs one way: invoices imports `postTransaction` /
// `postCreditEntry` from banking, so a banking→invoices import would close a
// cycle.
//
// It lives in one place because it was previously written out four times and one
// copy drifted. `getSettleableAmount` (modules/banking/manual.ts) computed
// `total − paidAmount` and forgot credit notes, while the three call sites in
// modules/invoices/service.ts all subtracted them. The consequence was a party
// whose only real debt was an opening balance being told that debt was "held by
// open invoices" — naming an invoice a credit note had already cancelled.
//
// The drift was possible because banking reads the invoice TABLE directly while
// importing nothing from the invoices module. That is still true; this function
// is what stops the arithmetic diverging again.
// ---------------------------------------------------------------------------

const ZERO = new Prisma.Decimal(0);

/** The shape both modules already select. Structural, so neither owns it. */
export type CreditNoteLike = {
  status: string;
  total: Prisma.Decimal;
  /**
   * Cash already handed back against this note. It belongs in the balance
   * because a credit note is not a permanent reduction of the receivable — it
   * is a credit the party HOLDS, and paying it out in cash extinguishes it.
   * See `invoiceRemaining` for what leaving it out used to produce.
   */
  refundedAmount: Prisma.Decimal;
};

export type InvoiceRemainingLike = {
  total: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  creditNotes: CreditNoteLike[];
};

/**
 * Sum of VALIDATED credit notes against an invoice.
 *
 * Only validated ones count: a DRAFT note is an intention, and cancelling debt
 * on the strength of one would let an unapproved document reduce what a customer
 * owes.
 */
export function creditedTotal(creditNotes: CreditNoteLike[]): Prisma.Decimal {
  return creditNotes
    .filter((c) => c.status === "VALIDATED")
    .reduce((sum, c) => sum.plus(c.total), ZERO);
}

/**
 * Cash already handed back against an invoice's validated credit notes.
 *
 * Separate from `creditedTotal` because the two answer different questions and
 * one screen asks both: the header states the note's FACE value under
 * "Credited", while the balance needs the credit that is still OUTSTANDING.
 * Folding the refund into `creditedTotal` would have made the header understate
 * what was credited.
 */
export function refundedTotal(creditNotes: CreditNoteLike[]): Prisma.Decimal {
  return creditNotes
    .filter((c) => c.status === "VALIDATED")
    .reduce((sum, c) => sum.plus(c.refundedAmount), ZERO);
}

/**
 * Total, less what has been paid, less the credit that validated credit notes
 * still hold open — which is their total less whatever has been REFUNDED.
 *
 * The refund term is the one that is easy to forget and was: sell 191, collect
 * 191, take the goods back, hand the 191 over, and `total − paid − credited`
 * says the customer is 191 in credit forever. The cash went back; the credit is
 * gone with it, and the invoice is square.
 *
 * NOT floored at zero. An over-credited invoice legitimately returns a negative
 * number — the party is in credit — and each caller decides what that means for
 * it: `listOpenInvoices` filters such rows out, the payment paths compare
 * against it to cap a payment, and `getSettleableAmount` sums it into the debt
 * that open invoices are holding. Flooring here would hide the state from all
 * three.
 */
export function invoiceRemaining(invoice: InvoiceRemainingLike): Prisma.Decimal {
  return invoice.total
    .minus(invoice.paidAmount)
    .minus(creditedTotal(invoice.creditNotes))
    .plus(refundedTotal(invoice.creditNotes));
}

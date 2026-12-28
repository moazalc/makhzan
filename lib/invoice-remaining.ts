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
  /** Live late discounts (#21). The total stays as issued; this comes off. */
  lateDiscount: Prisma.Decimal;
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
 * Total, less what has been paid, less late discounts, less the credit that
 * validated credit notes still hold open — which is their total less whatever
 * has been REFUNDED.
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
    .minus(invoice.lateDiscount ?? ZERO)
    .minus(creditedTotal(invoice.creditNotes))
    .plus(refundedTotal(invoice.creditNotes));
}

/**
 * The payment status an issued invoice should carry, from its figures. "Paid"
 * means nothing is left to collect — payments, late discounts and returns
 * together — not only that the cash reached the total: an invoice settled 950
 * in cash and 50 off is paid.
 */
export function settledStatus(
  invoice: InvoiceRemainingLike,
): "VALIDATED" | "PARTIALLY_PAID" | "PAID" {
  if (invoiceRemaining(invoice).lessThanOrEqualTo(0)) return "PAID";
  return invoice.paidAmount.greaterThan(0) || invoice.lateDiscount.greaterThan(0)
    ? "PARTIALLY_PAID"
    : "VALIDATED";
}

export type DiscountedInvoiceLike = {
  total: Prisma.Decimal;
  lateDiscount: Prisma.Decimal;
  creditNotes: { status: string; total: Prisma.Decimal; lateDiscount: Prisma.Decimal }[];
};

/**
 * How much of an invoice's late discounts a return of goods worth `value`
 * (at the invoice's prices, tax included) gives back — what comes off the
 * return so the customer gets back what the goods actually cost them.
 *
 * Paid 950 of 1000 with 50 off, everything comes back: the share is 50 and the
 * return is 950, not 1000. Half comes back: 25, and the return is 475.
 *
 * Measured against what is still un-returned, not the whole invoice, so the
 * order of events never matters: the discount still to give back is spread
 * over the goods still held. Return half first and discount the rest by 50,
 * and the other half returns at 450, which leaves the invoice at exactly zero.
 * (A validated return's `total` is already net of its share, so total + share
 * is the goods' value at the invoice's prices.) Cash rounded UP at the counter
 * is a negative discount, and is given back the same way.
 */
export function discountShareOf(value: Prisma.Decimal, invoice: DiscountedInvoiceLike): Prisma.Decimal {
  const prior = invoice.creditNotes.filter((c) => c.status === "VALIDATED");
  const returnedValue = prior.reduce((sum, c) => sum.plus(c.total).plus(c.lateDiscount), ZERO);
  const givenBack = prior.reduce((sum, c) => sum.plus(c.lateDiscount), ZERO);
  const left = invoice.lateDiscount.minus(givenBack);
  const held = invoice.total.minus(returnedValue);
  if (left.isZero() || held.lessThanOrEqualTo(0) || value.lessThanOrEqualTo(0)) return ZERO;
  return Prisma.Decimal.min(value, value.times(left).dividedBy(held)).toDecimalPlaces(2);
}

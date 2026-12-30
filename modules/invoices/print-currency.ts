import type { DinarPayment } from "./service/invoice-reads";

// An invoice is kept in the main currency, but a customer who paid dinars wants
// a receipt that says dinars. Possible once the whole sale was paid in one other
// currency at one rate: then every figure has a true value there, and the total
// is the money that was handed over. An unpaid invoice has no such rate yet.

const n = (v: unknown) => Number(String(v ?? 0));
const cents = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

type Line = { unitPrice: unknown; lineSubtotal: unknown; lineTotal: unknown };
export type ConvertibleInvoice = {
  direction: string;
  type: string;
  status: string;
  currency: string;
  subtotal: unknown;
  taxTotal: unknown;
  total: unknown;
  paidAmount: unknown;
  lateDiscount?: unknown;
  rounding?: unknown;
  returned?: unknown;
  refundedBack?: unknown;
  dinarPayments?: DinarPayment[];
  /** False when part of it was paid in the invoice's own currency. */
  paidOnlyInDinars?: boolean;
  lines: Line[];
};

/** The other currency this invoice can also be printed in, or null. */
export function paidCurrency(invoice: ConvertibleInvoice): string | null {
  const [first, ...rest] = invoice.dinarPayments ?? [];
  const settled = invoice.direction === "SALE" && invoice.type === "INVOICE" && invoice.status === "PAID";
  if (!first || !settled || !invoice.paidOnlyInDinars) return null;
  // A refund may have been given at another day's rate.
  if (n(invoice.returned) !== 0 || n(invoice.refundedBack) !== 0) return null;
  return rest.every((p) => p.currency === first.currency && p.rate === first.rate) ? first.currency : null;
}

/** The invoice in the currency it was paid in. Only valid for `paidCurrency`'s answer. */
export function inPaidCurrency<T extends ConvertibleInvoice>(invoice: T): T {
  const payments = invoice.dinarPayments!;
  const rate = n(payments[0].rate);
  const at = (v: unknown) => cents(n(v) * rate);

  const paid = cents(payments.reduce((sum, p) => sum + n(p.amount), 0));
  const late = at(n(invoice.lateDiscount) - n(invoice.rounding));
  // The coins rounded off are named on the receipt; a cent lost in converting is
  // not, so without any the total is exactly what was paid.
  const total = n(invoice.rounding) !== 0 ? at(invoice.total) : cents(paid + late);
  const rounding = cents(total - paid - late);
  const taxTotal = at(invoice.taxTotal);

  const lines = invoice.lines.map((l) => ({
    ...l,
    unitPrice: at(l.unitPrice),
    lineSubtotal: at(l.lineSubtotal),
    lineTotal: at(l.lineTotal),
  }));
  // Lines converted one by one can miss the total by a cent or two. The biggest
  // one takes it, so the column adds up.
  if (lines.length > 0) {
    const biggest = lines.reduce((a, b) => (b.lineTotal > a.lineTotal ? b : a));
    biggest.lineTotal = cents(biggest.lineTotal + total - lines.reduce((sum, l) => sum + l.lineTotal, 0));
  }

  return {
    ...invoice,
    currency: payments[0].currency,
    lines,
    subtotal: cents(total - taxTotal),
    taxTotal,
    total,
    paidAmount: paid,
    lateDiscount: cents(late + rounding),
    rounding,
  };
}

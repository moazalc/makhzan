// ---------------------------------------------------------------------------
// The vouchers behind a document: one per cash movement that settled it.
//
// A voucher is printed off the cash transaction, not off the allocation, and
// one transaction can settle several invoices at once (a bulk payment) or one
// invoice in several allocations — so this is the distinct transactions, in the
// order the money moved. Refunds against a credit note are cash transactions
// of their own and count the same way.
// ---------------------------------------------------------------------------

export type DocumentVoucher = { txnId: string; ref: string | null; href: string };

type CashMovement = { txnId: string | null; ref: string | null; date: Date };

export function documentVouchers({
  allocations = [],
  refunds = [],
}: {
  allocations?: { cashTxnId: string | null; cashTxn: { ref: string | null; valueDate: Date } | null }[];
  refunds?: { id: string; ref: string | null; valueDate: Date }[];
}): DocumentVoucher[] {
  const moves: CashMovement[] = [
    ...allocations.map((a) => ({
      txnId: a.cashTxnId,
      ref: a.cashTxn?.ref ?? null,
      date: a.cashTxn?.valueDate ?? new Date(0),
    })),
    ...refunds.map((r) => ({ txnId: r.id, ref: r.ref, date: r.valueDate })),
  ];
  const vouchers = new Map<string, DocumentVoucher>();
  for (const m of moves.sort((a, b) => a.date.getTime() - b.date.getTime())) {
    if (m.txnId === null || vouchers.has(m.txnId)) continue;
    vouchers.set(m.txnId, { txnId: m.txnId, ref: m.ref, href: `/banking/transactions/${m.txnId}/voucher` });
  }
  return [...vouchers.values()];
}

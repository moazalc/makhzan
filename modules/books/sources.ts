import "server-only";
import { prisma } from "@/lib/prisma";
import { invoiceHref } from "@/modules/invoices/href";

// ---------------------------------------------------------------------------
// Where a journal entry came from (books 3a, plan Decision 9). An entry's
// sourceType/sourceId is a loose pair with no foreign key, so the reader does
// the join: ids are grouped by type and looked up in one query each, never per
// row. A source that resolves to nothing (a deleted document) keeps its type as
// a plain label with no link; it never throws.
// ---------------------------------------------------------------------------

export type SourceLink = { label: string; href: string | null };

type Keyed = { sourceType: string | null; sourceId: string | null };

const key = (type: string, id: string) => `${type}:${id}`;

/** Source types whose id is an AccountTransaction (the cash row). */
const CASH_ROW_TYPES = ["PAYMENT", "CREDIT_NOTE_REFUND", "MANUAL_CASH", "OLD_SALARY_CASH"] as const;

export async function resolveEntrySources<T extends Keyed>(rows: T[]): Promise<(T & { source: SourceLink | null })[]> {
  const idsOf = (...types: string[]) => [
    ...new Set(rows.filter((r) => r.sourceType && types.includes(r.sourceType) && r.sourceId).map((r) => r.sourceId as string)),
  ];
  const q = <R>(ids: string[], run: (ids: string[]) => Promise<R[]>): Promise<R[]> => (ids.length ? run(ids) : Promise.resolve([]));

  const invoiceSelect = { id: true, ref: true, number: true, direction: true } as const;
  const [invoices, discounts, deliveries, cash, expensePays, receipts, landed, adjustments, landedPays, moves, expenses, payslips, salaryPays, advances, repays, loans, loanRepays, transfers, partyRows, settlements, accounts] =
    await Promise.all([
      q(idsOf("INVOICE", "CREDIT_NOTE"), (ids) => prisma.invoice.findMany({ where: { id: { in: ids } }, select: invoiceSelect })),
      q(idsOf("INVOICE_DISCOUNT"), (ids) =>
        prisma.invoiceDiscount.findMany({ where: { id: { in: ids } }, select: { id: true, invoice: { select: invoiceSelect } } }),
      ),
      q(idsOf("DELIVERY"), (ids) =>
        prisma.delivery.findMany({ where: { id: { in: ids } }, select: { id: true, invoice: { select: invoiceSelect } } }),
      ),
      q(idsOf(...CASH_ROW_TYPES), (ids) =>
        prisma.accountTransaction.findMany({
          where: { id: { in: ids } },
          select: { id: true, ref: true, accountId: true, account: { select: { name: true } } },
        }),
      ),
      q(idsOf("EXPENSE_PAYMENT"), (ids) =>
        prisma.accountTransaction.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true, sourceId: true } }),
      ),
      q(idsOf("RECEIPT"), (ids) => prisma.receipt.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true } })),
      q(idsOf("LANDED_COST"), (ids) => prisma.landedCost.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true } })),
      q(idsOf("LANDED_COST_ADJUSTMENT"), (ids) =>
        prisma.landedCostAdjustment.findMany({
          where: { id: { in: ids } },
          select: { id: true, invoiceId: true, landedCost: { select: { id: true, ref: true } }, invoice: { select: invoiceSelect } },
        }),
      ),
      q(idsOf("LANDED_COST_PAYMENT"), (ids) =>
        prisma.landedCostPayment.findMany({
          where: { id: { in: ids } },
          select: { id: true, landedCost: { select: { id: true, ref: true } } },
        }),
      ),
      q(idsOf("STOCK_MOVEMENT"), (ids) =>
        prisma.stockMovement.findMany({ where: { id: { in: ids } }, select: { id: true, product: { select: { id: true, ref: true } } } }),
      ),
      q(idsOf("EXPENSE"), (ids) => prisma.expense.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true } })),
      q(idsOf("PAYSLIP"), (ids) => prisma.payslip.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true } })),
      q(idsOf("SALARY_PAYMENT"), (ids) =>
        prisma.salaryPayment.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true, payslipId: true } }),
      ),
      q(idsOf("SALARY_ADVANCE"), (ids) =>
        prisma.salaryAdvance.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true, employeeId: true } }),
      ),
      q(idsOf("ADVANCE_REPAYMENT"), (ids) =>
        prisma.advanceRepayment.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true, employeeId: true } }),
      ),
      q(idsOf("LOAN"), (ids) => prisma.loan.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true } })),
      q(idsOf("LOAN_REPAYMENT"), (ids) =>
        prisma.creditEntry.findMany({ where: { id: { in: ids } }, select: { id: true, sourceId: true } }),
      ),
      q(idsOf("BANK_TRANSFER"), (ids) => prisma.accountTransfer.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true } })),
      q(idsOf("PARTY_ENTRY", "OLD_EXPENSE_CREDIT"), (ids) =>
        prisma.creditEntry.findMany({
          where: { id: { in: ids } },
          select: { id: true, counterpartyId: true, counterparty: { select: { name: true } } },
        }),
      ),
      q(idsOf("PARTY_SETTLEMENT"), (ids) => prisma.partySettlement.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true } })),
      q(idsOf("BOOK_WORTH"), (ids) => prisma.bankAccount.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
    ]);

  const links = new Map<string, SourceLink>();
  const inv = (i: { id: string; ref: string; number: string | null; direction: "SALE" | "PURCHASE" }): SourceLink => ({
    label: i.number ?? i.ref,
    href: invoiceHref(i.direction, i.id),
  });
  for (const i of invoices) {
    links.set(key("INVOICE", i.id), inv(i));
    links.set(key("CREDIT_NOTE", i.id), inv(i));
  }
  for (const d of discounts) links.set(key("INVOICE_DISCOUNT", d.id), inv(d.invoice));
  for (const d of deliveries) links.set(key("DELIVERY", d.id), inv(d.invoice));
  for (const t of cash) {
    // Rows from before vouchers were numbered have no ref: name the account instead, so the link stays.
    for (const type of CASH_ROW_TYPES) links.set(key(type, t.id), { label: t.ref ?? t.account.name, href: `/banking/${t.accountId}` });
  }
  for (const t of expensePays) {
    links.set(key("EXPENSE_PAYMENT", t.id), { label: t.ref ?? "EXPENSE_PAYMENT", href: t.sourceId ? `/banking/expenses/${t.sourceId}` : null });
  }
  for (const r of receipts) links.set(key("RECEIPT", r.id), { label: r.ref, href: `/invoices/purchases/receipts/${r.id}` });
  for (const c of landed) links.set(key("LANDED_COST", c.id), { label: c.ref, href: `/invoices/purchases/landed-costs/${c.id}` });
  for (const a of adjustments) {
    links.set(
      key("LANDED_COST_ADJUSTMENT", a.id),
      a.landedCost
        ? { label: a.landedCost.ref, href: `/invoices/purchases/landed-costs/${a.landedCost.id}` }
        : inv(a.invoice),
    );
  }
  for (const p of landedPays) {
    links.set(key("LANDED_COST_PAYMENT", p.id), { label: p.landedCost.ref, href: `/invoices/purchases/landed-costs/${p.landedCost.id}` });
  }
  for (const m of moves) links.set(key("STOCK_MOVEMENT", m.id), { label: m.product.ref, href: `/products/${m.product.id}?tab=stock&view=movement` });
  for (const x of expenses) links.set(key("EXPENSE", x.id), { label: x.ref, href: `/banking/expenses/${x.id}` });
  for (const p of payslips) links.set(key("PAYSLIP", p.id), { label: p.ref, href: `/banking/payslips/${p.id}` });
  for (const p of salaryPays) links.set(key("SALARY_PAYMENT", p.id), { label: p.ref, href: `/banking/payslips/${p.payslipId}` });
  for (const a of advances) links.set(key("SALARY_ADVANCE", a.id), { label: a.ref, href: `/banking/employees/${a.employeeId}` });
  for (const a of repays) links.set(key("ADVANCE_REPAYMENT", a.id), { label: a.ref, href: `/banking/employees/${a.employeeId}` });
  for (const l of loans) links.set(key("LOAN", l.id), { label: l.ref, href: `/banking/loans/${l.id}` });
  // A repayment's credit entry names its loan in sourceId; the loan's ref needs one more lookup.
  const repayLoanIds = [...new Set(loanRepays.map((e) => e.sourceId).filter((id): id is string => !!id))];
  const repayLoans = await q(repayLoanIds, (ids) => prisma.loan.findMany({ where: { id: { in: ids } }, select: { id: true, ref: true } }));
  const loanRef = new Map(repayLoans.map((l) => [l.id, l.ref]));
  for (const e of loanRepays) {
    const ref = e.sourceId ? loanRef.get(e.sourceId) : undefined;
    if (ref && e.sourceId) links.set(key("LOAN_REPAYMENT", e.id), { label: ref, href: `/banking/loans/${e.sourceId}` });
  }
  for (const t of transfers) links.set(key("BANK_TRANSFER", t.id), { label: t.ref, href: `/banking/transfers/${t.id}` });
  for (const e of partyRows) {
    const link = { label: e.counterparty.name, href: `/third-parties/${e.counterpartyId}` };
    links.set(key("PARTY_ENTRY", e.id), link);
    links.set(key("OLD_EXPENSE_CREDIT", e.id), link);
  }
  for (const a of accounts) links.set(key("BOOK_WORTH", a.id), { label: a.name, href: `/banking/${a.id}` });
  for (const s of settlements) links.set(key("PARTY_SETTLEMENT", s.id), { label: s.ref, href: `/banking/settlements/${s.id}` });

  return rows.map((r) => ({
    ...r,
    source: !r.sourceType
      ? null
      : (r.sourceId && links.get(key(r.sourceType, r.sourceId))) || { label: r.sourceType, href: null },
  }));
}

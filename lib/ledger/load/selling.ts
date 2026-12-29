import { Prisma } from "@/lib/generated/prisma/client";
import { deliverSale, giveDiscount, issueSaleInvoice } from "../rules/sales";
import { invoicePayment } from "../rules/payments";
import { creditNote, creditNoteRefund } from "../rules/returns";
import { mainValue } from "@/lib/measure";
import { RuleError } from "../rules/types";
import type { Fill, LoadCtx, Loader, SourceType } from "../source";
import { before, measured } from "./fill";
import { moveOf, partySelect } from "./money";
import { loadVendorInvoice, stockCostMain } from "./buying";

// ---------------------------------------------------------------------------
// Fact loaders for the selling side (books 2d, Task 4): invoices, deliveries,
// payments, discounts, credit notes and their refunds.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;
const ZERO = new Prisma.Decimal(0);

/** An invoice's rate and main-currency totals, filled from its own figures where missing. */
export async function invoiceMain(
  inv: {
    id: string; currency: Prisma.InvoiceGetPayload<object>["currency"]; rateToMain: Prisma.Decimal | null;
    subtotal: Prisma.Decimal; taxTotal: Prisma.Decimal;
    subtotalMain: Prisma.Decimal | null; taxTotalMain: Prisma.Decimal | null; totalMain: Prisma.Decimal | null;
  },
  ctx: LoadCtx,
  fills: Fill[],
) {
  const sub = await measured({ ...inv, amount: inv.subtotal, usd: inv.subtotalMain }, ctx, fills, "Invoice", inv.id);
  const tax = await measured({ ...inv, amount: inv.taxTotal, usd: inv.taxTotalMain }, ctx, fills, "Invoice", inv.id);
  const totalMain = inv.totalMain ?? (sub.usd && tax.usd ? sub.usd.plus(tax.usd) : null);
  return { rateToMain: sub.rateToMain, subtotalMain: sub.usd, taxTotalMain: tax.usd, totalMain };
}

const loadInvoice: Loader = async (tx, id, ctx) => {
  const inv = await tx.invoice.findUniqueOrThrow({ where: { id }, include: { lines: { select: { productId: true, lineSubtotal: true } } } });
  if (inv.type !== "INVOICE") throw new RuleError("INVALID_FACTS", `${id} is a credit note`);
  if (inv.direction === "PURCHASE") return loadVendorInvoice(inv, ctx);
  const fills: Fill[] = [];
  const u = await invoiceMain(inv, ctx, fills);
  return {
    fills,
    entry: issueSaleInvoice({
      invoiceId: inv.id, date: inv.date, customerId: inv.customerId, currency: inv.currency,
      rateToMain: u.rateToMain, total: inv.total,
      subtotalMain: u.subtotalMain, taxTotalMain: u.taxTotalMain, totalMain: u.totalMain, bankRateDiffMain: inv.bankRateDiffMain,
    }),
  };
};

const loadDelivery: Loader = async (tx, id) => {
  const d = await tx.delivery.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { id: "asc" } } } });
  if (d.status !== "VALIDATED" || !d.deliveredAt) throw new RuleError("INVALID_FACTS", `delivery ${id} is not validated`);
  return {
    fills: [],
    entry: deliverSale({
      deliveryId: d.id, date: d.deliveredAt,
      lines: d.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitCostMain: l.unitCostMain })),
    }),
  };
};

const loadPayment: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const t = await tx.accountTransaction.findUniqueOrThrow({
    where: { id },
    include: {
      account: { select: { currency: true } },
      invoiceAllocations: { include: { invoice: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      creditSettlements: { include: partySelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  const allocs = t.invoiceAllocations;
  if (allocs.length === 0) throw new RuleError("INVALID_FACTS", `${id} pays no invoice`);
  const first = allocs[0].invoice;
  const cm = await measured({ currency: t.account.currency, rateToMain: t.rateToMain }, ctx, fills, "AccountTransaction", id);
  const allocations = [];
  for (const a of allocs) {
    const inv = a.invoice;
    const iu = await measured({ ...inv }, ctx, fills, "Invoice", inv.id);
    const am = await measured({ currency: inv.currency, rateToMain: a.rateToMain, amount: a.amount, usd: a.amountMain }, ctx, fills, "PaymentAllocation", a.id);
    let fx = a.fxGainLossMain;
    if (fx === null && am.usd !== null && iu.rateToMain !== null) {
      // As the payment service books it (paymentFx): the gap to what the debt was booked at.
      const booked = mainValue(a.amount, iu.rateToMain);
      const delta = am.usd.minus(booked);
      fx = (inv.direction === "SALE" ? delta : delta.negated()).minus(a.bankRateDiffMain ?? ZERO);
      fills.push({ kind: "PaymentAllocation", id: a.id, what: `fxGainLossMain ${fx.toFixed(2)}` });
    }
    allocations.push({
      amount: a.amount, amountMain: am.usd, fxGainLossMain: fx, bankRateDiffMain: a.bankRateDiffMain,
      invoiceCurrency: inv.currency, invoiceRateToMain: iu.rateToMain,
    });
  }
  return {
    fills,
    entry: invoicePayment({
      cashTxnId: t.id, date: t.valueDate, direction: first.direction, counterpartyId: first.customerId,
      bankAccountId: t.accountId, accountCurrency: t.account.currency, cashAmount: t.amountDelta,
      cashRateToMain: cm.rateToMain, allocations,
      kept: t.creditSettlements
        .filter((e) => e.direction === (first.direction === "SALE" ? "PAYABLE" : "RECEIVABLE") && e.amountDelta.isPositive())
        .map((e) => ({ move: moveOf(e), amountMain: e.amountDeltaMain, currency: e.currency, rateToMain: e.rateToMain })),
    }),
  };
};

const loadDiscount: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const d = await tx.invoiceDiscount.findUniqueOrThrow({ where: { id }, include: { invoice: true } });
  const inv = d.invoice;
  const iu = await measured({ ...inv }, ctx, fills, "Invoice", inv.id);
  const dm = await measured({ currency: inv.currency, rateToMain: iu.rateToMain, amount: d.amount, usd: d.amountMain }, ctx, fills, "InvoiceDiscount", id);
  return {
    fills,
    entry: giveDiscount({
      discountId: d.id, date: d.date, customerId: inv.customerId, amount: d.amount, amountMain: dm.usd,
      invoiceCurrency: inv.currency, invoiceRateToMain: iu.rateToMain,
    }),
  };
};

const loadCreditNote: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const n = await tx.invoice.findUniqueOrThrow({ where: { id } });
  if (n.type !== "CREDIT_NOTE") throw new RuleError("INVALID_FACTS", `${id} is not a credit note`);
  const u = await invoiceMain(n, ctx, fills);
  const moves = await tx.stockMovement.findMany({
    where: { sourceType: "CREDIT_NOTE", sourceId: id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const stockLines = [];
  for (const m of moves) {
    stockLines.push({ productId: m.productId, quantity: m.qtyDelta.abs(), unitCostMain: await stockCostMain(tx, m, ctx, fills) });
  }
  return {
    fills,
    entry: creditNote({
      noteId: n.id, date: n.date, direction: n.direction, counterpartyId: n.customerId, currency: n.currency,
      rateToMain: u.rateToMain, total: n.total, creditOpened: n.creditOpened,
      subtotalMain: u.subtotalMain, taxTotalMain: u.taxTotalMain, totalMain: u.totalMain, bankRateDiffMain: n.bankRateDiffMain,
      stockLines,
    }),
  };
};

const loadRefund: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const t = await tx.accountTransaction.findUniqueOrThrow({ where: { id }, include: { account: { select: { currency: true } } } });
  if (t.sourceType !== "CREDIT_NOTE_REFUND" || !t.sourceId) throw new RuleError("INVALID_FACTS", `${id} is not a refund`);
  const n = await tx.invoice.findUniqueOrThrow({ where: { id: t.sourceId } });
  const u = await invoiceMain(n, ctx, fills);
  const cm = await measured({ currency: t.account.currency, rateToMain: t.rateToMain, amount: t.amountDelta, usd: t.amountDeltaMain }, ctx, fills, "AccountTransaction", id);
  // In the note's currency, off the party side of each refund: the cash may be in another.
  const refunds = await tx.creditEntry.findMany({
    where: { sourceType: "CREDIT_NOTE_REFUND", sourceId: n.id, OR: [{ cashTxnId: t.id }, { cashTxn: before(t) }] },
    select: { amountDelta: true, cashTxnId: true },
  });
  const sum = (own: boolean) =>
    refunds.filter((r) => (r.cashTxnId === t.id) === own).reduce((s, r) => s.plus(r.amountDelta.abs()), ZERO);
  return {
    fills,
    entry: creditNoteRefund({
      cashTxnId: t.id, date: t.valueDate, direction: n.direction, counterpartyId: n.customerId,
      bankAccountId: t.accountId, currency: n.currency, amount: sum(true), cashCurrency: t.account.currency,
      cashAmount: t.amountDelta, cashRateToMain: cm.rateToMain, cashMain: cm.usd,
      total: n.total, creditOpened: n.creditOpened, totalMain: u.totalMain, rateToMain: u.rateToMain,
      refundedBefore: sum(false),
    }),
  };
};

export const SELLING_LOADERS: Partial<Record<SourceType, Loader>> = {
  INVOICE: loadInvoice,
  DELIVERY: loadDelivery,
  PAYMENT: loadPayment,
  INVOICE_DISCOUNT: loadDiscount,
  CREDIT_NOTE: loadCreditNote,
  CREDIT_NOTE_REFUND: loadRefund,
};

export type { Tx };

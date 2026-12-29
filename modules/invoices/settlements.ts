import type { Currency, InvoiceStatus } from "@/lib/generated/prisma/client";
import { returnStatus, type ReturnStatus } from "./credit-note-status";

/** Anything that renders as a number — a Prisma `Decimal`, a number, a string. */
type DecimalLike = { toString(): string };

/**
 * The three ways a document's balance moves after it is validated.
 *
 * They used to be two separate lists stacked on the payments tab (and, for a
 * refund, no list at all — a credit note's page had nothing to show). They are
 * one table now because the question the tab answers is a single one: how did
 * this document get from its total to what is still open. Two tables cannot be
 * footed together, and a refund with nowhere to appear cannot be checked at all.
 */
export type SettlementKind = "PAYMENT" | "SETTLEMENT" | "CREDIT_NOTE" | "REFUND" | "DISCOUNT";

/**
 * One row of the settlement table, already resolved to what the cell renderers
 * need — no Prisma shapes, no direction logic left to do at render time.
 *
 * `amount` and `amountMain` are UNSIGNED. The sign is a display decision that
 * `sign` carries separately, because the same figure reads `+` on a sale and `−`
 * on a purchase and neither is the stored value's fault.
 */
export type SettlementRow = {
  id: string;
  kind: SettlementKind;
  /**
   * The BUSINESS date: a cash row's `valueDate`, a credit note's own `date`.
   * Never `createdAt` — that is when the row was typed, and a payment entered a
   * week late would date itself to the day of the typing.
   */
  date: Date;
  /** Voucher number (RV-/PV-) or the credit note's own number. */
  ref: string | null;
  /** Somebody else's reference for the same movement — a cheque, a transfer. */
  externalRef: string | null;
  /** Where `ref` links, when it links anywhere. */
  href: string | null;
  /** The bank or cash account the money moved through; null on a credit note. */
  account: { id: string; name: string; nameEn: string | null } | null;
  /** Return rows only: what happened to the money (see `returnStatus`). */
  status: ReturnStatus | null;
  /** Late discounts only: the note it was given with. */
  note?: string | null;
  /** In the document's currency. */
  amount: string;
  /** Its value in the main currency, at its own day's rate. "" when unknown. */
  amountMain: string;
  /**
   * What really left or reached the account, when that was in another currency:
   * 700 LYD taken against a $100 invoice. `rate` is that many to one of the
   * document's currency.
   */
  cashLeg: { amount: string; currency: Currency; rate: string } | null;
  /** Payments only: the method a dollar debt was paid by, when one applies. */
  rateType?: "CASH" | "BANK" | null;
  /** How the figure reads against this document. */
  sign: "+" | "−";
  /** Green when the movement is in our favour, red when it is not. */
  tone: "success" | "destructive";
};

const str = (v: DecimalLike | null) => v?.toString() ?? "";

/**
 * Sign and colour, which are NOT the same axis.
 *
 * A cash row takes both from the direction the money actually moved: in is `+`
 * and green, out is `−` and red. A credit note moved no cash — it reduces the
 * document, so it always reads `−` — but whether that reduction is good news
 * depends on whose document it is: a customer's return costs us (red), a
 * vendor's credit saves us (green). Reading the colour off the sign would have
 * painted a vendor credit red and said the opposite of what happened.
 */
function cashTone(cashIn: boolean) {
  return {
    sign: (cashIn ? "+" : "−") as "+" | "−",
    tone: (cashIn ? "success" : "destructive") as "success" | "destructive",
  };
}

export type SettlementAllocation = {
  id: string;
  amount: DecimalLike;
  amountMain: DecimalLike | null;
  rateToMain: DecimalLike | null;
  /** How a USD debt paid in dinars was paid; null when no method applies. */
  rateType?: "CASH" | "BANK" | null;
  createdAt: Date;
  cashTxn: {
    ref: string | null;
    externalRef: string | null;
    valueDate: Date;
    amountDelta: DecimalLike;
    /** How many invoices the money was spread over. */
    _count: { invoiceAllocations: number };
    rateToMain: DecimalLike | null;
    /** The rate on file that was used, cash or bank; null when typed. */
    rateType?: "CASH" | "BANK" | null;
    account: { id: string; name: string; nameEn: string | null; currency: Currency };
  } | null;
  /** Set instead of `cashTxn` when a settlement between two debts paid it. */
  settlement?: { id: string; ref: string; valueDate: Date } | null;
};

export type SettlementCreditNote = {
  id: string;
  ref: string;
  number: string | null;
  status: InvoiceStatus;
  total: DecimalLike;
  totalMain: DecimalLike | null;
  refundedAmount: DecimalLike;
  creditOpened: DecimalLike;
  date: Date;
};

/**
 * A refund's cash leg. There is no allocation row behind it — `refundCreditNote`
 * writes an AccountTransaction and moves `refundedAmount`, nothing more — so
 * this comes off the ledger by `sourceType`/`sourceId` rather than off a
 * relation. `amountDelta` is signed at the source and stays authoritative here:
 * REFUND_OUT on a sale is negative, REFUND_IN on a purchase is positive.
 */
export type SettlementRefund = {
  id: string;
  ref: string | null;
  externalRef: string | null;
  valueDate: Date;
  amountDelta: DecimalLike;
  amountDeltaMain: DecimalLike | null;
  account: { id: string; name: string; nameEn: string | null; currency: Currency };
  /** The credit it paid back, in the note's own currency. */
  creditSettlements: { amountDelta: DecimalLike }[];
};

/** A live late discount (#21). Undone ones leave the tab; the statement keeps them. */
export type SettlementDiscount = {
  id: string;
  amount: DecimalLike;
  amountMain: DecimalLike | null;
  date: Date;
  note: string | null;
};

/** Strips the sign the ledger stores, leaving the figure the table displays. */
function magnitude(value: DecimalLike | null) {
  const s = str(value);
  return s.startsWith("-") ? s.slice(1) : s;
}

/** What moved in the account's own currency, for a payment made in another than the document's. */
/** 840 LYD handed back against a $120 return reads as $120, with the dinars beside it. */
function refundLeg(r: SettlementRefund, currency: Currency): Pick<SettlementRow, "amount" | "cashLeg"> {
  const cash = magnitude(r.amountDelta);
  const own = r.creditSettlements.reduce((sum, c) => sum + Math.abs(Number(str(c.amountDelta))), 0);
  if (r.account.currency === currency || own === 0) return { amount: cash, cashLeg: null };
  return {
    amount: own.toFixed(2),
    cashLeg: { amount: cash, currency: r.account.currency, rate: String(Number((Number(cash) / own).toFixed(6))) },
  };
}

/** Whether the money went to this one thing whole: none of it was kept as credit. */
export function isAllOf(
  cash: { amountDelta: DecimalLike; rateToMain: DecimalLike | null },
  amountMain: DecimalLike | null,
): boolean {
  return Math.abs(Math.abs(Number(cash.amountDelta) * Number(cash.rateToMain)) - Number(amountMain)) < 0.02;
}

function cashLegOf(a: SettlementAllocation, currency: Currency) {
  const cash = a.cashTxn;
  if (!cash || cash.account.currency === currency || !a.amountMain || !a.rateToMain || !cash.rateToMain) return null;
  const cashRate = Number(cash.rateToMain);
  return {
    // Money that paid one invoice is the money itself: working it back from a
    // rounded main value prints 520.03 for 520.00.
    amount:
      cash._count.invoiceAllocations === 1 && isAllOf(cash, a.amountMain)
        ? Number(magnitude(cash.amountDelta)).toFixed(2)
        : (Number(a.amountMain) / cashRate).toFixed(2),
    currency: cash.account.currency,
    rate: String(Number((Number(a.rateToMain) / cashRate).toFixed(6))),
  };
}

export function settlementRows({
  direction,
  allocations = [],
  creditNotes = [],
  refunds = [],
  discounts = [],
  currency,
}: {
  direction: "SALE" | "PURCHASE";
  allocations?: SettlementAllocation[];
  creditNotes?: SettlementCreditNote[];
  refunds?: SettlementRefund[];
  discounts?: SettlementDiscount[];
  /** The document's currency. */
  currency: Currency;
}): SettlementRow[] {
  const isSale = direction === "SALE";
  const docHref = (id: string) => (isSale ? `/invoices/${id}` : `/invoices/purchases/${id}`);

  const rows: SettlementRow[] = [
    ...allocations.map((a) => ({
      id: a.id,
      kind: a.settlement ? ("SETTLEMENT" as const) : ("PAYMENT" as const),
      // A pre-`cashTxn` allocation is not a thing the schema allows, but the
      // include is a join and a defensive fallback here is cheaper than a page
      // that throws on one bad row.
      date: a.cashTxn?.valueDate ?? a.settlement?.valueDate ?? a.createdAt,
      ref: a.cashTxn?.ref ?? a.settlement?.ref ?? null,
      externalRef: a.cashTxn?.externalRef ?? null,
      href: a.settlement ? `/banking/settlements/${a.settlement.id}` : null,
      account: a.cashTxn?.account ?? null,
      status: null,
      amount: str(a.amount),
      amountMain: str(a.amountMain),
      cashLeg: cashLegOf(a, currency),
      rateType: a.rateType ?? a.cashTxn?.rateType ?? null,
      // Cash on a sale comes IN; on a purchase it goes OUT.
      ...cashTone(isSale),
    })),
    ...creditNotes.map((c) => ({
      id: c.id,
      kind: "CREDIT_NOTE" as const,
      date: c.date,
      // The permanent number once it has one, the draft handle until then —
      // same fallback the list uses, so a document is never referred to by an
      // identifier its paper copy does not carry.
      ref: c.number ?? c.ref,
      externalRef: null,
      href: docHref(c.id),
      account: null,
      // Derived, never `c.status`: a return's stored status stays VALIDATED
      // for life, so the raw value says nothing about the money.
      status: returnStatus(c),
      amount: str(c.total),
      amountMain: str(c.totalMain),
      cashLeg: null,
      sign: "−" as const,
      tone: (isSale ? "destructive" : "success") as "success" | "destructive",
    })),
    ...refunds.map((r) => ({
      ...refundLeg(r, currency),
      id: r.id,
      kind: "REFUND" as const,
      date: r.valueDate,
      ref: r.ref,
      externalRef: r.externalRef,
      href: null,
      account: r.account,
      status: null,
      amountMain: magnitude(r.amountDeltaMain),
      // Off the ledger's own sign, not off the direction: this is the one row
      // type where the stored figure already knows which way the cash went.
      ...cashTone(!str(r.amountDelta).startsWith("-")),
    })),
    ...discounts.map((d) => ({
      id: d.id,
      kind: "DISCOUNT" as const,
      date: d.date,
      ref: null,
      externalRef: null,
      href: null,
      account: null,
      status: null,
      note: d.note,
      amount: str(d.amount),
      amountMain: str(d.amountMain),
      cashLeg: null,
      // Money let off, never collected: it costs us, like a return.
      sign: "−" as const,
      tone: "destructive" as const,
    })),
  ];

  // Oldest first — the tab reads as a history, and a stable tiebreak on id
  // keeps two movements booked to the same day from swapping places between
  // renders.
  return rows.sort((a, b) => a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id));
}

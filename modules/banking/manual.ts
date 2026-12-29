import "server-only";
import { dealRates } from "@/lib/deal-rate";
import { getMainCurrency } from "@/lib/fx";
import { postSource } from "@/lib/ledger/shadow";
import {
  Prisma,
  type CreditDirection,
  type Currency,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { BankError, oppositeDirection, postCreditEntry, postTransaction } from "./service";
import type {
  ManualTxnInput,
  PartyAdjustmentInput,
  PartyOpeningInput,
  ReversalInput,
} from "./schema";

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
    select: {
      id: true,
      ref: true,
      number: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      // A credit note CANCELS part of an invoice, so an invoice it has paid off
      // holds no debt hostage. Forgetting these was the defect: a party whose
      // only real debt was an opening balance was told that debt was "held by
      // open invoices", naming an invoice that no longer owed anything.
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
    orderBy: { date: "asc" },
  });

  const invoices: SettleableInvoice[] = [];
  let invoiceBacked = ZERO;
  for (const invoice of open) {
    const remaining = invoiceRemaining(invoice);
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

// --- §4.1 The four kinds ----------------------------------------------------

/** Parse the form's optional date; undefined means "now", which the ledger defaults to. */
function valueDateOf(date?: string): Date | undefined {
  if (!date) return undefined;
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

/**
 * No manual entry may be dated in the future.
 *
 * Every one of them records something that ALREADY happened: cash that moved, a
 * balance a drawer already held, a count that already came up short. There is no
 * such thing as having received money tomorrow.
 *
 * The failure it prevents is not merely philosophical — a future-dated row hides
 * in the one place you would go to check it. A statement is drawn "as of" a date
 * that defaults to today, so tomorrow's row drops out of the statement while
 * still counting toward the live balance shown beside it. Two screens, two
 * different answers, and nothing to tell you which is wrong.
 *
 * The bound is the END of today, not `now`, so someone whose local date is
 * already tomorrow is not rejected for picking their own today.
 */
function rejectFutureDate(valueDate: Date | undefined): void {
  if (!valueDate) return;
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  if (valueDate > endOfToday) throw new BankError("FUTURE_DATE");
}

/**
 * Write one manual ledger entry.
 *
 * Branches on the required `kind` discriminator, opens ONE transaction, and
 * delegates every write to the existing post-helpers. Nothing here computes a
 * balance; the two choke points still own that, along with the overdraft guard,
 * the voucher number and the frozen base value.
 */
export async function postManualTransaction(input: ManualTxnInput) {
  // Derived per kind, not once for the whole feature: an adjustment asserts a
  // number with no document behind it and is a strictly more dangerous act than
  // recording a receipt, so it is delegable separately (spec §4.6).
  await enforce(input.kind === "ADJUSTMENT" ? "banking:adjust" : "banking:manual-entry");
  const user = await getCurrentUser();
  const userId = user?.id ?? null;
  const valueDate = valueDateOf(input.date);
  rejectFutureDate(valueDate);
  const magnitude = new Prisma.Decimal(input.amount);

  return prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { id: true, currency: true },
    });
    if (!account) throw new BankError("ACCOUNT_NOT_FOUND");

    // A receipt settles a debt in the DEBT's currency: a customer who owes
    // dollars hands over dinars and the dollars go down, at the rate typed.
    // Every other kind is about the account's own money.
    const debtCurrency =
      input.kind === "RECEIVE" || input.kind === "PAY" ? (input.debtCurrency ?? account.currency) : account.currency;
    const deal = await dealRates(tx, {
      currency: debtCurrency,
      accountCurrency: account.currency,
      rate: input.rate,
      date: valueDate ?? new Date(),
    });

    if (input.kind === "OPENING") {
      // "One per account" is enforced against the LEDGER, not the form. An
      // account created with a ZERO opening balance has no OPENING row —
      // createAccount skips the post — so it may still receive one here, which
      // is exactly the migrating client's case.
      //
      // Rows that are reversals, or that have been reversed, do not count: after
      // reversing a wrong opening balance an account holds two OPENING rows and
      // zero live ones, so a corrected one can be posted (spec §4.9.9).
      const live = await tx.accountTransaction.count({
        where: {
          accountId: account.id,
          type: "OPENING",
          reversalOfId: null,
          reversedBy: { is: null },
        },
      });
      if (live > 0) throw new BankError("OPENING_EXISTS");

      // A starting balance that lands in the middle of the ledger is not a
      // starting balance. Checked against the earliest LIVE row — same
      // "neither reversed nor a reversal" predicate as the uniqueness count
      // above, and for the same reason (spec §4.9.9): after reversing a wrong
      // opening balance the pair still sits in the ledger, dated earlier than
      // the correction that replaces it. Counting them here would make the
      // corrected balance permanently unpostable, which is precisely the
      // outcome §4.9.9 exists to prevent.
      const earliest = await tx.accountTransaction.findFirst({
        where: { accountId: account.id, reversalOfId: null, reversedBy: { is: null } },
        orderBy: { valueDate: "asc" },
        select: { valueDate: true },
      });
      const opensAt = valueDate ?? new Date();
      if (earliest && opensAt > earliest.valueDate) {
        throw new BankError("OPENING_TOO_LATE");
      }

      return postTransaction(tx, {
        accountId: account.id,
        type: "OPENING",
        amountDelta: input.sign === "out" ? magnitude.negated() : magnitude,
        rateToMain: deal.cash,
        sourceType: "MANUAL",
        valueDate,
        externalRef: input.externalRef ?? null,
        description: input.note ?? null,
        userId,
        // A starting balance may state any position, including a negative one.
        allowNegative: true,
      });
    }

    if (input.kind === "ADJUSTMENT") {
      return postTransaction(tx, {
        accountId: account.id,
        type: "ADJUSTMENT",
        amountDelta: input.sign === "out" ? magnitude.negated() : magnitude,
        rateToMain: deal.cash,
        sourceType: "MANUAL",
        valueDate,
        externalRef: input.externalRef ?? null,
        // The reason IS the row's audit value, so it is the description rather
        // than a note tucked away beside it.
        description: input.reason,
        userId,
      });
    }

    // The owner's own money: cash and equity only, no party, no آجل leg. The
    // overdraft guard in postTransaction applies to a withdrawal like any
    // other money out.
    if (input.kind === "OWNER_IN" || input.kind === "OWNER_OUT") {
      const cashTxn = await postTransaction(tx, {
        accountId: account.id,
        type: input.kind,
        amountDelta: input.kind === "OWNER_IN" ? magnitude : magnitude.negated(),
        rateToMain: deal.cash,
        sourceType: "MANUAL",
        valueDate,
        externalRef: input.externalRef ?? null,
        description: input.note ?? null,
        userId,
      });
      await postSource(tx, "MANUAL_CASH", cashTxn.id, { createdById: userId });
      return cashTxn;
    }

    // RECEIVE / PAY: cash leg AND credit leg, atomically. The two sides can
    // never be typed independently (spec D2).
    const direction = input.kind === "RECEIVE" ? "RECEIVABLE" : "PAYABLE";

    // The service enforces the §4.4 cap independently of the form: the form is a
    // courtesy, this is the rule.
    const { settleable, invoiceBacked } = await getSettleableAmount({
      counterpartyId: input.counterpartyId,
      currency: debtCurrency,
      direction,
    });

    // Within the hand-settleable portion, nothing to decide. Above it, the
    // excess is kept as CREDIT on the party's account (#9, client decision
    // 2026-10-21) — but never silently: the form must come back having
    // acknowledged it, and the refusal says why there is no room.
    //
    //  • Open invoices are holding the debt → INVOICE_BACKED. An invoice tracks
    //    its own `paidAmount` through PaymentAllocation rows, so this receipt
    //    must not consume the debt they hold: the invoices would read unpaid
    //    forever. Acknowledged, the excess sits as credit beside them and the
    //    invoices stay open until a payment is recorded against them. The
    //    action layer names the invoices, so paying them instead is one click.
    //
    //  • Nothing is invoice-backed → CONFIRM_CREDIT. The party simply does not
    //    owe this much: a deposit, an advance, or a debt never entered.
    //
    // Either way the credit is the same real position credit notes already
    // produce — what we owe them, on the opposite side.
    let keptAsCredit = ZERO;
    if (magnitude.greaterThan(settleable)) {
      if (!input.acceptCredit) {
        throw new BankError(invoiceBacked.greaterThan(0) ? "INVOICE_BACKED" : "CONFIRM_CREDIT");
      }
      keptAsCredit = magnitude.minus(settleable);
    }

    const cashTxn = await postTransaction(tx, {
      accountId: account.id,
      type: input.kind === "RECEIVE" ? "MANUAL_IN" : "MANUAL_OUT",
      amountDelta: input.kind === "RECEIVE" ? deal.inAccount(magnitude) : deal.inAccount(magnitude).negated(),
      rateToMain: deal.cash,
      counterpartyId: input.counterpartyId,
      sourceType: "MANUAL",
      valueDate,
      externalRef: input.externalRef ?? null,
      description:
        input.note ??
        (deal.crosses ? `${magnitude} ${debtCurrency} @ ${deal.toAccount.toDecimalPlaces(6)}` : null),
      userId,
      ...(deal.crosses && { settledAmount: magnitude, settledRate: deal.toAccount }),
    });

    // The credit legs carry no `externalRef` of their own: CreditEntry has no
    // such column, and each is reachable through `cashTxnId`. Up to two of
    // them, both linked to this one receipt — the same shape a crossing
    // settlement writes: the hand-settleable debt paid down on its own side,
    // the rest opened on the other side as credit.
    const settles = magnitude.minus(keptAsCredit);
    if (settles.greaterThan(0)) {
      await postCreditEntry(tx, {
        counterpartyId: input.counterpartyId,
        currency: debtCurrency,
        rateToMain: (await carriedRate(tx, input.counterpartyId, debtCurrency, direction)) ?? deal.record,
        direction,
        type: "SETTLEMENT",
        amountDelta: settles.negated(),
        cashTxnId: cashTxn.id,
        sourceType: "MANUAL",
        valueDate,
        description: input.note ?? null,
        userId,
      });
    }
    if (keptAsCredit.greaterThan(0)) {
      await postCreditEntry(tx, {
        counterpartyId: input.counterpartyId,
        currency: debtCurrency,
        rateToMain: deal.record,
        direction: oppositeDirection(direction),
        type: "SETTLEMENT",
        amountDelta: keptAsCredit,
        cashTxnId: cashTxn.id,
        sourceType: "MANUAL",
        valueDate,
        description: input.note ?? null,
        userId,
      });
    }

    await postSource(tx, "MANUAL_CASH", cashTxn.id, { createdById: userId });
    return cashTxn;
  });
}

// --- §4.5 Third-party opening balances --------------------------------------

/**
 * What one unit of a debt was booked at: the main value its rows add up to over
 * the balance still open. Null in the main currency, or when that is not known.
 * An old dinar debt leaves the books at this, not at the day's rate; the
 * difference is exchange gain or loss.
 */
async function carriedRate(
  tx: Prisma.TransactionClient,
  counterpartyId: string,
  currency: Currency,
  direction: CreditDirection,
): Promise<Prisma.Decimal | null> {
  if (currency === (await getMainCurrency())) return null;
  const where = { counterpartyId, currency, direction };
  const [sum, unknown] = await Promise.all([
    tx.creditEntry.aggregate({ where, _sum: { amountDelta: true, amountDeltaMain: true } }),
    tx.creditEntry.count({ where: { ...where, amountDeltaMain: null } }),
  ]);
  const { amountDelta: open, amountDeltaMain: worth } = sum._sum;
  if (unknown > 0 || !open?.greaterThan(0) || !worth?.greaterThan(0)) return null;
  return worth.dividedBy(open);
}

/**
 * A party's starting position, as one OPENING CreditEntry.
 *
 * A stored column would have been the obvious move and is the wrong one: the
 * `opening` figure on a statement is already a computed sum of prior entries,
 * so a column would be a second source of truth for the same number. An entry
 * slots into the existing accumulation with no change to the statement builder
 * at all.
 *
 * No cash moves, which is why this has its own entry point on the third-party
 * page rather than living on a bank account screen.
 */
export async function postPartyOpeningBalance(input: PartyOpeningInput) {
  await enforce("banking:manual-entry");
  const user = await getCurrentUser();
  const valueDate = valueDateOf(input.date);
  rejectFutureDate(valueDate);

  return prisma.$transaction(async (tx) => {
    const party = await tx.thirdParty.findUnique({
      where: { id: input.counterpartyId },
      select: { id: true },
    });
    if (!party) throw new BankError("PARTY_NOT_FOUND");

    const scope = {
      counterpartyId: input.counterpartyId,
      currency: input.currency,
      direction: input.direction,
    };

    // One per (party, currency, direction) — a party can legitimately have both
    // a receivable and a payable opening position, and one in each currency they
    // trade in. Reversed rows and reversals don't count, same rule as §4.9.9.
    const live = await tx.creditEntry.count({
      where: { ...scope, type: "OPENING", reversalOfId: null, reversedBy: { is: null } },
    });
    if (live > 0) throw new BankError("OPENING_EXISTS");

    // Earliest LIVE entry only — same reasoning as the cash side (§4.9.9): a
    // reversed opening and its reversal must not block the correction.
    const earliest = await tx.creditEntry.findFirst({
      where: { ...scope, reversalOfId: null, reversedBy: { is: null } },
      orderBy: { valueDate: "asc" },
      select: { valueDate: true },
    });
    const opensAt = valueDate ?? new Date();
    if (earliest && opensAt > earliest.valueDate) {
      throw new BankError("OPENING_TOO_LATE");
    }

    const entry = await postCreditEntry(tx, {
      ...scope,
      type: "OPENING",
      // Positive: an opening position states a magnitude owed, and which way it
      // is owed is `direction`, not the sign.
      amountDelta: new Prisma.Decimal(input.amount),
      sourceType: "MANUAL",
      valueDate,
      description: input.note ?? null,
      userId: user?.id ?? null,
    });
    await postSource(tx, "PARTY_ENTRY", entry.id, { createdById: user?.id ?? null });
    return entry;
  });
}

// --- Party adjustments (تسوية) ----------------------------------------------

/**
 * Correct what a party owes, by hand, with NO cash leg.
 *
 * The debt-ledger twin of the cash `ADJUSTMENT`. Where that one asserts "this
 * drawer is 20 short", this asserts "Ahmed owes me 3,000" — a balance stated
 * directly, with no document behind it.
 *
 * ## Why this needs no invoice
 *
 * The desync this module guards against is specific: an invoice and the party's
 * `CreditBalance` record the SAME fact, so they must move together, which is
 * what `getSettleableAmount` protects. An adjustment asserts a balance that no
 * invoice describes — there is no second record, and therefore nothing to fall
 * out of step with. The same reasoning already permits a cash adjustment with no
 * document, and the same reasoning opens this file: denying the honest mechanism
 * does not produce integrity, it produces fabricated documents.
 *
 * ## What it deliberately cannot do
 *
 * It moves a BALANCE. It carries no products, quantities, stock movements or
 * cost, so it can never stand in for a forgotten SALE — doing that would move
 * the money while leaving stock and cost untouched, and every margin computed
 * afterwards would be wrong. The dialog says so; this is the enforcement of the
 * fact that it simply has nowhere to put a line item.
 */
export async function postPartyAdjustment(input: PartyAdjustmentInput) {
  // The dangerous half of the split (spec §4.6): an adjustment asserts a number
  // with no document behind it, so it rides the same key as its cash twin.
  await enforce("banking:adjust");
  const user = await getCurrentUser();
  const valueDate = valueDateOf(input.date);
  rejectFutureDate(valueDate);
  const magnitude = new Prisma.Decimal(input.amount);

  const scope = {
    counterpartyId: input.counterpartyId,
    currency: input.currency,
    direction: input.direction,
  };

  // Read before opening the transaction: `getSettleableAmount` uses the global
  // client, so calling it inside would take a second connection while holding
  // one. The window it opens is closed by `postCreditEntry`'s own floor, which
  // refuses a negative balance independently of anything decided here.
  if (input.sign === "down") {
    const { settleable } = await getSettleableAmount(scope);
    // Lowering an obligation that open invoices are holding is the exact
    // desync §4.4 exists to prevent — the party's balance would drop while the
    // invoice stayed unpaid forever. Raising one is uncapped: you can always
    // come to owe more.
    if (magnitude.greaterThan(settleable)) throw new BankError("INVOICE_BACKED");
  }

  return prisma.$transaction(async (tx) => {
    const party = await tx.thirdParty.findUnique({
      where: { id: input.counterpartyId },
      select: { id: true },
    });
    if (!party) throw new BankError("PARTY_NOT_FOUND");

    const entry = await postCreditEntry(tx, {
      ...scope,
      type: "ADJUSTMENT",
      amountDelta: input.sign === "down" ? magnitude.negated() : magnitude,
      sourceType: "MANUAL",
      valueDate,
      // The reason IS the row's audit value, so it is the description rather
      // than a note tucked away beside it — same as the cash adjustment.
      description: input.reason,
      userId: user?.id ?? null,
      // Deliberately NOT set. An adjustment that would take a party into credit
      // is a receipt-shaped claim with the cash left out; it should be entered
      // as a receipt, where the cash leg is what justifies the position.
    });
    await postSource(tx, "PARTY_ENTRY", entry.id, { createdById: user?.id ?? null });
    return entry;
  });
}

// --- §4.9 Reversal ----------------------------------------------------------
//
// The client will mistype an amount on day one. Append-only means the fix is a
// new row that undoes the old one, never an edit and never a delete.
//
// Both existing reversals in this codebase hang off a HEADER document —
// reverseTransfer reverses an AccountTransfer, reverseLoan reverses a Loan. A
// manual entry has no header, so the link lives on the ledger rows themselves.
// The cash/credit pairing needs no new correlation id: CreditEntry.cashTxnId
// already links a credit entry to the cash transaction that funded it.

/**
 * `allowNegative` on the CASH leg, as the ORIGINAL was posted with it (spec
 * §4.9.5).
 *
 * Only OPENING rows are written with the guard bypassed, so the flag is
 * recoverable from the type rather than needing a column. The consequence is
 * deliberate on both sides: reversing a receipt whose cash has since been spent
 * is blocked, exactly as `reverseLoan` can be blocked on a borrowed reversal,
 * while a mistyped starting balance stays undoable.
 *
 * The آجل leg does NOT use this. A credit reversal always crosses instead —
 * see the note at its call site.
 */
const inheritsAllowNegative = (type: string) => type === "OPENING";

/** Today by default; never before the original (spec §4.9.6). */
function reversalDate(input: ReversalInput, originalValueDate: Date): Date {
  const chosen = valueDateOf(input.date) ?? new Date();
  if (chosen < originalValueDate) throw new BankError("REVERSAL_BEFORE_ORIGINAL");
  rejectFutureDate(chosen);
  return chosen;
}

/**
 * Undo one manual cash row, taking its credit leg with it.
 *
 * The reversing row keeps the original's `type`. This diverges from reverseLoan,
 * which posts ADJUSTMENT, and the divergence is a correctness requirement rather
 * than a preference: §4.7 excludes ADJUSTMENT from reporting, so re-typing a
 * reversed SETTLEMENT would leave the original counted and its reversal filtered
 * out — the report would DOUBLE-COUNT the thing being undone. Keeping the type
 * means every reporting filter nets the pair without knowing reversals exist.
 * reverseLoan had no reversalOfId to lean on; these rows have the link.
 */
export async function reverseManualTransaction(txnId: string, input: ReversalInput) {
  const original = await prisma.accountTransaction.findUnique({
    where: { id: txnId },
    select: {
      id: true,
      accountId: true,
      type: true,
      amountDelta: true,
      counterpartyId: true,
      sourceType: true,
      valueDate: true,
      reversalOfId: true,
      settledAmount: true,
      settledRate: true,
      reversedBy: { select: { id: true } },
      creditSettlements: {
        select: {
          id: true,
          counterpartyId: true,
          currency: true,
          direction: true,
          type: true,
          amountDelta: true,
          reversalOfId: true,
          reversedBy: { select: { id: true } },
        },
      },
    },
  });
  if (!original) throw new BankError("TXN_NOT_FOUND");

  // Derived from the row being reversed, so reversal is never a way around the
  // permission that created it (spec §4.9.8).
  await enforce(original.type === "ADJUSTMENT" ? "banking:adjust" : "banking:manual-entry");

  // Not a general undo button for the ledger: invoice payments, transfers and
  // salaries have their own reversal paths, with their own document bookkeeping.
  if (original.sourceType !== "MANUAL") throw new BankError("NOT_MANUAL");
  if (original.reversedBy) throw new BankError("ALREADY_REVERSED");
  if (original.reversalOfId) throw new BankError("IS_REVERSAL");

  const valueDate = reversalDate(input, original.valueDate);
  const user = await getCurrentUser();
  const userId = user?.id ?? null;

  return prisma.$transaction(async (tx) => {
    const reversal = await postTransaction(tx, {
      accountId: original.accountId,
      type: original.type,
      amountDelta: original.amountDelta.negated(),
      counterpartyId: original.counterpartyId,
      sourceType: "MANUAL",
      valueDate,
      // `externalRef` is deliberately NOT inherited. The original transcribed a
      // reference off a real document; the reversal is our own correction, and
      // no bank ever issued it that number. Copying it would make a search for
      // the reference return two rows with nothing to say which is the live one
      // — `reversalOfId` already links the pair, and the reversal's `reason`
      // says why it exists.
      description: input.reason,
      userId,
      allowNegative: inheritsAllowNegative(original.type),
      reversalOfId: original.id,
      settledAmount: original.settledAmount,
      settledRate: original.settledRate,
    });

    for (const entry of original.creditSettlements) {
      if (entry.reversedBy || entry.reversalOfId) continue;
      await postCreditEntry(tx, {
        counterpartyId: entry.counterpartyId,
        currency: entry.currency,
        direction: entry.direction,
        type: entry.type,
        amountDelta: entry.amountDelta.negated(),
        // Pointing at the NEW cash row, so the reversed pair is as discoverable
        // as the original pair was.
        cashTxnId: reversal.id,
        sourceType: "MANUAL",
        valueDate,
        description: input.reason,
        userId,
        // Always crosses, unlike the cash leg above. A reversal restates a fact
        // the ledger already carries; refusing it because the balance has moved
        // on would leave a row known to be wrong standing forever. Crossing is
        // now a faithful way to say it — undoing an opening of 1,000 against a
        // balance of 300 leaves them square and us owing 700, which is exactly
        // what happened.
        overflow: "CROSS",
        reversalOfId: entry.id,
      });
    }

    // 2c Decision 10: the rule runs on the reversal's own rows, at the original's rates.
    await postSource(tx, "MANUAL_CASH", reversal.id, { createdById: userId });
    return reversal;
  });
}

/**
 * Undo a STANDALONE manual credit entry — in practice, a party opening balance.
 *
 * An entry carrying a `cashTxnId` is refused: reversing one leg alone would
 * desync the two ledgers. Reverse the cash row instead; it takes the credit leg
 * with it.
 */
export async function reverseCreditEntry(entryId: string, input: ReversalInput) {
  const original = await prisma.creditEntry.findUnique({
    where: { id: entryId },
    select: {
      id: true,
      counterpartyId: true,
      currency: true,
      direction: true,
      type: true,
      amountDelta: true,
      cashTxnId: true,
      sourceType: true,
      valueDate: true,
      reversalOfId: true,
      reversedBy: { select: { id: true } },
    },
  });
  if (!original) throw new BankError("ENTRY_NOT_FOUND");

  await enforce(original.type === "ADJUSTMENT" ? "banking:adjust" : "banking:manual-entry");

  if (original.sourceType !== "MANUAL") throw new BankError("NOT_MANUAL");
  if (original.cashTxnId) throw new BankError("REVERSE_VIA_CASH");
  if (original.reversedBy) throw new BankError("ALREADY_REVERSED");
  if (original.reversalOfId) throw new BankError("IS_REVERSAL");

  const valueDate = reversalDate(input, original.valueDate);
  const user = await getCurrentUser();

  return prisma.$transaction(async (tx) => {
    const written = await postCreditEntry(tx, {
      counterpartyId: original.counterpartyId,
      currency: original.currency,
      direction: original.direction,
      type: original.type,
      amountDelta: original.amountDelta.negated(),
      sourceType: "MANUAL",
      valueDate,
      description: input.reason,
      userId: user?.id ?? null,
      // See the note on the paired reversal above: a credit reversal crosses.
      overflow: "CROSS",
      reversalOfId: original.id,
    });
    // The row carrying reversalOfId is the source; a crossing's other row rides with it.
    const linked = await tx.creditEntry.findUniqueOrThrow({ where: { reversalOfId: original.id }, select: { id: true } });
    await postSource(tx, "PARTY_ENTRY", linked.id, { createdById: user?.id ?? null });
    return written;
  });
}

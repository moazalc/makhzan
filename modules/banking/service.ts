import "server-only";
import { postSource, refuseDateIntoClosedMonth, repostSource, unpostSource } from "@/lib/ledger/shadow";
import {
  Prisma,
  type AccountTxnType,
  type BankAccountType,
  type BankAccountColor,
  type CreditDirection,
  type CreditEntryType,
  type Currency,
  type EmployeeStatus,
  type PayslipStatus,
  type RateType,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { getSettings } from "@/modules/settings/service";
import { decimalToString } from "@/lib/format";
import { deleteAttachmentsFor, removeStoredFiles } from "@/modules/attachments/service";
import { countAttachmentsFor, latestAttachmentFor } from "@/modules/attachments/rollup";
import { nextRef, peekRef } from "@/lib/sequence";
import { currentPeriod, periodStart } from "@/lib/ledger/periods";
import {
  cashAccountId,
  expenseAccountId,
  syncCashAccount,
  renameExpenseAccount,
} from "@/lib/ledger/accounts";
import { dealRates } from "@/lib/deal-rate";
import { getMainCurrency, rateOn, rateOnOrNull, rateTypeOf } from "@/lib/fx";
import { lockRows } from "@/lib/lock";
import { moveWorth } from "@/lib/book-worth";
import { worthAtDocument } from "@/lib/main-money";
import { RATE_PLACES, mainValue, perMainOf } from "@/lib/measure";
import { quotePlain } from "@/lib/cross-rate";
import type {
  BankAccountInput,
  TransferInput,
  ExpenseInput,
  ExpensePaymentInput,
  ExpenseCategoryInput,
  EmployeeInput,
  AdvanceInput,
  AdvanceRepaymentInput,
  PayslipInput,
  SalaryPaymentInput,
  LoanInput,
  LoanRepaymentInput,
} from "./schema";
import { contains, searchWhere } from "@/lib/search";
import { withRunningBalance } from "./running-balance";

// Domain error with a short CODE the action layer maps to a localized message,
// mirroring warehouses' StockError.
export class BankError extends Error {
  constructor(
    public readonly code:
      | "ACCOUNT_NOT_FOUND"
      | "INSUFFICIENT_FUNDS"
      | "OVER_SETTLEMENT"
      | "SAME_ACCOUNT"
      | "CURRENCY_LOCKED"
      | "ACCOUNT_HAS_MONEY"
      | "ACCOUNT_ARCHIVED"
      | "CURRENCY_MISMATCH"
      | "RECEIVED_REQUIRED"
      | "RATE_REQUIRED"
      | "TRANSFER_NOT_FOUND"
      | "ALREADY_REVERSED"
      | "TRANSFER_IS_REVERSAL"
      | "LOAN_NOT_FOUND"
      | "LOAN_SETTLED"
      | "LOAN_HAS_REPAYMENTS"
      | "EXPENSE_NOT_FOUND"
      | "EXPENSE_HAS_PAYMENTS"
      | "OVER_PAYMENT"
      | "EMPLOYEE_NOT_FOUND"
      | "PAYSLIP_NOT_FOUND"
      | "PAYSLIP_EXISTS"
      | "PAYSLIP_HAS_PAYMENTS"
      | "OVER_DEDUCTION"
      | "NOTHING_TO_PAY"
      // --- settlements between third parties (settlements.ts) ---
      | "PARTY_NOT_FOUND"
      | "INVALID_AMOUNT"
      | "SETTLEMENT_NO_OP"
      | "SETTLEMENT_UNBALANCED"
      // --- manual ledger entries (manual.ts) ---
      | "TXN_NOT_FOUND"
      | "ENTRY_NOT_FOUND"
      | "OPENING_EXISTS"
      | "OPENING_TOO_LATE"
      | "FUTURE_DATE"
      | "INVOICE_BACKED"
      // Taking more than the party owes puts them IN CREDIT. Legal, but the
      // form must come back having acknowledged it (spec §6.2).
      | "CONFIRM_CREDIT"
      | "NOT_MANUAL"
      | "IS_REVERSAL"
      | "REVERSE_VIA_CASH"
      | "REVERSAL_BEFORE_ORIGINAL",
  ) {
    super(code);
    this.name = "BankError";
  }
}

// Sort allowlists (architecture §8).
export const ACCOUNT_SORTABLE = ["ref", "name", "balance", "createdAt"] as const;
// valueDate, not createdAt: the table shows the value date and carries a running
// balance, and a running balance is only meaningful in ONE ordering (spec §3.4).
export const TXN_SORTABLE = ["valueDate"] as const;
export const TRANSFER_SORTABLE = ["ref", "createdAt"] as const;
export const EXPENSE_SORTABLE = ["ref", "amount", "date", "createdAt"] as const;
export const EMPLOYEE_SORTABLE = ["ref", "name", "baseSalary", "createdAt"] as const;
export const PAYSLIP_SORTABLE = ["ref", "period", "grossSalary", "createdAt"] as const;
export const ADVANCE_SORTABLE = ["ref", "amount", "date", "createdAt"] as const;
export const LOAN_SORTABLE = ["ref", "principal", "date", "createdAt"] as const;

const ZERO = new Prisma.Decimal(0);
const dec = (v: string | number) => new Prisma.Decimal(v);

// ===========================================================================
// The two post-helpers — the single choke points where a balance ever moves.
// Both run INSIDE a caller transaction so the immutable ledger row and the
// denormalized balance are written atomically (the applyMovement pattern).
// ===========================================================================

export type PostTxnArgs = {
  accountId: string;
  type: AccountTxnType;
  amountDelta: Prisma.Decimal; // signed
  counterpartyId?: string | null;
  transferId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  valueDate?: Date | null;
  description?: string | null;
  userId?: string | null;
  /**
   * Somebody else's number for this movement, transcribed by a human — a bank
   * reference, a cheque number. Never confuse it with `ref`, which this function
   * allocates: a value here does NOT influence the voucher number, and keeping
   * the two apart is the entire reason the column exists.
   */
  externalRef?: string | null;
  allowNegative?: boolean; // OPENING may set any starting balance
  /**
   * The row this one reverses (spec §4.9). Set here rather than by a follow-up
   * UPDATE so the ledger table is never written twice — which is what makes
   * "nothing ever updates a posted row" a property you can grep for.
   */
  reversalOfId?: string | null;
  /**
   * What one unit of the ACCOUNT's currency was worth in the main one. Pass it
   * when the deal itself fixed the value (a payment at an agreed rate, an
   * exchange). Omitted, the rate on file that day is taken.
   */
  rateToMain?: Prisma.Decimal | null;
  /**
   * What the cash settled, in the expense's (or the debt's) own currency, and
   * the rate from it into the account's. Expense payments and hand-entered
   * receipts that cross currencies. Written as given; null otherwise.
   */
  settledAmount?: Prisma.Decimal | null;
  settledRate?: Prisma.Decimal | null;
  /**
   * The row this one puts back, when `reversalOfId` is not how the pair is
   * linked (a transfer, a loan). An undo restores exactly the value, book worth
   * and gain its original recorded, so the two always cancel.
   */
  undoOfId?: string | null;
  /**
   * Dinars moved between two dinar accounts keep what they cost. The OUT leg
   * says so, and the IN leg is given what left.
   */
  keepsWorth?: boolean;
  bookWorth?: Prisma.Decimal | null;
};

/**
 * The book worth a movement leaves behind (lib/book-worth.ts). Null only when
 * no rate has ever been entered, so nothing is known to be worth anything.
 */
async function worthOf(
  tx: Prisma.TransactionClient,
  account: { balance: Prisma.Decimal; bookWorthMain: Prisma.Decimal | null; currency: Currency },
  move: Pick<PostTxnArgs, "amountDelta" | "keepsWorth" | "bookWorth"> & {
    amountDeltaMain: Prisma.Decimal | null;
    undoOf: { bookWorthDeltaMain: Prisma.Decimal | null; fxGainLossMain: Prisma.Decimal | null } | null;
  },
): Promise<{ worthDelta: Prisma.Decimal; gainLoss: Prisma.Decimal; after: Prisma.Decimal } | null> {
  if (move.amountDeltaMain === null) return null;
  // An account from before book worth starts at today's rate, on its first movement.
  const opening = async () => {
    if (account.balance.isZero()) return ZERO;
    return mainValue(account.balance, await rateOnOrNull(account.currency, new Date(), tx));
  };
  const worth = account.bookWorthMain ?? (await opening());
  if (worth === null) return null;
  const after = (worthDelta: Prisma.Decimal, gainLoss: Prisma.Decimal) => ({
    worthDelta,
    gainLoss,
    after: worth.plus(worthDelta),
  });

  if (move.undoOf?.bookWorthDeltaMain) {
    return after(move.undoOf.bookWorthDeltaMain.negated(), (move.undoOf.fxGainLossMain ?? ZERO).negated());
  }
  const moved = moveWorth({
    balance: account.balance,
    worth,
    amountDelta: move.amountDelta,
    // Dinars from another dinar account arrive at what they cost there.
    valueDelta: move.bookWorth ?? move.amountDeltaMain,
  });
  return after(moved.worthDelta, move.keepsWorth ? ZERO : moved.gainLoss);
}

// Move an account's cash balance and append the immutable ledger row. Rejects a
// move that would overdraw the account (business rule) unless allowNegative.
//
// This is also where the main-currency value of every cash movement is frozen:
// doing it here rather than at ~40 call sites is the same reasoning that put
// audit in lib/command.ts — the call site that forgets is the one that matters.
export async function postTransaction(tx: Prisma.TransactionClient, args: PostTxnArgs) {
  // Locked before it is read: two payments at the same moment would otherwise
  // both start from the same balance, and the second would erase the first.
  await tx.$queryRaw`SELECT 1 FROM "BankAccount" WHERE "id" = ${args.accountId} FOR UPDATE`;
  const account = await tx.bankAccount.findUnique({
    where: { id: args.accountId },
    select: { balance: true, bookWorthMain: true, minAllowed: true, currency: true, status: true },
  });
  if (!account) throw new BankError("ACCOUNT_NOT_FOUND");
  // An archived account is outside every cash total, so money put into one, by
  // a stale form or by undoing an old transfer, would drop out of sight.
  if (account.status === "ARCHIVED") throw new BankError("ACCOUNT_ARCHIVED");

  const undoOfId = args.undoOfId ?? args.reversalOfId ?? null;
  const undoOf = undoOfId
    ? await tx.accountTransaction.findUnique({
        where: { id: undoOfId },
        select: { rateToMain: true, rateType: true, bookWorthDeltaMain: true, fxGainLossMain: true },
      })
    : null;

  const valueDate = args.valueDate ?? new Date();
  const rateToMain = args.rateToMain ?? undoOf?.rateToMain ?? (await rateOn(account.currency, valueDate, tx));
  const amountDeltaMain = mainValue(args.amountDelta, rateToMain);
  // An exchange's rate is worked out from two amounts in cents, so it is the
  // rate on file to within a cent of what moved (and never further than 0.1%).
  const slack = amountDeltaMain.isZero() ? 0 : Prisma.Decimal.min("0.001", dec("0.01").div(amountDeltaMain.abs()));
  const rateType = undoOf ? undoOf.rateType : await rateTypeOf(account.currency, rateToMain, valueDate, tx, slack);
  const worth = await worthOf(tx, account, { ...args, amountDeltaMain, undoOf });

  const balanceAfter = account.balance.plus(args.amountDelta);
  // Hard floor: the الحد الادنى المسموح, or 0 when none is set.
  const floor = account.minAllowed ?? ZERO;
  // `args.allowNegative` is the per-call escape hatch (loans, corrections);
  // `allowOverdraft` is the org-wide policy behind it (spec §4.2). Both are
  // checked lazily, so the settings row is only read on the path that would
  // otherwise reject.
  //
  // Only money LEAVING is checked. Money arriving moves the balance toward the
  // floor, never away from it, so refusing it would leave an overdrawn account
  // unable to receive the very transfer that repairs it.
  if (!args.allowNegative && args.amountDelta.isNegative() && balanceAfter.lessThan(floor)) {
    const settings = await getSettings();
    if (!settings.allowOverdraft) throw new BankError("INSUFFICIENT_FUNDS");
  }

  await tx.bankAccount.update({
    where: { id: args.accountId },
    data: { balance: balanceAfter, ...(worth && { bookWorthMain: worth.after }) },
  });

  // The voucher number, allocated here for the same reason the main value is:
  // every cash movement is printable as a سند, and the one call site that
  // forgot to number its own would be the one somebody later needs to find.
  // Direction comes off the SIGN, exactly as the printed voucher's does.
  const ref = await nextRef(
    tx,
    args.amountDelta.isNegative() ? "voucher.payment" : "voucher.receipt",
  );

  return tx.accountTransaction.create({
    data: {
      ref,
      accountId: args.accountId,
      type: args.type,
      amountDelta: args.amountDelta,
      balanceAfter,
      rateToMain,
      rateType,
      amountDeltaMain,
      bookWorthDeltaMain: worth?.worthDelta ?? null,
      fxGainLossMain: worth?.gainLoss ?? null,
      settledAmount: args.settledAmount ?? null,
      settledRate: args.settledRate ?? null,
      counterpartyId: args.counterpartyId ?? null,
      transferId: args.transferId ?? null,
      sourceType: args.sourceType ?? null,
      sourceId: args.sourceId ?? null,
      externalRef: args.externalRef ?? null,
      valueDate: args.valueDate ?? undefined,
      description: args.description ?? null,
      userId: args.userId ?? null,
      reversalOfId: args.reversalOfId ?? null,
    },
  });
}

export type PostCreditArgs = {
  counterpartyId: string;
  currency: Currency;
  direction: CreditDirection;
  type: CreditEntryType;
  amountDelta: Prisma.Decimal; // signed
  cashTxnId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  valueDate?: Date | null;
  description?: string | null;
  userId?: string | null;
  /**
   * What to do when a movement would take this bucket below zero.
   *
   * `"REJECT"` (the default) throws OVER_SETTLEMENT: you cannot settle more
   * than is owed, and an ACCRUAL — an invoice, an opening position, a manual
   * adjustment — must state which side it belongs to and stay there.
   *
   * `"CROSS"` is for SETTLEMENT-shaped movements, where the cash is the fact
   * and the side is merely a consequence of it. The bucket is taken to exactly
   * zero and the remainder is posted to the OPPOSITE bucket as a positive
   * position: a customer who owed 300 and paid 800 leaves RECEIVABLE 0 and
   * PAYABLE 500, because we are now holding 500 of their money.
   *
   * A balance therefore never goes negative. That is not cosmetic — it is what
   * makes `direction` mean something. While negatives were allowed, "we owe
   * them 500" could be stored either as PAYABLE 500 or as RECEIVABLE −500, and
   * the statement coloured the second one green while it said the opposite.
   *
   * Netting is NOT what this does. `CROSS` only ever moves the OVERFLOW of a
   * settlement; it never pays a receivable down out of a payable. Offsetting
   * two standing positions against each other is مقاصة — a business act, and
   * `PartySettlement` is where it lives.
   */
  overflow?: "REJECT" | "CROSS";
  /** What one unit of `currency` was worth in the main one; the day's rate when omitted. */
  rateToMain?: Prisma.Decimal | null;
  /** The entry this one reverses — see the note on PostTxnArgs.reversalOfId. */
  reversalOfId?: string | null;
};

/** The other side of the same party relationship. */
export function oppositeDirection(direction: CreditDirection): CreditDirection {
  return direction === "RECEIVABLE" ? "PAYABLE" : "RECEIVABLE";
}

/** Read one bucket's live balance, zero when it has never moved. */
async function creditBalanceOf(
  tx: Prisma.TransactionClient,
  counterpartyId: string,
  currency: Currency,
  direction: CreditDirection,
): Promise<Prisma.Decimal> {
  // Locked for the same reason as an account's balance: it is read here and
  // written back, and two payments at once must not start from the same figure.
  const read = async () => {
    const [row] = await tx.$queryRaw<{ balance: Prisma.Decimal }[]>`
      SELECT "balance" FROM "CreditBalance"
      WHERE "counterpartyId" = ${counterpartyId} AND "currency"::text = ${currency} AND "direction"::text = ${direction}
      FOR UPDATE`;
    return row?.balance;
  };
  const balance = await read();
  if (balance) return balance;
  // A party's first entry has no row to lock, so the party stands in for it.
  await lockRows(tx, "ThirdParty", counterpartyId);
  return (await read()) ?? ZERO;
}

/**
 * One bucket, one row — the unconditional write, with no policy in it.
 *
 * Split out of `postCreditEntry` so a crossing settlement can call it twice
 * without the balance read, the guard or the rate lookup happening twice.
 */
async function writeCreditRow(
  tx: Prisma.TransactionClient,
  args: PostCreditArgs,
  direction: CreditDirection,
  amountDelta: Prisma.Decimal,
  balanceAfter: Prisma.Decimal,
  rateToMain: Prisma.Decimal,
  reversalOfId: string | null,
  pairedWithId: string | null = null,
) {
  const key = {
    counterpartyId_currency_direction: {
      counterpartyId: args.counterpartyId,
      currency: args.currency,
      direction,
    },
  };
  await tx.creditBalance.upsert({
    where: key,
    create: {
      counterpartyId: args.counterpartyId,
      currency: args.currency,
      direction,
      balance: balanceAfter,
    },
    update: { balance: balanceAfter },
  });

  return tx.creditEntry.create({
    data: {
      counterpartyId: args.counterpartyId,
      currency: args.currency,
      direction,
      type: args.type,
      amountDelta,
      balanceAfter,
      rateToMain,
      amountDeltaMain: mainValue(amountDelta, rateToMain),
      // Both halves of a crossing carry the same cash link: one payment funded
      // them, and the statement must be able to reach it from either row.
      cashTxnId: args.cashTxnId ?? null,
      sourceType: args.sourceType ?? null,
      sourceId: args.sourceId ?? null,
      valueDate: args.valueDate ?? undefined,
      description: args.description ?? null,
      userId: args.userId ?? null,
      reversalOfId,
      pairedWithId,
    },
  });
}

/**
 * Move a counterparty's obligation and append the immutable آجل row(s).
 *
 * The balance stays PER CURRENCY (an obligation is a position: a customer who
 * owes $5,000 owes dollars). Only the immutable entry carries a main value, for
 * the measurement questions — "how much did we bill this month".
 *
 * ## A bucket is never negative
 *
 * Both buckets hold MAGNITUDES. RECEIVABLE 5,000 is "they owe us 5,000";
 * PAYABLE 800 is "we owe them 800". Neither ever drops below zero, which is
 * what lets the statement colour a figure by its direction and be telling the
 * truth. `overflow` decides what happens at the floor — see its note.
 *
 * A `"CROSS"` movement that runs past zero writes TWO rows, not one: the first
 * lands the original bucket exactly on zero, the second opens the remainder on
 * the opposite side. Both are real, both are dated the same, and both link back
 * to the same cash transaction. The one that would be a no-op (the bucket was
 * already at zero) is skipped rather than written as a zero row.
 *
 * Returns the row a caller can hang a document off. For a crossing that is the
 * row carrying the remainder — the one that states the new position.
 */
export async function postCreditEntry(
  tx: Prisma.TransactionClient,
  args: PostCreditArgs,
) {
  const current = await creditBalanceOf(
    tx,
    args.counterpartyId,
    args.currency,
    args.direction,
  );
  const balanceAfter = current.plus(args.amountDelta);
  const valueDate = args.valueDate ?? new Date();
  // An undo is worth what its original was, so the two cancel (as in postTransaction).
  const undoOf = args.reversalOfId
    ? await tx.creditEntry.findUnique({
        where: { id: args.reversalOfId },
        select: { rateToMain: true },
      })
    : null;
  const rateToMain = args.rateToMain ?? undoOf?.rateToMain ?? (await rateOn(args.currency, valueDate, tx));

  if (!balanceAfter.lessThan(0)) {
    return writeCreditRow(
      tx,
      args,
      args.direction,
      args.amountDelta,
      balanceAfter,
      rateToMain,
      args.reversalOfId ?? null,
    );
  }

  if (args.overflow !== "CROSS") throw new BankError("OVER_SETTLEMENT");

  // Past the floor. Land this bucket on zero, then open the remainder on the
  // other side. `current` can only be negative here on data written before
  // this rule existed; treating it as zero room keeps that case moving toward
  // a correct position rather than compounding the old one.
  const room = Prisma.Decimal.max(current, ZERO);
  const crossed = args.amountDelta.abs().minus(room);

  // The reversal link belongs on the row in the ORIGINAL's own bucket, so the
  // reversed pair sits on the same side of the ledger. Only if that row is
  // skipped does it fall through to the crossing row — `reversalOfId` is
  // @unique and exactly one row may carry it.
  let reversalOfId = args.reversalOfId ?? null;
  // The crossing row points at the row that emptied the bucket, so the books
  // can book the two halves of one event together (books 2d, Decision 10).
  let pairedWithId: string | null = null;

  if (room.greaterThan(0)) {
    const first = await writeCreditRow(
      tx,
      args,
      args.direction,
      room.negated(),
      ZERO,
      rateToMain,
      reversalOfId,
    );
    reversalOfId = null;
    pairedWithId = first.id;
  }

  const other = oppositeDirection(args.direction);
  const otherBalance = await creditBalanceOf(
    tx,
    args.counterpartyId,
    args.currency,
    other,
  );
  return writeCreditRow(
    tx,
    args,
    other,
    crossed,
    otherBalance.plus(crossed),
    rateToMain,
    reversalOfId,
    pairedWithId,
  );
}

// ===========================================================================
// Bank accounts (CRUD)
// ===========================================================================

export type AccountStatusFilter = "active" | "archived";
export type ListAccountsParams = ListParams & {
  status?: AccountStatusFilter;
  currency?: Currency[];
  color?: BankAccountColor[];
};

export async function listAccounts(params: ListAccountsParams) {
  await enforce("banking:read");
  const where: Prisma.BankAccountWhereInput = {
    status: params.status === "archived" ? "ARCHIVED" : "ACTIVE",
  };
  if (params.currency?.length) where.currency = { in: params.currency };
  if (params.color?.length) where.color = { in: params.color };
  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { nameEn: contains(t) },
    { ref: contains(t) },
    { bankName: contains(t) },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.BankAccountOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await Promise.all([
    prisma.bankAccount.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
    }),
    prisma.bankAccount.count({ where }),
  ]);
  return { rows, total };
}

/** Sums movements in their own currency and in main, counting the ones with no main value. */
const WORTH_SUM = {
  _sum: { amountDelta: true, amountDeltaMain: true },
  _count: { _all: true, amountDeltaMain: true },
} as const;

/** The main-currency size of such a sum. Null when one movement has none: a partial sum is a wrong number. */
function summedWorth(r: {
  _sum: { amountDeltaMain: Prisma.Decimal | null };
  _count: { _all: number; amountDeltaMain: number };
}): Prisma.Decimal | null {
  if (r._count._all !== r._count.amountDeltaMain) return null;
  return (r._sum.amountDeltaMain ?? new Prisma.Decimal(0)).abs();
}

export type LedgerTotals = {
  in: Prisma.Decimal;
  out: Prisma.Decimal;
  inMain: Prisma.Decimal | null;
  outMain: Prisma.Decimal | null;
};

/**
 * Money in and out of each account since the first of the month, in the
 * account's own currency, and the day it last moved at all.
 *
 * Unlike the dashboard's flow (see getCashFlowThisMonth) this is ONE account's
 * view, so transfers count: money leaving the safe for the till really did
 * leave the safe. Openings and adjustments are still left out — assertions,
 * not events — and a reversal and its original both inside the month cancel,
 * so a mistake put right reads as nothing rather than as N in and N out.
 */
export async function accountFlowsThisMonth(accountIds: string[], now = new Date()) {
  await enforce("banking:read");
  const result = new Map<
    string,
    {
      inflow: Prisma.Decimal;
      outflow: Prisma.Decimal;
      /** The same in the main currency, each movement at its own day's rate; null when one is unknown. */
      inflowMain: Prisma.Decimal | null;
      outflowMain: Prisma.Decimal | null;
      lastAt: Date | null;
    }
  >();
  if (accountIds.length === 0) return result;
  const from = await monthStart(now);
  const inWindow = {
    accountId: { in: accountIds },
    valueDate: { gte: from },
    type: { notIn: ["OPENING", "ADJUSTMENT"] },
  } satisfies Prisma.AccountTransactionWhereInput;

  const pairs = await prisma.accountTransaction.findMany({
    where: { ...inWindow, reversalOf: { valueDate: { gte: from } } },
    select: { id: true, reversalOfId: true },
  });
  const cancelled = pairs.flatMap((p) => [p.id, p.reversalOfId!]);

  const side = (amountDelta: Prisma.DecimalFilter<"AccountTransaction">) =>
    prisma.accountTransaction.groupBy({
      by: ["accountId"],
      where: { ...inWindow, id: { notIn: cancelled }, amountDelta },
      ...WORTH_SUM,
    });
  const [ins, outs, last] = await Promise.all([
    side({ gt: 0 }),
    side({ lt: 0 }),
    prisma.accountTransaction.groupBy({
      by: ["accountId"],
      where: { accountId: { in: accountIds } },
      _max: { valueDate: true },
    }),
  ]);

  const zero = new Prisma.Decimal(0);
  for (const id of accountIds) result.set(id, { inflow: zero, outflow: zero, inflowMain: zero, outflowMain: zero, lastAt: null });
  for (const r of ins) {
    Object.assign(result.get(r.accountId)!, { inflow: r._sum.amountDelta ?? zero, inflowMain: summedWorth(r) });
  }
  for (const r of outs) {
    Object.assign(result.get(r.accountId)!, { outflow: (r._sum.amountDelta ?? zero).abs(), outflowMain: summedWorth(r) });
  }
  for (const r of last) result.get(r.accountId)!.lastAt = r._max.valueDate;
  return result;
}

export async function getAccount(id: string) {
  await enforce("banking:read");
  return prisma.bankAccount.findUnique({ where: { id } });
}

// Lightweight list for form pickers (transfer/expense/salary/loan account).
export async function listAccountOptions() {
  await enforce("banking:read");
  return prisma.bankAccount.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: {
      id: true,
      ref: true,
      name: true,
      nameEn: true,
      currency: true,
      isDefault: true,
      color: true,
    },
  });
}

/** What each account in another currency holds and what that cost, for the exchange screen. */
export async function listForeignWorth(): Promise<Record<string, { balance: string; worth: string }>> {
  await enforce("banking:read");
  const main = await getMainCurrency();
  const rows = await prisma.bankAccount.findMany({
    where: { status: "ACTIVE", currency: { not: main }, bookWorthMain: { not: null }, balance: { gt: 0 } },
    select: { id: true, balance: true, bookWorthMain: true },
  });
  return Object.fromEntries(rows.map((a) => [a.id, { balance: a.balance.toString(), worth: a.bookWorthMain!.toString() }]));
}

// Third parties as counterparty options (loans/expenses). The banking module is
// allowed to read third parties directly; the picker only needs id/code/name.
export async function listCounterpartyOptions() {
  await enforce("banking:read");
  return prisma.thirdParty.findMany({
    where: { status: "ACTIVE" },
    orderBy: { name: "asc" },
    select: { id: true, code: true, name: true },
  });
}

export async function peekNextAccountRef(): Promise<string> {
  await enforce("banking:create");
  return peekRef("bank-account");
}

export async function createAccount(input: BankAccountInput) {
  await enforce("banking:create");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "bank-account");
    if (input.isDefault) {
      await tx.bankAccount.updateMany({
        where: { isDefault: true },
        data: { isDefault: false },
      });
    }
    const opening = input.openingBalance ? dec(input.openingBalance) : ZERO;
    const account = await tx.bankAccount.create({
      data: { ref, ...toAccountData(input), openingBalance: opening },
    });
    await cashAccountId(tx, account.id);

    // Opening balance → one OPENING ledger row (allowed to set any start ≥ 0).
    if (!opening.isZero()) {
      const openingTxn = await postTransaction(tx, {
        accountId: account.id,
        type: "OPENING",
        amountDelta: opening,
        sourceType: "MANUAL",
        description: "Opening balance",
        userId: user?.id ?? null,
        allowNegative: true,
      });
      await postSource(tx, "MANUAL_CASH", openingTxn.id, { createdById: user?.id ?? null });
    }
    return account;
  });
}

/** Whether anything ever moved in the account. Its rows carry no currency of their own. */
async function hasMovements(client: Prisma.TransactionClient, accountId: string): Promise<boolean> {
  return (await client.accountTransaction.findFirst({ where: { accountId }, select: { id: true } })) !== null;
}

/** For the edit form: once money has moved, 350 LYD would simply be relabelled 350 USD. */
export async function isAccountCurrencyLocked(id: string): Promise<boolean> {
  await enforce("banking:read");
  return hasMovements(prisma, id);
}

export async function updateAccount(id: string, input: BankAccountInput) {
  await enforce("banking:update");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "BankAccount" WHERE "id" = ${id} FOR UPDATE`;
    const current = await tx.bankAccount.findUnique({ where: { id }, select: { currency: true } });
    if (!current) throw new BankError("ACCOUNT_NOT_FOUND");
    if (current.currency !== input.currency && (await hasMovements(tx, id))) {
      throw new BankError("CURRENCY_LOCKED");
    }
    if (input.isDefault) {
      await tx.bankAccount.updateMany({
        where: { isDefault: true, id: { not: id } },
        data: { isDefault: false },
      });
    }
    const updated = await tx.bankAccount.update({
      where: { id },
      data: {
        ...(input.ref?.trim() ? { ref: input.ref.trim() } : {}),
        ...toAccountData(input),
      },
    });
    await syncCashAccount(tx, id);
    return updated;
  });
}

export async function archiveAccount(id: string) {
  await enforce("banking:archive");
  return prisma.$transaction(async (tx) => {
    // Locked first, so a payment landing at the same moment can't be archived with it.
    await tx.$queryRaw`SELECT 1 FROM "BankAccount" WHERE "id" = ${id} FOR UPDATE`;
    const account = await tx.bankAccount.findUnique({ where: { id }, select: { balance: true } });
    if (!account) throw new BankError("ACCOUNT_NOT_FOUND");
    if (!account.balance.isZero()) throw new BankError("ACCOUNT_HAS_MONEY");
    return tx.bankAccount.update({
      where: { id },
      data: { status: "ARCHIVED", isDefault: false },
    });
  });
}

export async function restoreAccount(id: string) {
  await enforce("banking:archive");
  return prisma.bankAccount.update({ where: { id }, data: { status: "ACTIVE" } });
}

// `openingBalance`/`ref` are handled by the caller, and so is refusing a new
// currency on an account that already has ledger rows.
function toAccountData(input: BankAccountInput) {
  return {
    name: input.name ?? "",
    nameEn: input.nameEn ?? null,
    type: (input.type ?? "CASH") as BankAccountType,
    currency: input.currency,
    color: input.color ?? null, // "" from the picker clears it
    isDefault: input.isDefault,
    minAllowed: input.minAllowed ? dec(input.minAllowed) : null,
    minThreshold: input.minThreshold ? dec(input.minThreshold) : null,
    bankName: input.bankName ?? null,
    accountNumber: input.accountNumber ?? null,
    iban: input.iban ?? null,
    note: input.note ?? null,
  };
}

// ===========================================================================
// Cash ledger (reads)
// ===========================================================================

const txnInclude = {
  account: { select: { id: true, ref: true, name: true, currency: true } },
  counterparty: { select: { id: true, code: true, name: true } },
  // Both sides of a reversed pair have to be visibly marked or the ledger reads
  // as duplicate entries (spec §4.9.10). Same include pattern as getTransfer.
  reversalOf: { select: { id: true, ref: true } },
  reversedBy: { select: { id: true, ref: true } },
} satisfies Prisma.AccountTransactionInclude;

export type TransactionRow = Prisma.AccountTransactionGetPayload<{
  include: typeof txnInclude;
}>;

/**
 * A ledger row as the UI sees it: the stored row plus the running balance
 * computed at read time (see modules/banking/running-balance.ts). The balance
 * column renders `runningBalance`; `balanceAfter` is not read by any UI.
 */
export type LedgerRow = TransactionRow & {
  runningBalance: Prisma.Decimal;
  /**
   * How many files are filed against this row — the paperclip in the ledger.
   *
   * Counted for the PAGE, not the row: one grouped query over the twenty-odd
   * ids on screen, never one per row. Zero is the overwhelmingly common answer,
   * which is why it is a count rather than the files themselves — the list has
   * no use for their names and would pay to carry them.
   */
  documentCount: number;
  /** The newest file on the row, which its paperclip opens. Null without one. */
  latestDocumentId: string | null;
};

export async function listTransactions(
  params: ListParams & {
    accountId?: string;
    type?: AccountTxnType;
    /** Any of these types (the account page's type filter). */
    types?: AccountTxnType[];
    /** Any of these third parties. */
    counterpartyIds?: string[];
    dateFrom?: Date;
    dateTo?: Date;
    /** Money in or money out only. The running balance still spans every row. */
    direction?: "in" | "out";
  },
): Promise<{ rows: LedgerRow[]; total: number; totals: LedgerTotals }> {
  await enforce("banking:read");
  const where: Prisma.AccountTransactionWhereInput = {};
  if (params.accountId) where.accountId = params.accountId;
  if (params.type) where.type = params.type;
  else if (params.types?.length) where.type = { in: params.types };
  if (params.counterpartyIds?.length) where.counterpartyId = { in: params.counterpartyIds };
  if (params.dateFrom || params.dateTo) {
    where.valueDate = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  if (params.direction) where.amountDelta = params.direction === "in" ? { gt: 0 } : { lt: 0 };
  const search = searchWhere(params.q, (t) => [
    // The voucher number first: somebody searching here is usually holding the
    // printed سند and typing what is on it.
    { ref: contains(t) },
    // The reference the OTHER side used. Someone chasing "the bank says 88214"
    // holds no voucher number — that reference is their only handle on the row.
    { externalRef: contains(t) },
    { description: contains(t) },
    { counterparty: { name: contains(t) } },
  ]);
  if (search) where.AND = search.AND;

  // TXN_SORTABLE allows only valueDate, so the direction is the only free
  // variable. createdAt then id break ties: two rows dated the same day must
  // have a deterministic order or the balance column flickers between loads.
  const dir = params.sort?.dir ?? "desc";

  // Money in and money out over EVERY filtered row — the totals row is about
  // the list, not the page. Kept apart rather than netted: "800 in, 320 out"
  // is what someone reconciling a bank statement is checking against.
  const sumWhere = (sign: "gt" | "lt") => ({
    AND: [where, { amountDelta: { [sign]: 0 } }],
  });
  const [rows, total, sumIn, sumOut] = await Promise.all([
    prisma.accountTransaction.findMany({
      where,
      orderBy: [{ valueDate: dir }, { createdAt: dir }, { id: dir }],
      skip: offset(params),
      take: params.pageSize,
      include: txnInclude,
    }),
    prisma.accountTransaction.count({ where }),
    prisma.accountTransaction.aggregate({ where: sumWhere("gt"), ...WORTH_SUM }),
    prisma.accountTransaction.aggregate({ where: sumWhere("lt"), ...WORTH_SUM }),
  ]);

  const withBalance = await withRunningBalance(rows);
  const ids = withBalance.map((row) => row.id);
  const [documents, latest] = await Promise.all([
    countAttachmentsFor("AccountTransaction", ids),
    latestAttachmentFor("AccountTransaction", ids),
  ]);

  return {
    rows: withBalance.map((row) => ({
      ...row,
      documentCount: documents.get(row.id) ?? 0,
      latestDocumentId: latest.get(row.id) ?? null,
    })),
    total,
    totals: {
      in: sumIn._sum.amountDelta ?? ZERO,
      out: (sumOut._sum.amountDelta ?? ZERO).abs(),
      inMain: summedWorth(sumIn),
      outMain: summedWorth(sumOut),
    },
  };
}

/** The third parties that appear on an account's movements — the options of its party filter. */
export async function listAccountCounterparties(accountId: string) {
  await enforce("banking:read");
  return prisma.thirdParty.findMany({
    where: { bankTransactions: { some: { accountId } } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

// All cash-ledger rows a single domain doc generated (its payments/legs), for
// the history list on that doc's detail page. Keyed by the loose sourceType/
// sourceId link, oldest first so the sequence reads top-to-bottom.
export async function listSourceTransactions(sourceType: string, sourceId: string) {
  await enforce("banking:read");
  return prisma.accountTransaction.findMany({
    where: { sourceType, sourceId },
    orderBy: { createdAt: "asc" },
    include: txnInclude,
  });
}

/**
 * One party's most recent cash movements, newest first, for the party page:
 * its timeline, and "last payment" — the newest row whose sign matches the
 * party's side (money in from a customer, out to a vendor). The sign is the
 * direction, exactly as it is on a voucher.
 */
export async function listPartyCashMovements(partyId: string, take = 8) {
  await enforce("banking:read");
  return prisma.accountTransaction.findMany({
    where: { counterpartyId: partyId },
    orderBy: [{ valueDate: "desc" }, { createdAt: "desc" }],
    take,
    select: {
      id: true,
      ref: true,
      type: true,
      amountDelta: true,
      amountDeltaMain: true,
      valueDate: true,
      account: { select: { id: true, name: true, nameEn: true, currency: true } },
    },
  });
}

// ===========================================================================
// Transfers (cross-currency: explicit manual rate)
// ===========================================================================

const transferInclude = {
  fromAccount: { select: { id: true, ref: true, name: true, currency: true } },
  toAccount: { select: { id: true, ref: true, name: true, currency: true } },
  transactions: { select: { type: true, amountDeltaMain: true } },
} satisfies Prisma.AccountTransferInclude;

export type TransferRow = Prisma.AccountTransferGetPayload<{
  include: typeof transferInclude;
}>;

export async function listTransfers(
  params: ListParams & { dateFrom?: Date; dateTo?: Date },
) {
  await enforce("banking:read");
  const where: Prisma.AccountTransferWhereInput = {};
  if (params.dateFrom || params.dateTo) {
    where.valueDate = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { note: contains(t) },
    { fromAccount: { name: contains(t) } },
    { toAccount: { name: contains(t) } },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.AccountTransferOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await Promise.all([
    prisma.accountTransfer.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: transferInclude,
    }),
    prisma.accountTransfer.count({ where }),
  ]);
  return { rows, total };
}

/**
 * The value an exchange itself fixed. Giving 1,070 LYD for $146.58 makes those
 * dinars worth $146.58, whatever the rate list says that day. Null when
 * neither side is the main currency, or both are: the list decides.
 */
async function dealtRate(
  currency: Currency,
  amount: Prisma.Decimal,
  otherCurrency: Currency,
  otherAmount: Prisma.Decimal,
): Promise<Prisma.Decimal | null> {
  const main = await getMainCurrency();
  if (currency === main || otherCurrency !== main || amount.isZero()) return null;
  return otherAmount.div(amount).toDecimalPlaces(RATE_PLACES);
}

export async function createTransfer(input: TransferInput) {
  await enforce("banking:transfer");
  if (input.fromAccountId === input.toAccountId) {
    throw new BankError("SAME_ACCOUNT");
  }
  const user = await getCurrentUser();

  return prisma.$transaction(async (tx) => {
    // Sequential, not Promise.all: a single interactive transaction holds one
    // connection, so firing two queries concurrently on `tx` trips pg's
    // "client is already executing a query" deprecation (an error in pg@9).
    const from = await tx.bankAccount.findUnique({
      where: { id: input.fromAccountId },
      select: { currency: true },
    });
    const to = await tx.bankAccount.findUnique({
      where: { id: input.toAccountId },
      select: { currency: true },
    });
    if (!from || !to) throw new BankError("ACCOUNT_NOT_FOUND");

    // Both locked up front in one order, so a transfer each way at the same
    // moment waits its turn instead of each holding what the other needs.
    await tx.$queryRaw`
      SELECT 1 FROM "BankAccount" WHERE "id" IN (${input.fromAccountId}, ${input.toAccountId})
      ORDER BY "id" FOR UPDATE`;

    const fromAmount = dec(input.fromAmount);
    const sameCurrency = from.currency === to.currency;

    // Same currency → rate is 1 and amounts match. Different is an exchange:
    // both amounts are what the dealer's slip says, and the rate follows.
    let rate = dec(1);
    let toAmount = fromAmount;
    if (!sameCurrency) {
      if (input.toAmount) {
        toAmount = dec(input.toAmount);
        rate = toAmount.div(fromAmount).toDecimalPlaces(6);
      } else if (input.rate) {
        rate = dec(input.rate);
        toAmount = fromAmount.times(rate).toDecimalPlaces(2);
      } else {
        throw new BankError("RECEIVED_REQUIRED");
      }
    }

    const ref = await nextRef(tx, "transfer");
    const transfer = await tx.accountTransfer.create({
      data: {
        ref,
        fromAccountId: input.fromAccountId,
        toAccountId: input.toAccountId,
        fromAmount,
        toAmount,
        rate,
        valueDate: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    // OUT of source first, so an insufficient balance aborts before the IN.
    // Both legs carry the bank's reference: it is one movement, seen from
    // either account's statement.
    const out = await postTransaction(tx, {
      accountId: input.fromAccountId,
      type: "TRANSFER_OUT",
      amountDelta: fromAmount.negated(),
      transferId: transfer.id,
      sourceType: "TRANSFER",
      sourceId: transfer.id,
      valueDate: input.date ? new Date(input.date) : null,
      externalRef: input.externalRef ?? null,
      userId: user?.id ?? null,
      keepsWorth: sameCurrency,
      rateToMain: await dealtRate(from.currency, fromAmount, to.currency, toAmount),
    });
    const into = await postTransaction(tx, {
      accountId: input.toAccountId,
      type: "TRANSFER_IN",
      amountDelta: toAmount,
      transferId: transfer.id,
      sourceType: "TRANSFER",
      sourceId: transfer.id,
      valueDate: input.date ? new Date(input.date) : null,
      externalRef: input.externalRef ?? null,
      userId: user?.id ?? null,
      bookWorth: sameCurrency ? out.bookWorthDeltaMain?.negated() : null,
      rateToMain: await dealtRate(to.currency, toAmount, from.currency, fromAmount),
    });

    await postSource(tx, "BANK_TRANSFER", transfer.id, { createdById: user?.id ?? null });
    return { ...transfer, txnIds: [out.id, into.id] };
  });
}

const transferDetailInclude = {
  fromAccount: { select: { id: true, ref: true, name: true, currency: true } },
  toAccount: { select: { id: true, ref: true, name: true, currency: true } },
  reversalOf: { select: { id: true, ref: true } },
  reversedBy: { select: { id: true, ref: true } },
  transactions: { select: { type: true, amountDeltaMain: true, fxGainLossMain: true } },
} satisfies Prisma.AccountTransferInclude;

export type TransferDetail = Prisma.AccountTransferGetPayload<{
  include: typeof transferDetailInclude;
}>;

export async function getTransfer(id: string) {
  await enforce("banking:read");
  return prisma.accountTransfer.findUnique({
    where: { id },
    include: transferDetailInclude,
  });
}

// Undo a transfer by posting its mirror (original dest → original source, amounts
// swapped). Nothing is mutated or deleted — the reversal is itself a normal
// transfer, so the ledger stays append-only. postTransaction still guards each
// leg, so a reversal that would overdraw the (now source) account is rejected.
export async function reverseTransfer(id: string) {
  await enforce("banking:transfer");
  const user = await getCurrentUser();

  return prisma.$transaction(async (tx) => {
    const original = await tx.accountTransfer.findUnique({
      where: { id },
      select: {
        id: true,
        fromAccountId: true,
        toAccountId: true,
        fromAmount: true,
        toAmount: true,
        reversalOfId: true,
        reversedBy: { select: { id: true } },
        transactions: { select: { id: true, type: true } },
      },
    });
    if (!original) throw new BankError("TRANSFER_NOT_FOUND");
    if (original.reversedBy) throw new BankError("ALREADY_REVERSED");
    if (original.reversalOfId) throw new BankError("TRANSFER_IS_REVERSAL");

    // Realized rate of the mirror: newFrom (= orig.toAmount) * rate = newTo
    // (= orig.fromAmount). Same-currency amounts are equal, so this is 1.
    const rate = original.fromAmount.div(original.toAmount).toDecimalPlaces(8);
    const ref = await nextRef(tx, "transfer");
    const reversal = await tx.accountTransfer.create({
      data: {
        ref,
        fromAccountId: original.toAccountId,
        toAccountId: original.fromAccountId,
        fromAmount: original.toAmount,
        toAmount: original.fromAmount,
        rate,
        reversalOfId: original.id,
        userId: user?.id ?? null,
      },
    });

    const legOf = (type: "TRANSFER_OUT" | "TRANSFER_IN") =>
      original.transactions.find((r) => r.type === type)?.id ?? null;

    await tx.$queryRaw`
      SELECT 1 FROM "BankAccount" WHERE "id" IN (${original.fromAccountId}, ${original.toAccountId})
      ORDER BY "id" FOR UPDATE`;

    // OUT of the original destination first (blocked if it would overdraw).
    await postTransaction(tx, {
      accountId: original.toAccountId,
      type: "TRANSFER_OUT",
      amountDelta: original.toAmount.negated(),
      transferId: reversal.id,
      sourceType: "TRANSFER",
      sourceId: reversal.id,
      undoOfId: legOf("TRANSFER_IN"),
      userId: user?.id ?? null,
    });
    await postTransaction(tx, {
      accountId: original.fromAccountId,
      type: "TRANSFER_IN",
      amountDelta: original.fromAmount,
      transferId: reversal.id,
      sourceType: "TRANSFER",
      sourceId: reversal.id,
      undoOfId: legOf("TRANSFER_OUT"),
      userId: user?.id ?? null,
    });

    // 2c Decision 10: the original's entry is reversed; the reversal transfer posts nothing.
    await unpostSource(tx, "BANK_TRANSFER", original.id, {
      date: reversal.valueDate,
      reason: "Transfer reversed",
      createdById: user?.id ?? null,
    });
    return reversal;
  });
}

// ===========================================================================
// Expense categories
// ===========================================================================

export async function listExpenseCategories() {
  await enforce("banking:read");
  return prisma.expenseCategory.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { expenses: true } } },
  });
}

export async function createExpenseCategory(input: ExpenseCategoryInput) {
  await enforce("expenses:manage");
  return prisma.$transaction(async (tx) => {
    const category = await tx.expenseCategory.create({
      data: { name: input.name ?? "", nameEn: input.nameEn ?? null, note: input.note ?? null },
    });
    await expenseAccountId(tx, category.id);
    return category;
  });
}

export async function updateExpenseCategory(id: string, input: ExpenseCategoryInput) {
  await enforce("expenses:manage");
  return prisma.$transaction(async (tx) => {
    const category = await tx.expenseCategory.update({
      where: { id },
      data: { name: input.name ?? "", nameEn: input.nameEn ?? null, note: input.note ?? null },
    });
    await expenseAccountId(tx, id);
    await renameExpenseAccount(tx, id);
    return category;
  });
}

// ===========================================================================
// Expenses — cash (posts EXPENSE) or on credit (posts a PAYABLE آجل entry)
// ===========================================================================

const expenseInclude = {
  category: { select: { id: true, name: true, nameEn: true } },
  account: { select: { id: true, ref: true, name: true, currency: true } },
} satisfies Prisma.ExpenseInclude;

export type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>;

export async function listExpenses(
  params: ListParams & {
    categoryId?: string;
    status?: ("UNPAID" | "PARTIAL" | "PAID")[];
    dateFrom?: Date;
    dateTo?: Date;
    /** A chip on the list. Narrows on top of `status`. */
    view?: ExpenseView;
  },
) {
  await enforce("banking:read");
  const where: Prisma.ExpenseWhereInput = {};
  if (params.categoryId) where.categoryId = params.categoryId;
  if (params.status?.length) where.status = { in: params.status };
  if (params.view) Object.assign(where, expenseViewWhere(params.view));
  if (params.dateFrom || params.dateTo) {
    where.date = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { note: contains(t) },
    { category: { name: contains(t) } },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.ExpenseOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { date: "desc" };

  const [rows, total] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: expenseInclude,
    }),
    prisma.expense.count({ where }),
  ]);
  return { rows, total };
}

export const EXPENSE_VIEWS = ["unpaid", "paid"] as const;
export type ExpenseView = (typeof EXPENSE_VIEWS)[number];

/** The first instant of the month `now` falls in, on the company's clock and not the server's. */
async function monthStart(now: Date): Promise<Date> {
  const { timezone } = await getSettings();
  return periodStart(currentPeriod(now, timezone), timezone);
}

/** "Unpaid" is anything with money still to go out — part-paid included. */
function expenseViewWhere(view: ExpenseView): Prisma.ExpenseWhereInput {
  return view === "unpaid" ? { status: { in: ["UNPAID", "PARTIAL"] } } : { status: "PAID" };
}

/**
 * The expense list's headline: the chip counts, what has been spent since the
 * first of the month, and what is still to pay — the last two per currency,
 * since an expense is in its paying account's currency and those never sum.
 */
export async function getExpenseSummary(now = new Date()) {
  await enforce("banking:read");
  const from = await monthStart(now);
  const money = { currency: true, amount: true, paidAmount: true, rateToMain: true, amountMain: true } as const;
  const [unpaid, paid, month, open] = await Promise.all([
    prisma.expense.count({ where: expenseViewWhere("unpaid") }),
    prisma.expense.count({ where: expenseViewWhere("paid") }),
    prisma.expense.findMany({ where: { date: { gte: from } }, select: money }),
    prisma.expense.findMany({ where: expenseViewWhere("unpaid"), select: money }),
  ]);
  type Row = (typeof month)[number];
  // One main-currency total, with what it is made of per currency. The total is
  // null when one expense has no main value: leaving it out would understate.
  const totalOf = (rows: Row[], own: (r: Row) => Prisma.Decimal, worth: (r: Row) => Prisma.Decimal | null) => {
    const held = new Map<string, Prisma.Decimal>();
    let main: Prisma.Decimal | null = new Prisma.Decimal(0);
    for (const r of rows) {
      held.set(r.currency, (held.get(r.currency) ?? new Prisma.Decimal(0)).plus(own(r)));
      const w = worth(r);
      main = main && w ? main.plus(w) : null;
    }
    const lines = [...held].map(([currency, total]) => ({ currency, total }));
    return { main, lines: lines.sort((a, b) => a.currency.localeCompare(b.currency)) };
  };
  const left = (r: Row) => r.amount.minus(r.paidAmount);
  return {
    counts: { unpaid, paid } satisfies Record<ExpenseView, number>,
    spentThisMonth: totalOf(month, (r) => r.amount, (r) => r.amountMain),
    toPay: totalOf(open, left, (r) => worthAtDocument(left(r), r)),
  };
}

// Record a misc expense. Moves NO cash — it starts UNPAID against the chosen
// account, whose currency it inherits. Cash only leaves via payExpense.
export async function createExpense(input: ExpenseInput) {
  await enforce("expenses:manage");
  const user = await getCurrentUser();
  const amount = dec(input.amount);

  return prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { currency: true },
    });
    if (!account) throw new BankError("ACCOUNT_NOT_FOUND");

    // Frozen on the day the expense is RAISED, not the day it is paid — the
    // obligation is incurred now (paying it later is a separate event with its
    // own rate on the cash leg).
    const raisedOn = input.date ? new Date(input.date) : new Date();
    const { record: rateToMain } = await dealRates(tx, { currency: account.currency, accountCurrency: account.currency, rate: input.rate, date: raisedOn });

    const ref = await nextRef(tx, "expense");
    const created = await tx.expense.create({
      data: {
        ref,
        categoryId: input.categoryId,
        accountId: input.accountId,
        amount,
        paidAmount: ZERO,
        status: "UNPAID",
        currency: account.currency,
        rateToMain,
        amountMain: mainValue(amount, rateToMain),
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });
    await postSource(tx, "EXPENSE", created.id, { createdById: user?.id ?? null });
    return created;
  });
}

export async function getExpense(id: string) {
  await enforce("banking:read");
  return prisma.expense.findUnique({ where: { id }, include: expenseInclude });
}

// Edit an expense — only while UNPAID (once cash has moved the amount/account are
// locked). Currency re-derives from the (possibly changed) account.
export async function updateExpense(id: string, input: ExpenseInput) {
  await enforce("expenses:manage");
  return prisma.$transaction(async (tx) => {
    await lockRows(tx, "Expense", id);
    const expense = await tx.expense.findUnique({
      where: { id },
      select: { status: true, paidAmount: true, date: true },
    });
    if (!expense) throw new BankError("EXPENSE_NOT_FOUND");
    if (expense.status !== "UNPAID" || !expense.paidAmount.isZero()) {
      throw new BankError("EXPENSE_HAS_PAYMENTS");
    }
    // A new date in a closed month is refused, like a new expense dated there.
    if (input.date) await refuseDateIntoClosedMonth(tx, expense.date, new Date(input.date));
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { currency: true },
    });
    if (!account) throw new BankError("ACCOUNT_NOT_FOUND");

    // Amount, currency or date may all change, so the frozen rate and values
    // are taken again for the expense as it now stands.
    const amount = dec(input.amount);
    const raisedOn = input.date ? new Date(input.date) : expense.date;
    const { record: rateToMain } = await dealRates(tx, { currency: account.currency, accountCurrency: account.currency, rate: input.rate, date: raisedOn });

    const updated = await tx.expense.update({
      where: { id },
      data: {
        categoryId: input.categoryId,
        accountId: input.accountId,
        amount,
        currency: account.currency,
        rateToMain,
        amountMain: mainValue(amount, rateToMain),
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
      },
    });
    // The reversal is dated the old expense's date, so the old month loses it.
    await repostSource(tx, "EXPENSE", id, {
      date: expense.date,
      reason: "Expense edited",
      createdById: (await getCurrentUser())?.id ?? null,
    });
    return updated;
  });
}

// Pay (part of) an expense. Posts one EXPENSE cash transaction and advances
// paidAmount/status. `amount` is in the expense's currency; the one `rate`
// (lib/deal-rate.ts) converts the cash leg and says what it was worth.
// Partial pay may be called repeatedly, from different accounts/currencies.
export async function payExpense(id: string, input: ExpensePaymentInput) {
  await enforce("expenses:manage");
  const user = await getCurrentUser();
  const amount = dec(input.amount);

  return prisma.$transaction(async (tx) => {
    await lockRows(tx, "Expense", id);
    const expense = await tx.expense.findUnique({ where: { id } });
    if (!expense) throw new BankError("EXPENSE_NOT_FOUND");

    const remaining = expense.amount.minus(expense.paidAmount);
    if (amount.greaterThan(remaining)) throw new BankError("OVER_PAYMENT");

    // Pay from the expense's account, or an override the caller supplies.
    const accountId = input.accountId ?? expense.accountId;
    if (!accountId) throw new BankError("ACCOUNT_NOT_FOUND");
    const account = await tx.bankAccount.findUnique({
      where: { id: accountId },
      select: { currency: true },
    });
    if (!account) throw new BankError("ACCOUNT_NOT_FOUND");

    // `amount` settles the expense in its own currency; the cash leaves in the
    // account's, at the one rate typed.
    const deal = await dealRates(tx, {
      currency: expense.currency,
      accountCurrency: account.currency,
      rate: input.rate,
      date: input.date ? new Date(input.date) : new Date(),
    });

    const cashTxn = await postTransaction(tx, {
      accountId,
      type: "EXPENSE",
      amountDelta: deal.inAccount(amount).negated(),
      rateToMain: deal.cash,
      sourceType: "EXPENSE",
      sourceId: expense.id,
      valueDate: input.date ? new Date(input.date) : null,
      // What the user typed wins. Failing that, cross-currency captures the
      // settled amount + rate (no structured store for expense payments) and
      // same-currency falls back to the expense's own note.
      description:
        input.note ??
        (deal.crosses
          ? `${amount.toString()} ${expense.currency} @ ${deal.toAccount.toDecimalPlaces(6).toString()}`
          : expense.note ?? null),
      externalRef: input.externalRef ?? null,
      userId: user?.id ?? null,
      settledAmount: amount,
      settledRate: deal.toAccount,
    });

    const paidAmount = expense.paidAmount.plus(amount);
    // `accountId` on the expense stays the intended account (set at creation);
    // the account each payment actually used lives in the ledger history.
    const updated = await tx.expense.update({
      where: { id: expense.id },
      data: {
        paidAmount,
        status: paidAmount.greaterThanOrEqualTo(expense.amount) ? "PAID" : "PARTIAL",
      },
    });
    await postSource(tx, "EXPENSE_PAYMENT", cashTxn.id, { createdById: user?.id ?? null });
    return { ...updated, cashTxnId: cashTxn.id };
  });
}

// Delete an expense — only while UNPAID, since any payment has already moved
// cash that a delete can't silently unwind. The check + delete run in one
// transaction so a concurrent payExpense can't slip between them.
export async function deleteExpense(id: string) {
  await enforce("expenses:manage");
  const { deleted, orphaned } = await prisma.$transaction(async (tx) => {
    await lockRows(tx, "Expense", id);
    const expense = await tx.expense.findUnique({
      where: { id },
      select: { status: true, paidAmount: true, date: true },
    });
    if (!expense) throw new BankError("EXPENSE_NOT_FOUND");
    if (expense.status !== "UNPAID" || !expense.paidAmount.isZero()) {
      throw new BankError("EXPENSE_HAS_PAYMENTS");
    }
    await unpostSource(tx, "EXPENSE", id, {
      date: expense.date,
      reason: "Expense deleted",
      createdById: (await getCurrentUser())?.id ?? null,
    });
    // (entityType, entityId) is not a foreign key, so nothing cascades: without
    // this the receipt stapled to a deleted expense survives as a row nothing
    // can reach and bytes nothing references (§6.3.3). Rows go inside the
    // transaction, bytes after it commits — a row pointing at a missing file is
    // a permanently broken download, while an unreferenced file is harmless.
    const orphaned = await deleteAttachmentsFor(tx, "Expense", id);
    const deleted = await tx.expense.delete({ where: { id } });
    return { deleted, orphaned };
  });
  await removeStoredFiles(orphaned);
  return deleted;
}

// ===========================================================================
// Payroll — employees, salary advances (سلفة), and period payslips
// ===========================================================================

// Move an employee's denormalized advance balance (الباقي من السلف). Floors at
// zero — you can't repay/deduct more than is outstanding.
async function moveAdvance(
  tx: Prisma.TransactionClient,
  employeeId: string,
  delta: Prisma.Decimal,
) {
  await lockRows(tx, "Employee", employeeId);
  const employee = await tx.employee.findUnique({
    where: { id: employeeId },
    select: { advanceOutstanding: true },
  });
  if (!employee) throw new BankError("EMPLOYEE_NOT_FOUND");
  const next = employee.advanceOutstanding.plus(delta);
  if (next.lessThan(0)) throw new BankError("OVER_DEDUCTION");
  await tx.employee.update({
    where: { id: employeeId },
    data: { advanceOutstanding: next },
  });
}

// --- Employees --------------------------------------------------------------

const employeeInclude = {
  user: { select: { id: true, name: true, email: true, imagePath: true } },
} satisfies Prisma.EmployeeInclude;

export type EmployeeRow = Prisma.EmployeeGetPayload<{ include: typeof employeeInclude }>;

export type EmployeeStatusFilter = "active" | "archived";
export type ListEmployeesParams = ListParams & { status?: EmployeeStatusFilter };

export async function listEmployees(params: ListEmployeesParams) {
  await enforce("banking:read");
  const where: Prisma.EmployeeWhereInput = {
    status: params.status === "archived" ? "ARCHIVED" : "ACTIVE",
  };
  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { nameEn: contains(t) },
    { ref: contains(t) },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.EmployeeOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { name: "asc" };

  const [rows, total] = await Promise.all([
    prisma.employee.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: employeeInclude,
    }),
    prisma.employee.count({ where }),
  ]);
  return { rows, total };
}

export async function getEmployee(id: string) {
  await enforce("banking:read");
  return prisma.employee.findUnique({ where: { id }, include: employeeInclude });
}

export async function listEmployeeOptions() {
  await enforce("banking:read");
  return prisma.employee.findMany({
    where: { status: "ACTIVE" },
    orderBy: { name: "asc" },
    select: { id: true, ref: true, name: true, currency: true },
  });
}

// Users not yet linked to an employee (plus the one currently linked, so the
// edit form can keep showing it).
export async function listUnlinkedUserOptions(currentUserId?: string | null) {
  await enforce("banking:read");
  return prisma.user.findMany({
    where: {
      disabled: false,
      OR: [{ employee: { is: null } }, ...(currentUserId ? [{ id: currentUserId }] : [])],
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true },
  });
}

export async function peekNextEmployeeRef(): Promise<string> {
  await enforce("salaries:manage");
  return peekRef("employee");
}

function toEmployeeData(input: EmployeeInput) {
  return {
    name: input.name ?? "",
    nameEn: input.nameEn ?? null,
    userId: input.userId ?? null,
    baseSalary: dec(input.baseSalary),
    currency: input.currency,
    status: (input.status ?? "ACTIVE") as EmployeeStatus,
    note: input.note ?? null,
  };
}

export async function createEmployee(input: EmployeeInput) {
  await enforce("salaries:manage");
  return prisma.$transaction(async (tx) => {
    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "employee");
    return tx.employee.create({ data: { ref, ...toEmployeeData(input) } });
  });
}

export async function updateEmployee(id: string, input: EmployeeInput) {
  await enforce("salaries:manage");
  return prisma.employee.update({
    where: { id },
    data: {
      ...(input.ref?.trim() ? { ref: input.ref.trim() } : {}),
      ...toEmployeeData(input),
    },
  });
}

export async function archiveEmployee(id: string) {
  await enforce("salaries:manage");
  return prisma.employee.update({ where: { id }, data: { status: "ARCHIVED" } });
}

export async function restoreEmployee(id: string) {
  await enforce("salaries:manage");
  return prisma.employee.update({ where: { id }, data: { status: "ACTIVE" } });
}

// --- Salary advances (سلفة) + cash repayments -------------------------------

const advanceInclude = {
  employee: { select: { id: true, ref: true, name: true } },
  account: { select: { id: true, ref: true, name: true } },
} satisfies Prisma.SalaryAdvanceInclude;

export type AdvanceRow = Prisma.SalaryAdvanceGetPayload<{ include: typeof advanceInclude }>;

export async function listAdvances(params: ListParams & { employeeId?: string }) {
  await enforce("banking:read");
  const where: Prisma.SalaryAdvanceWhereInput = {};
  if (params.employeeId) where.employeeId = params.employeeId;
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { note: contains(t) },
    { employee: { name: contains(t) } },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.SalaryAdvanceOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { date: "desc" };

  const [rows, total] = await Promise.all([
    prisma.salaryAdvance.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: advanceInclude,
    }),
    prisma.salaryAdvance.count({ where }),
  ]);
  return { rows, total };
}

// Give a cash advance: cash OUT of the account, advanceOutstanding UP.
export async function createAdvance(input: AdvanceInput) {
  await enforce("salaries:manage");
  const user = await getCurrentUser();
  const amount = dec(input.amount);

  return prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({
      where: { id: input.employeeId },
      select: { currency: true, name: true },
    });
    if (!employee) throw new BankError("EMPLOYEE_NOT_FOUND");
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { currency: true },
    });
    if (!account) throw new BankError("ACCOUNT_NOT_FOUND");

    const advanceDate = input.date ? new Date(input.date) : new Date();
    const deal = await dealRates(tx, {
      currency: employee.currency,
      accountCurrency: account.currency,
      rate: input.rate,
      date: advanceDate,
    });

    const ref = await nextRef(tx, "salary-advance");
    const advance = await tx.salaryAdvance.create({
      data: {
        ref,
        employeeId: input.employeeId,
        amount,
        currency: employee.currency,
        rateToMain: deal.record,
        amountMain: mainValue(amount, deal.record),
        accountId: input.accountId,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    const cash = await postTransaction(tx, {
      accountId: input.accountId,
      type: "ADVANCE_OUT",
      amountDelta: deal.inAccount(amount).negated(),
      rateToMain: deal.cash,
      sourceType: "ADVANCE",
      sourceId: advance.id,
      valueDate: input.date ? new Date(input.date) : null,
      description: input.note ?? employee.name,
      externalRef: input.externalRef ?? null,
      userId: user?.id ?? null,
    });
    await moveAdvance(tx, input.employeeId, amount);
    await postSource(tx, "SALARY_ADVANCE", advance.id, { createdById: user?.id ?? null });
    return { ...advance, cashTxnId: cash.id };
  });
}

// Repay an advance directly in cash: cash IN, advanceOutstanding DOWN.
export async function createAdvanceRepayment(input: AdvanceRepaymentInput) {
  await enforce("salaries:manage");
  const user = await getCurrentUser();
  const amount = dec(input.amount);

  return prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({
      where: { id: input.employeeId },
      select: { currency: true, advanceOutstanding: true, name: true },
    });
    if (!employee) throw new BankError("EMPLOYEE_NOT_FOUND");
    if (amount.greaterThan(employee.advanceOutstanding)) throw new BankError("OVER_DEDUCTION");
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { currency: true },
    });
    if (!account) throw new BankError("ACCOUNT_NOT_FOUND");

    const repaymentDate = input.date ? new Date(input.date) : new Date();
    const deal = await dealRates(tx, {
      currency: employee.currency,
      accountCurrency: account.currency,
      rate: input.rate,
      date: repaymentDate,
    });

    const ref = await nextRef(tx, "advance-repayment");
    const repayment = await tx.advanceRepayment.create({
      data: {
        ref,
        employeeId: input.employeeId,
        amount,
        currency: employee.currency,
        rateToMain: deal.record,
        amountMain: mainValue(amount, deal.record),
        accountId: input.accountId,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    const cash = await postTransaction(tx, {
      accountId: input.accountId,
      type: "ADVANCE_IN",
      amountDelta: deal.inAccount(amount),
      rateToMain: deal.cash,
      sourceType: "ADVANCE_REPAYMENT",
      sourceId: repayment.id,
      valueDate: input.date ? new Date(input.date) : null,
      description: input.note ?? employee.name,
      externalRef: input.externalRef ?? null,
      userId: user?.id ?? null,
    });
    await moveAdvance(tx, input.employeeId, amount.negated());
    await postSource(tx, "ADVANCE_REPAYMENT", repayment.id, { createdById: user?.id ?? null });
    return { ...repayment, cashTxnId: cash.id };
  });
}

// --- Payslips ---------------------------------------------------------------

const payslipInclude = {
  employee: { select: { id: true, ref: true, name: true } },
} satisfies Prisma.PayslipInclude;

export type PayslipRow = Prisma.PayslipGetPayload<{ include: typeof payslipInclude }>;

export async function listPayslips(
  params: ListParams & { employeeId?: string; status?: "UNPAID" | "PARTIAL" | "PAID" },
) {
  await enforce("banking:read");
  const where: Prisma.PayslipWhereInput = {};
  if (params.employeeId) where.employeeId = params.employeeId;
  if (params.status) where.status = params.status;
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { period: contains(t) },
    { employee: { name: contains(t) } },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.PayslipOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await Promise.all([
    prisma.payslip.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: payslipInclude,
    }),
    prisma.payslip.count({ where }),
  ]);
  return { rows, total };
}

const salaryPaymentInclude = {
  account: { select: { id: true, ref: true, name: true } },
} satisfies Prisma.SalaryPaymentInclude;

export type SalaryPaymentRow = Prisma.SalaryPaymentGetPayload<{
  include: typeof salaryPaymentInclude;
}>;

// اجمالي السلف — lifetime total of advances given to an employee.
export async function getEmployeeAdvanceTotal(employeeId: string): Promise<Prisma.Decimal> {
  await enforce("banking:read");
  const agg = await prisma.salaryAdvance.aggregate({
    where: { employeeId },
    _sum: { amount: true },
  });
  return agg._sum.amount ?? ZERO;
}

export async function getPayslip(id: string) {
  await enforce("banking:read");
  return prisma.payslip.findUnique({
    where: { id },
    include: {
      employee: { select: { id: true, ref: true, name: true, advanceOutstanding: true } },
      payments: { orderBy: { date: "desc" }, include: salaryPaymentInclude },
    },
  });
}

// Open a period's payslip. gross defaults to the employee's current baseSalary.
export async function createPayslip(input: PayslipInput) {
  await enforce("salaries:manage");
  return prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({
      where: { id: input.employeeId },
      select: { currency: true, baseSalary: true },
    });
    if (!employee) throw new BankError("EMPLOYEE_NOT_FOUND");

    const existing = await tx.payslip.findUnique({
      where: { employeeId_period: { employeeId: input.employeeId, period: input.period } },
      select: { id: true },
    });
    if (existing) throw new BankError("PAYSLIP_EXISTS");

    const gross = input.grossSalary ? dec(input.grossSalary) : employee.baseSalary;
    const issuedAt = new Date();
    const { record: rateToMain } = await dealRates(tx, { currency: employee.currency, accountCurrency: employee.currency, rate: input.rate, date: issuedAt });

    const ref = await nextRef(tx, "payslip");
    const payslip = await tx.payslip.create({
      data: {
        ref,
        employeeId: input.employeeId,
        period: input.period,
        currency: employee.currency,
        grossSalary: gross,
        rateToMain,
        grossSalaryMain: mainValue(gross, rateToMain),
        note: input.note ?? null,
      },
    });
    await postSource(tx, "PAYSLIP", payslip.id);
    return payslip;
  });
}

// Pay (part of) a payslip: net cash out + an advance deduction (non-cash). The
// two together settle the gross salary; the deduction also shrinks the advance.
export async function paySalary(payslipId: string, input: SalaryPaymentInput) {
  await enforce("salaries:manage");
  const user = await getCurrentUser();
  const amount = dec(input.amount ?? "0");
  const deduction = dec(input.advanceDeduction ?? "0");

  return prisma.$transaction(async (tx) => {
    await lockRows(tx, "Payslip", payslipId);
    const payslip = await tx.payslip.findUnique({
      where: { id: payslipId },
      include: { employee: { select: { advanceOutstanding: true, name: true } } },
    });
    if (!payslip) throw new BankError("PAYSLIP_NOT_FOUND");

    const total = amount.plus(deduction);
    if (total.lessThanOrEqualTo(0)) throw new BankError("NOTHING_TO_PAY");

    const remaining = payslip.grossSalary.minus(payslip.paidAmount).minus(payslip.advanceDeducted);
    if (total.greaterThan(remaining)) throw new BankError("OVER_PAYMENT");
    if (deduction.greaterThan(payslip.employee.advanceOutstanding)) {
      throw new BankError("OVER_DEDUCTION");
    }

    // Cash leg only for the net amount (a deduction-only payment moves no cash).
    let accountId: string | null = null;
    let accountCurrency = payslip.currency;
    if (amount.greaterThan(0)) {
      if (!input.accountId) throw new BankError("ACCOUNT_NOT_FOUND");
      const account = await tx.bankAccount.findUnique({
        where: { id: input.accountId },
        select: { currency: true },
      });
      if (!account) throw new BankError("ACCOUNT_NOT_FOUND");
      accountCurrency = account.currency;
      accountId = input.accountId;
    }

    const paymentDate = input.date ? new Date(input.date) : new Date();
    const deal = await dealRates(tx, { currency: payslip.currency, accountCurrency, rate: input.rate, date: paymentDate });

    const ref = await nextRef(tx, "salary-payment");
    const payment = await tx.salaryPayment.create({
      data: {
        ref,
        payslipId,
        amount,
        advanceDeduction: deduction,
        accountId,
        currency: payslip.currency,
        rateToMain: deal.record,
        amountMain: mainValue(amount, deal.record),
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    let cashTxnId: string | null = null;
    if (accountId) {
      const cash = await postTransaction(tx, {
        accountId,
        type: "SALARY",
        amountDelta: deal.inAccount(amount).negated(),
        rateToMain: deal.cash,
        sourceType: "SALARY",
        sourceId: payment.id,
        valueDate: input.date ? new Date(input.date) : null,
        description: input.note ?? payslip.employee.name,
        externalRef: input.externalRef ?? null,
        userId: user?.id ?? null,
      });
      cashTxnId = cash.id;
    }
    if (deduction.greaterThan(0)) {
      await moveAdvance(tx, payslip.employeeId, deduction.negated());
    }

    const paidAmount = payslip.paidAmount.plus(amount);
    const advanceDeducted = payslip.advanceDeducted.plus(deduction);
    const settled = paidAmount.plus(advanceDeducted).greaterThanOrEqualTo(payslip.grossSalary);
    await tx.payslip.update({
      where: { id: payslipId },
      data: { paidAmount, advanceDeducted, status: settled ? "PAID" : "PARTIAL" },
    });
    await postSource(tx, "SALARY_PAYMENT", payment.id, { createdById: user?.id ?? null });
    return { ...payment, cashTxnId };
  });
}

// ===========================================================================
// Loans — running balance; disbursement (optional cash) + repayments
// ===========================================================================

const loanInclude = {
  counterparty: { select: { id: true, code: true, name: true } },
  account: { select: { id: true, ref: true, name: true } },
} satisfies Prisma.LoanInclude;

export type LoanRow = Prisma.LoanGetPayload<{ include: typeof loanInclude }>;

export async function listLoans(
  params: ListParams & {
    direction?: CreditDirection;
    status?: ("OPEN" | "SETTLED" | "REVERSED")[];
    dateFrom?: Date;
    dateTo?: Date;
  },
) {
  await enforce("banking:read");
  const where: Prisma.LoanWhereInput = {};
  if (params.direction) where.direction = params.direction;
  if (params.status?.length) where.status = { in: params.status };
  if (params.dateFrom || params.dateTo) {
    where.date = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { counterparty: { name: contains(t) } },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.LoanOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await Promise.all([
    prisma.loan.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: loanInclude,
    }),
    prisma.loan.count({ where }),
  ]);
  return { rows, total };
}

export async function getLoan(id: string) {
  await enforce("banking:read");
  return prisma.loan.findUnique({ where: { id }, include: loanInclude });
}

// Establish a loan. Direction RECEIVABLE = I lent (cash leaves); PAYABLE = I
// borrowed (cash arrives). A cash leg is optional (pure credit → no cash). When
// present, the account's currency must match the loan's.
export async function createLoan(input: LoanInput) {
  await enforce("loans:manage");
  const user = await getCurrentUser();
  const principal = dec(input.principal);
  const lent = input.direction === "RECEIVABLE";

  return prisma.$transaction(async (tx) => {
    if (input.accountId) {
      const account = await tx.bankAccount.findUnique({
        where: { id: input.accountId },
        select: { currency: true },
      });
      if (!account) throw new BankError("ACCOUNT_NOT_FOUND");
      if (account.currency !== input.currency) throw new BankError("CURRENCY_MISMATCH");
    }

    const loanDate = input.date ? new Date(input.date) : new Date();
    // The loan is in the currency of the money that moved, so one set of rates.
    const { record: rateToMain } = await dealRates(tx, { currency: input.currency, accountCurrency: input.currency, rate: input.rate, date: loanDate });

    const ref = await nextRef(tx, "loan");
    const loan = await tx.loan.create({
      data: {
        ref,
        counterpartyId: input.counterpartyId,
        direction: input.direction,
        currency: input.currency,
        principal,
        outstanding: principal,
        rateToMain,
        principalMain: mainValue(principal, rateToMain),
        accountId: input.accountId ?? null,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    // Cash leg (optional): lent → money out; borrowed → money in.
    let cashTxnId: string | null = null;
    if (input.accountId) {
      const txn = await postTransaction(tx, {
        accountId: input.accountId,
        type: lent ? "LOAN_OUT" : "LOAN_IN",
        amountDelta: lent ? principal.negated() : principal,
        rateToMain,
        counterpartyId: input.counterpartyId,
        sourceType: "LOAN",
        sourceId: loan.id,
        valueDate: input.date ? new Date(input.date) : null,
        userId: user?.id ?? null,
      });
      cashTxnId = txn.id;
    }

    // آجل leg: the principal becomes an obligation in the loan's direction.
    await postCreditEntry(tx, {
      counterpartyId: input.counterpartyId,
      currency: input.currency,
      direction: input.direction,
      type: "LOAN_GIVEN",
      amountDelta: principal,
      rateToMain,
      cashTxnId,
      sourceType: "LOAN",
      sourceId: loan.id,
      valueDate: input.date ? new Date(input.date) : null,
      description: input.note ?? null,
      userId: user?.id ?? null,
    });

    await postSource(tx, "LOAN", loan.id, { createdById: user?.id ?? null });
    return loan;
  });
}

// Repay against a loan. Moves cash the opposite way of the disbursement and
// shrinks the obligation. Settles the loan when its balance reaches zero.
export async function repayLoan(loanId: string, input: LoanRepaymentInput) {
  await enforce("loans:manage");
  const user = await getCurrentUser();
  const amount = dec(input.amount);

  return prisma.$transaction(async (tx) => {
    await lockRows(tx, "Loan", loanId);
    const loan = await tx.loan.findUnique({ where: { id: loanId } });
    if (!loan) throw new BankError("LOAN_NOT_FOUND");
    if (loan.status !== "OPEN") throw new BankError("LOAN_SETTLED");

    // Per-loan check: can't repay more than THIS loan's remaining balance.
    if (amount.greaterThan(loan.outstanding)) throw new BankError("OVER_SETTLEMENT");

    const lent = loan.direction === "RECEIVABLE";

    // Cash leg: lent → repayment comes IN; borrowed → I pay OUT.
    let cashTxnId: string | null = null;
    let worth: Prisma.Decimal | null = null;
    if (input.accountId) {
      const account = await tx.bankAccount.findUnique({
        where: { id: input.accountId },
        select: { currency: true },
      });
      if (!account) throw new BankError("ACCOUNT_NOT_FOUND");
      const deal = await dealRates(tx, {
        currency: loan.currency,
        accountCurrency: account.currency,
        rate: input.rate,
        date: input.date ? new Date(input.date) : new Date(),
      });
      worth = deal.record;
      const cash = deal.inAccount(amount);

      const txn = await postTransaction(tx, {
        accountId: input.accountId,
        type: lent ? "LOAN_IN" : "LOAN_OUT",
        amountDelta: lent ? cash : cash.negated(),
        rateToMain: deal.cash,
        counterpartyId: loan.counterpartyId,
        sourceType: "LOAN",
        sourceId: loan.id,
        valueDate: input.date ? new Date(input.date) : null,
        description: input.note ?? null,
        externalRef: input.externalRef ?? null,
        userId: user?.id ?? null,
      });
      cashTxnId = txn.id;
    }

    // آجل leg: reduce the party-level obligation.
    const entry = await postCreditEntry(tx, {
      counterpartyId: loan.counterpartyId,
      currency: loan.currency,
      direction: loan.direction,
      type: "LOAN_REPAID",
      amountDelta: amount.negated(),
      rateToMain: worth,
      cashTxnId,
      sourceType: "LOAN",
      sourceId: loan.id,
      valueDate: input.date ? new Date(input.date) : null,
      description: input.note ?? null,
      userId: user?.id ?? null,
    });

    // Reduce this loan's own remaining and settle it when fully repaid.
    const outstanding = loan.outstanding.minus(amount);
    await tx.loan.update({
      where: { id: loan.id },
      data: {
        outstanding,
        status: outstanding.isZero() ? "SETTLED" : "OPEN",
      },
    });
    await postSource(tx, "LOAN_REPAYMENT", entry.id, { createdById: user?.id ?? null });
    return entry;
  });
}

// Void a mistaken loan: undo its disbursement with compensating entries and mark
// it REVERSED. Only a loan with NO repayments (outstanding still == principal)
// can be voided — once repayments exist, settle it normally instead. The ledger
// stays append-only: the disbursement rows remain; the reversal adds mirrors.
export async function reverseLoan(loanId: string) {
  await enforce("loans:manage");
  const user = await getCurrentUser();

  return prisma.$transaction(async (tx) => {
    await lockRows(tx, "Loan", loanId);
    const loan = await tx.loan.findUnique({ where: { id: loanId } });
    if (!loan) throw new BankError("LOAN_NOT_FOUND");
    if (loan.status !== "OPEN") throw new BankError("LOAN_SETTLED");
    if (!loan.outstanding.equals(loan.principal)) {
      throw new BankError("LOAN_HAS_REPAYMENTS");
    }

    const lent = loan.direction === "RECEIVABLE";

    // Reverse the cash leg if the disbursement moved cash: money flows opposite
    // to the original (lent → comes back IN; borrowed → goes back OUT). A borrowed
    // reversal may be blocked by postTransaction if the funds were already spent.
    let cashTxnId: string | null = null;
    if (loan.accountId) {
      const paidOut = await tx.accountTransaction.findFirst({
        where: { sourceType: "LOAN", sourceId: loan.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true },
      });
      const txn = await postTransaction(tx, {
        accountId: loan.accountId,
        type: lent ? "LOAN_IN" : "LOAN_OUT",
        amountDelta: lent ? loan.principal : loan.principal.negated(),
        counterpartyId: loan.counterpartyId,
        sourceType: "LOAN",
        sourceId: loan.id,
        description: "Reversal",
        undoOfId: paidOut?.id ?? null,
        userId: user?.id ?? null,
      });
      cashTxnId = txn.id;
    }

    // Reverse the credit leg: bring the obligation back down by the principal.
    const reversalEntry = await postCreditEntry(tx, {
      counterpartyId: loan.counterpartyId,
      currency: loan.currency,
      direction: loan.direction,
      type: "ADJUSTMENT",
      amountDelta: loan.principal.negated(),
      cashTxnId,
      sourceType: "LOAN",
      sourceId: loan.id,
      description: "Reversal",
      userId: user?.id ?? null,
    });
    await unpostSource(tx, "LOAN", loan.id, {
      date: reversalEntry.valueDate,
      reason: "Loan reversed",
      createdById: user?.id ?? null,
    });

    return tx.loan.update({
      where: { id: loan.id },
      data: { outstanding: ZERO, status: "REVERSED" },
    });
  });
}

// ===========================================================================
// الآجل / credit ledger (reads)
// ===========================================================================

const creditBalanceInclude = {
  counterparty: { select: { id: true, code: true, name: true } },
} satisfies Prisma.CreditBalanceInclude;

export type CreditBalanceRow = Prisma.CreditBalanceGetPayload<{
  include: typeof creditBalanceInclude;
}>;

// The آجل overview: outstanding obligations, non-zero first. Optionally scoped
// to one counterparty.
export async function listCreditBalances(
  params: ListParams & {
    counterpartyId?: string;
    direction?: CreditDirection[];
    currency?: Currency[];
    /** Hide balances that have been settled down to zero. */
    outstanding?: boolean;
  },
) {
  await enforce("banking:read");
  const where: Prisma.CreditBalanceWhereInput = {};
  if (params.counterpartyId) where.counterpartyId = params.counterpartyId;
  if (params.direction?.length) where.direction = { in: params.direction };
  if (params.currency?.length) where.currency = { in: params.currency };
  // A paid-off obligation keeps its row (the unique key is per counterparty,
  // currency and direction), so "outstanding" is a non-zero balance rather than
  // the presence of a row.
  if (params.outstanding) where.balance = { not: 0 };
  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { code: contains(t) },
  ]);
  if (search) where.counterparty = search;
  const [rows, total] = await Promise.all([
    prisma.creditBalance.findMany({
      where,
      orderBy: [{ balance: "desc" }, { updatedAt: "desc" }],
      skip: offset(params),
      take: params.pageSize,
      include: creditBalanceInclude,
    }),
    prisma.creditBalance.count({ where }),
  ]);
  return { rows, total };
}

const creditEntryInclude = {
  counterparty: { select: { id: true, code: true, name: true } },
} satisfies Prisma.CreditEntryInclude;

export type CreditEntryRow = Prisma.CreditEntryGetPayload<{
  include: typeof creditEntryInclude;
}>;

// The per-account الآجل tab: credit-ledger entries whose settling cash movement
// ran through THIS account. The obligations themselves stay counterparty-scoped
// (listCreditBalances); this is the account's view of what it settled.
export async function listAccountCreditSettlements(
  params: ListParams & { accountId: string },
) {
  await enforce("banking:read");
  const where: Prisma.CreditEntryWhereInput = {
    cashTxn: { accountId: params.accountId },
  };
  const [rows, total] = await Promise.all([
    prisma.creditEntry.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset(params),
      take: params.pageSize,
      include: creditEntryInclude,
    }),
    prisma.creditEntry.count({ where }),
  ]);
  return { rows, total };
}

// ===========================================================================
// ---------------------------------------------------------------------------
// Dashboard aggregates. Cheap grouped sums for the overview page. Money never
// crosses currency, so every figure is returned per-currency, never totalled.
// ---------------------------------------------------------------------------

/** Cash on hand across all ACTIVE accounts, grouped by currency. */
export async function sumCashByCurrency() {
  await enforce("banking:read");
  const rows = await prisma.bankAccount.groupBy({
    by: ["currency"],
    where: { status: "ACTIVE" },
    _sum: { balance: true },
  });
  return rows
    .map((r) => ({
      currency: r.currency,
      total: r._sum.balance ?? new Prisma.Decimal(0),
    }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * Accounts that have fallen to or below their soft alert threshold
 * (الحد الادنى المحدد, `minThreshold`).
 *
 * That column has existed since the banking rework and drove a badge on one
 * list page, which is a badge nobody sees until they go looking. A till that is
 * about to be unable to make change is a thing you want to be TOLD, so it
 * belongs on the landing page.
 *
 * `minAllowed` — the hard floor `postTransaction` refuses to cross — is
 * deliberately not what this reads: an account sitting exactly on its hard
 * floor is already blocked, which is a different (and louder) problem than one
 * drifting toward it.
 */
export async function listAccountsBelowThreshold(take = 6) {
  await enforce("banking:read");
  const rows = await prisma.bankAccount.findMany({
    where: { status: "ACTIVE", minThreshold: { not: null } },
    select: {
      id: true,
      ref: true,
      name: true,
      nameEn: true,
      currency: true,
      balance: true,
      minThreshold: true,
      color: true,
    },
  });
  // The comparison is column-to-column, which Prisma cannot express in a
  // `where` on this schema, so it is done here. The table is tens of rows: an
  // account list is bounded by how many tills a company has.
  return rows
    .filter((r) => r.minThreshold !== null && r.balance.lte(r.minThreshold))
    .sort((a, b) => a.balance.minus(a.minThreshold!).comparedTo(b.balance.minus(b.minThreshold!)))
    .slice(0, take)
    .map((r) => ({
      id: r.id,
      ref: r.ref,
      name: r.name,
      nameEn: r.nameEn,
      currency: r.currency,
      color: r.color,
      balance: decimalToString(r.balance),
      threshold: decimalToString(r.minThreshold!),
    }));
}

/**
 * Cash in and cash out so far this month, in the main currency.
 *
 * The one FLOW figure on the dashboard, and it plays by the opposite rule to
 * every other money card there (spec §3.5.9): a position — what is in the till
 * — is stated per currency because that is what the bank will hand over, but a
 * flow is a measurement over a period and is summed off the frozen
 * `amountDeltaMain` column, which is what that column exists for. Adding up
 * `amountDelta` across currencies would be arithmetic on incompatible units.
 *
 * Transfers between our own accounts are excluded: money moving from the safe
 * to the till is not income and not expenditure, and counting both legs would
 * inflate each side by the same amount and make the net look honest.
 *
 * Opening balances and adjustments are excluded for a different reason: they are
 * assertions, not events. See spec §4.7.
 *
 * Each row lands on the side its own sign says. Classifying a per-TYPE sum
 * instead is wrong because a reversal keeps its original's type: a MANUAL_IN
 * group holding this month's +3000 receipt and a −7920 reversal of LAST month's
 * receipt summed to −4920 and was filed whole under "out", losing the receipt.
 * A reversal and its original that BOTH fall in the month cancel out and are
 * left off both sides, so a month in which nothing ultimately happened reads
 * 0 in / 0 out rather than N in / N out.
 */
export async function getCashFlowThisMonth() {
  await enforce("banking:read");
  const now = new Date();
  const from = await monthStart(now);

  const inWindow = {
    valueDate: { gte: from },
    // Transfers between our own accounts are not income or expenditure.
    // OPENING and ADJUSTMENT move a balance but are ASSERTIONS rather than
    // events — a starting position carried in from before go-live, and a
    // correction with no document behind it. Counting either as a flow would
    // report a number nobody earned or spent (spec §4.7).
    //
    // MANUAL_IN / MANUAL_OUT, and OWNER_IN / OWNER_OUT (Decision 15), are
    // deliberately NOT excluded: that is real cash that really moved, just
    // recorded by hand.
    type: { notIn: ["TRANSFER_IN", "TRANSFER_OUT", "OPENING", "ADJUSTMENT"] },
    // Archived accounts count: closing a till does not undo what it took in.
  } satisfies Prisma.AccountTransactionWhereInput;

  // Pairs wholly inside the window. The original shares the reversal's type
  // and account, so it passes the same filter whenever its date does.
  const pairs = await prisma.accountTransaction.findMany({
    where: { ...inWindow, reversalOf: { valueDate: { gte: from } } },
    select: { id: true, reversalOfId: true },
  });
  const cancelled = pairs.flatMap((p) => [p.id, p.reversalOfId!]);

  const side = (amountDelta: Prisma.DecimalFilter<"AccountTransaction">) =>
    prisma.accountTransaction.aggregate({
      where: { ...inWindow, id: { notIn: cancelled }, amountDelta },
      _sum: { amountDeltaMain: true },
    });
  const [ins, outs] = await Promise.all([side({ gt: 0 }), side({ lt: 0 })]);

  const inflow = ins._sum.amountDeltaMain ?? new Prisma.Decimal(0);
  const outflow = (outs._sum.amountDeltaMain ?? new Prisma.Decimal(0)).abs();

  return {
    from,
    currency: await getMainCurrency(),
    inflow: decimalToString(inflow),
    outflow: decimalToString(outflow),
    net: decimalToString(inflow.minus(outflow)),
  };
}

/**
 * الآجل credit ledger, split RECEIVABLE (owed to us) vs PAYABLE (we owe), each
 * grouped by currency. Only outstanding (balance > 0) obligations are counted.
 */
export async function sumCreditByCurrency() {
  await enforce("banking:read");
  const rows = await prisma.creditBalance.groupBy({
    by: ["direction", "currency"],
    where: { balance: { gt: 0 } },
    _sum: { balance: true },
  });
  const pick = (dir: "RECEIVABLE" | "PAYABLE") =>
    rows
      .filter((r) => r.direction === dir)
      .map((r) => ({
        currency: r.currency,
        total: r._sum.balance ?? new Prisma.Decimal(0),
      }))
      .sort((a, b) => a.currency.localeCompare(b.currency));
  return { receivable: pick("RECEIVABLE"), payable: pick("PAYABLE") };
}

// ===========================================================================
// Printable cash voucher (سند قبض / سند صرف)
//
// One AccountTransaction is one voucher. That is the right grain and not an
// obvious one: the app has no "Payment" model — an invoice payment is an
// allocation hanging off a cash movement, an expense is a cash movement with a
// source pointer, a salary is another. What every one of them shares is the
// row on the ledger, so the voucher is built from the ledger and works for all
// of them, including the ones nobody has written a screen for yet.
//
// Direction comes from the SIGN of `amountDelta`, not from the type: money in
// is a receipt voucher (سند قبض), money out is a payment voucher (سند صرف).
// A new `AccountTxnType` therefore prints correctly without being enumerated
// here, which is exactly what a type-by-type switch would have got wrong.
//
// What it settles is listed when we know: invoice allocations, landed-cost
// payments, and آجل entries this cash cleared. A voucher with no such rows
// (a manual adjustment, an opening balance) is still a valid voucher — it just
// carries its description instead.
// ===========================================================================

export type PrintableVoucher = {
  id: string;
  /** The voucher number (RV-/PV-). Null only on rows predating the series. */
  ref: string | null;
  /** The bank's reference (or SWIFT) for the movement, as transcribed. */
  externalRef: string | null;
  /** IN = سند قبض (money arrived), OUT = سند صرف (money paid out). */
  direction: "IN" | "OUT";
  type: AccountTxnType;
  /** Always positive — the sign is carried by `direction`, not by the figure. */
  amount: string;
  currency: Currency;
  valueDate: Date;
  description: string | null;
  account: { ref: string; name: string };
  counterparty: { code: string; name: string } | null;
  /** Its value in the main currency, frozen when the money moved. `rate` is "1 main = N". */
  main: { amount: string; rate: string; rateType: RateType | null; currency: Currency } | null;
  /** What this cash settled, one line each. Empty is legitimate. */
  settles: { id: string; kind: "INVOICE" | "LANDED_COST" | "CREDIT"; ref: string; amount: string }[];
  /**
   * The rate a USD invoice's dinars were computed at, when the payment had a
   * method (Phase 1c, Decision 11). Null otherwise — never both rates.
   */
  rate?: { type: RateType; value: string } | null;
};

export async function getVoucherForPrint(id: string) {
  await enforce("banking:read");
  const [txn, org, mainCurrency] = await Promise.all([
    prisma.accountTransaction.findUnique({
      where: { id },
      include: {
        account: { select: { ref: true, name: true, currency: true } },
        counterparty: { select: { code: true, name: true } },
        invoiceAllocations: {
          select: {
            id: true,
            amount: true,
            amountMain: true,
            invoiceId: true,
            rateToMain: true,
            rateType: true,
            invoice: { select: { ref: true, number: true, currency: true } },
          },
        },
        landedCostPayments: {
          select: {
            id: true,
            amountMain: true,
            lineAmount: true,
            lineCurrency: true,
            landedCostId: true,
            landedCost: { select: { ref: true } },
          },
        },
        creditSettlements: {
          select: {
            id: true,
            amountDelta: true,
            amountDeltaMain: true,
            currency: true,
            description: true,
            type: true,
            sourceType: true,
            sourceId: true,
          },
        },
      },
    }),
    prisma.organization.findUnique({ where: { id: "org" } }),
    getMainCurrency(),
  ]);
  if (!txn) return null;

  const amount = txn.amountDelta.abs();

  // An invoice payment settles the same money in TWO ledgers: a
  // PaymentAllocation against the document, and a CreditEntry knocking the
  // customer's آجل obligation down by the same figure. Both hang off this
  // transaction, and listing both made "Allocated" exactly twice the cash.
  //
  // So the document rows are authoritative — they name a number a reader can
  // look up — and a credit entry pointing at a source already listed is the
  // bookkeeping shadow of a line that is on the sheet. Keyed on
  // (sourceType, sourceId) rather than on amount: two genuinely separate
  // settlements of equal size are not duplicates of each other.
  const documented = new Set<string>([
    ...txn.invoiceAllocations.map((a) => `INVOICE:${a.invoiceId}`),
    ...txn.landedCostPayments.map((p) => `LANDED_COST:${p.landedCostId}`),
  ]);

  // invoice→main ÷ account→main = invoice→account, the rate the cash was figured at.
  const withMethod = txn.invoiceAllocations.find((a) => a.rateType !== null);

  // A slice in THIS account's currency, which is what the sheet adds up: its own
  // figure when the document shares the currency, else its main value brought
  // back at the movement's rate.
  const inAccount = (own: Prisma.Decimal, currency: Currency | null, worth: Prisma.Decimal | null) =>
    (currency === txn.account.currency || !worth || !txn.rateToMain
      ? own
      : worth.dividedBy(txn.rateToMain).toDecimalPlaces(2)
    ).toString();

  const voucher: PrintableVoucher = {
    id: txn.id,
    ref: txn.ref,
    externalRef: txn.externalRef,
    direction: txn.amountDelta.isNegative() ? "OUT" : "IN",
    type: txn.type,
    amount: amount.toString(),
    currency: txn.account.currency,
    valueDate: txn.valueDate,
    description: txn.description,
    account: { ref: txn.account.ref, name: txn.account.name },
    counterparty: txn.counterparty,
    // Suppressed when the account already IS the main currency: printing
    // "USD 100 ≈ USD 100 at 1" on a voucher reads as a fault. Also when `rate`
    // is printed below: one voucher never states two rates.
    main:
      withMethod || txn.account.currency === mainCurrency || !txn.amountDeltaMain || !txn.rateToMain
        ? null
        : {
            amount: txn.amountDeltaMain.abs().toString(),
            rate: quotePlain(mainCurrency, txn.account.currency, perMainOf(txn.rateToMain).toNumber()),
            rateType: txn.rateType,
            currency: mainCurrency,
          },
    settles: [
      ...txn.invoiceAllocations.map((a) => ({
        id: a.id,
        kind: "INVOICE" as const,
        ref: a.invoice.number ?? a.invoice.ref,
        amount: inAccount(a.amount, a.invoice.currency, a.amountMain),
      })),
      ...txn.landedCostPayments.map((p) => ({
        id: p.id,
        kind: "LANDED_COST" as const,
        ref: p.landedCost.ref,
        amount: inAccount(p.lineAmount, p.lineCurrency, p.amountMain),
      })),
      // A credit entry has no reference of its own — the آجل ledger is a
      // running position, not a numbered document — so it prints its own
      // description, falling back to the entry type. Only the entries that are
      // not already on the sheet under their document's number survive; see
      // `documented` above.
      ...txn.creditSettlements
        .filter((c) => !documented.has(`${c.sourceType}:${c.sourceId}`))
        .map((c) => ({
          id: c.id,
          kind: "CREDIT" as const,
          ref: c.description ?? c.type,
          amount: inAccount(c.amountDelta.abs(), c.currency, c.amountDeltaMain?.abs() ?? null),
        })),
    ],
    rate: withMethod?.rateType && withMethod.rateToMain && txn.rateToMain
      ? { type: withMethod.rateType, value: withMethod.rateToMain.dividedBy(txn.rateToMain).toDecimalPlaces(6).toString() }
      : null,
  };
  // One thing settled by all of the money: it is the money itself, not a figure
  // worked back from a rounded main value (520.00, not 520.03).
  const [only, ...others] = voucher.settles;
  if (only && others.length === 0) only.amount = voucher.amount;
  return { voucher, org };
}

// --- Printable payslip -------------------------------------------------------

// The payslip an employee actually receives (قسيمة راتب). The interesting part
// of this document is the DEDUCTION: gross salary less advances recovered
// (سلفة) is what the person is handed, and a payslip that shows only the gross
// is the one people argue about at the counter.
export type PrintablePayslip = {
  ref: string;
  period: string;
  currency: Currency;
  status: PayslipStatus;
  employee: { ref: string; name: string; nameEn: string | null };
  grossSalary: string;
  advanceDeducted: string;
  paidAmount: string;
  /** gross − advances recovered: what the cash payment(s) should add up to. */
  netPayable: string;
  /** Still owed on earlier advances after this slip's deduction. */
  advanceOutstanding: string;
  note: string | null;
  payments: { id: string; date: Date; amount: string; account: string }[];
};

export async function getPayslipForPrint(id: string) {
  await enforce("banking:read");
  const [slip, org] = await Promise.all([
    prisma.payslip.findUnique({
      where: { id },
      include: {
        employee: {
          select: { ref: true, name: true, nameEn: true, advanceOutstanding: true },
        },
        payments: { orderBy: { date: "asc" }, include: salaryPaymentInclude },
      },
    }),
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);
  if (!slip) return null;

  const doc: PrintablePayslip = {
    ref: slip.ref,
    period: slip.period,
    currency: slip.currency,
    status: slip.status,
    employee: {
      ref: slip.employee.ref,
      name: slip.employee.name,
      nameEn: slip.employee.nameEn,
    },
    grossSalary: slip.grossSalary.toString(),
    advanceDeducted: slip.advanceDeducted.toString(),
    paidAmount: slip.paidAmount.toString(),
    netPayable: slip.grossSalary.minus(slip.advanceDeducted).toString(),
    advanceOutstanding: slip.employee.advanceOutstanding.toString(),
    note: slip.note,
    payments: slip.payments.map((p) => ({
      id: p.id,
      date: p.date,
      amount: p.amount.toString(),
      // Nullable: a payment made purely as an advance DEDUCTION moves no cash
      // and so names no account. It still belongs on the slip — that is the
      // line explaining where the missing money went.
      account: p.account?.name ?? "—",
    })),
  };
  return { doc, org };
}

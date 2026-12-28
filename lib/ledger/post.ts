import { Prisma, type Currency, type JournalKind } from "@/lib/generated/prisma/client";
import { nextRef } from "@/lib/sequence";
import { businessIsoDay } from "@/lib/reports/period";
import { getMainCurrency } from "@/lib/fx";
import { getSettings } from "@/modules/settings/service";
import { systemAccountId } from "./accounts";

// ---------------------------------------------------------------------------
// The one writer of journal entries. It validates, rounds every side to cents,
// settles a cent of rounding against the `rounding` account, checks the month
// is open, takes a JE number and writes the entry with all its lines in one
// nested create. The database triggers (balance, immutability, closed month)
// are the backstop; these checks give the caller a readable error first.
// ---------------------------------------------------------------------------

/** What callers may pass for an amount: a Decimal or its string form. Never a JS number. */
export type Money = Prisma.Decimal | string;

export type JournalLineInput = {
  accountId: string;
  /** Exactly one of the two sides is above zero. */
  debitMain?: Money;
  creditMain?: Money;
  /** The original amount, positive, in `currency`. */
  amount: Money;
  currency: Currency;
  /** 1 for USD. */
  rate: Money;
  counterpartyId?: string | null;
  productId?: string | null;
  warehouseId?: string | null;
  bankAccountId?: string | null;
  employeeId?: string | null;
};

export type JournalEntryInput = {
  date: Date;
  kind: JournalKind;
  sourceType?: string | null;
  sourceId?: string | null;
  reason?: string | null;
  reversesId?: string | null;
  createdById?: string | null;
  /**
   * Lets a line carry amount 0: the worth of an account moves and no money
   * does (settle-worth.ts). Implied by kind REVALUATION, which old month closes
   * posted; reverseJournal sets it for the reversal of one.
   */
  allowZeroAmount?: boolean;
  lines: JournalLineInput[];
};

export class JournalError extends Error {
  constructor(
    public code: "EMPTY_ENTRY" | "INVALID_LINE" | "UNBALANCED" | "PERIOD_CLOSED",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "JournalError";
  }
}

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);
const HALF_CENT = new Prisma.Decimal("0.005");

/** "YYYY-MM" of `date` in the business timezone. The period trigger computes the same thing. */
export function periodOf(date: Date, timezone: string): string {
  return businessIsoDay(date, timezone).slice(0, 7);
}

type Rounded = { input: JournalLineInput; debit: Prisma.Decimal; credit: Prisma.Decimal };

function toDecimal(value: Money | undefined, what: string): Prisma.Decimal {
  if (value === undefined || value === null) return ZERO;
  try {
    const d = new Prisma.Decimal(value);
    if (d.isFinite()) return d;
  } catch {
    // falls through
  }
  throw new JournalError("INVALID_LINE", `${what} is not a number`);
}

/**
 * Posts a balanced entry as POSTED and returns its id, number and period.
 *
 * Call it inside an explicit `prisma.$transaction`. The balance triggers are
 * deferred, but right after the create this runs `SET CONSTRAINTS ... IMMEDIATE`
 * then back to DEFERRED, which makes Postgres check the pending events at that
 * statement. A refusal therefore throws from postJournal itself, inside the
 * caller's transaction or savepoint (so a shadow-mode savepoint can roll back
 * without aborting the business action), instead of at the outer COMMIT where
 * Prisma's implicit transaction loses the message.
 *
 * Rounding: each side is rounded half-up to cents. A line that rounds to
 * 0.00 on both sides is dropped. A leftover gap of at most half a cent per
 * input line goes to the `rounding` account as one extra main-currency line; anything
 * bigger is UNBALANCED and nothing is written, no number used.
 */
export async function postJournal(
  tx: Prisma.TransactionClient,
  entry: JournalEntryInput,
): Promise<{ id: string; number: string; period: string }> {
  if (entry.lines.length === 0) throw new JournalError("EMPTY_ENTRY", "An entry needs lines");

  // Validate each line as given, then round.
  const zeroAllowed = entry.kind === "REVALUATION" || entry.allowZeroAmount === true;
  const kept: Rounded[] = [];
  for (const input of entry.lines) {
    const debit = toDecimal(input.debitMain, "debitMain");
    const credit = toDecimal(input.creditMain, "creditMain");
    const amount = toDecimal(input.amount, "amount");
    const rate = toDecimal(input.rate, "rate");
    if (debit.isNegative() || credit.isNegative()) {
      throw new JournalError("INVALID_LINE", "Debit and credit must not be negative");
    }
    if (zeroAllowed ? amount.isNegative() : !amount.gt(0)) {
      throw new JournalError("INVALID_LINE", zeroAllowed ? "amount must not be negative" : "amount must be above zero");
    }
    if (!rate.gt(0)) throw new JournalError("INVALID_LINE", "rate must be above zero");
    if (debit.gt(0) === credit.gt(0)) {
      throw new JournalError("INVALID_LINE", "A line has exactly one side above zero");
    }
    const d = debit.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const c = credit.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    if (d.isZero() && c.isZero()) continue;
    kept.push({ input, debit: d, credit: c });
  }

  if (!kept.some((l) => l.debit.gt(0)) || !kept.some((l) => l.credit.gt(0))) {
    throw new JournalError("EMPTY_ENTRY", "An entry needs at least one debit and one credit");
  }

  const totalDebit = kept.reduce((s, l) => s.plus(l.debit), ZERO);
  const totalCredit = kept.reduce((s, l) => s.plus(l.credit), ZERO);
  const gap = totalDebit.minus(totalCredit); // positive: debits are larger

  const lines: Prisma.JournalLineCreateWithoutEntryInput[] = [];
  const base = (l: Rounded): Prisma.JournalLineCreateWithoutEntryInput => ({
    account: { connect: { id: l.input.accountId } },
    debitMain: l.debit,
    creditMain: l.credit,
    amount: new Prisma.Decimal(l.input.amount),
    currency: l.input.currency,
    rate: new Prisma.Decimal(l.input.rate),
    ...(l.input.counterpartyId ? { counterparty: { connect: { id: l.input.counterpartyId } } } : {}),
    ...(l.input.productId ? { product: { connect: { id: l.input.productId } } } : {}),
    ...(l.input.warehouseId ? { warehouse: { connect: { id: l.input.warehouseId } } } : {}),
    ...(l.input.bankAccountId ? { bankAccount: { connect: { id: l.input.bankAccountId } } } : {}),
    ...(l.input.employeeId ? { employee: { connect: { id: l.input.employeeId } } } : {}),
  });
  for (const l of kept) lines.push(base(l));

  if (!gap.isZero()) {
    if (gap.abs().gt(HALF_CENT.times(entry.lines.length))) {
      throw new JournalError("UNBALANCED", `Debits and credits differ by ${gap.abs().toFixed(2)}`);
    }
    const roundingId = await systemAccountId(tx, "rounding");
    const amount = gap.abs();
    lines.push({
      account: { connect: { id: roundingId } },
      debitMain: gap.isNegative() ? amount : ZERO,
      creditMain: gap.isNegative() ? ZERO : amount,
      amount,
      currency: await getMainCurrency(),
      rate: ONE,
    });
  }

  const { timezone } = await getSettings();
  const period = periodOf(entry.date, timezone);
  // Every month up to the latest closed one is closed, even without its own
  // row (closes run in order), so a typo year cannot reach under a close.
  const closed = await tx.accountingPeriod.findFirst({
    where: { period: { gte: period }, closedAt: { not: null } },
    select: { period: true },
  });
  if (closed) {
    throw new JournalError("PERIOD_CLOSED", `${period} is closed`);
  }

  const number = await nextRef(tx, "journal-entry");
  const created = await tx.journalEntry.create({
    data: {
      number,
      date: entry.date,
      period,
      kind: entry.kind,
      status: "POSTED",
      lineCount: lines.length,
      sourceType: entry.sourceType ?? null,
      sourceId: entry.sourceId ?? null,
      reason: entry.reason ?? null,
      reversesId: entry.reversesId ?? null,
      createdById: entry.createdById ?? null,
      lines: { create: lines },
    },
    select: { id: true, number: true, period: true },
  });
  // Fire the deferred balance checks now, at this statement, then restore the default.
  await tx.$executeRawUnsafe("SET CONSTRAINTS journal_entry_balance, journal_line_balance IMMEDIATE");
  await tx.$executeRawUnsafe("SET CONSTRAINTS journal_entry_balance, journal_line_balance DEFERRED");
  return created;
}

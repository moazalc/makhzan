import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Currency } from "@/lib/generated/prisma/client";
import { command } from "@/lib/command";
import { prisma } from "@/lib/prisma";
import { FxError, rateOn } from "@/lib/fx";
import { postJournal } from "@/lib/ledger/post";
import { reverseJournal } from "@/lib/ledger/reverse";
import { BooksError } from "./accounts";
import { lineUsd, type ManualLine } from "./manual-math";
import { manualEntrySchema, reverseEntrySchema, type ManualEntryInput } from "./schema";

// ---------------------------------------------------------------------------
// Manual journal entries (books 3b, plan Decisions 2-4, 7-10). A person writes
// the lines; postJournal still owns rounding, balance, the closed-month check
// and the number. No approval step: an entry posts at once.
// ---------------------------------------------------------------------------

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Units of `currency` per USD on `date`, from the cash rates, to 6 places.
 * USD is 1. Null when either rate is missing. Never the bank rate.
 */
export async function perUsdRate(currency: Currency, date: Date, db: Db = prisma): Promise<Prisma.Decimal | null> {
  if (currency === "USD") return new Prisma.Decimal(1);
  try {
    const usd = await rateOn("USD", date, db);
    const own = await rateOn(currency, date, db);
    return usd.div(own).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
  } catch (e) {
    if (e instanceof FxError && e.code === "NO_RATE") return null;
    throw e;
  }
}

/** A date-only form value is UTC midnight (as banking's valueDateOf); empty means now. */
function entryDateOf(date?: string): Date {
  if (!date) return new Date();
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/** Nothing happened tomorrow. The bound is the end of today, as banking's rejectFutureDate. */
function rejectFutureDate(date: Date): void {
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  if (date > endOfToday) throw new BooksError("FUTURE_DATE");
}

async function requireJournalOn(tx: Prisma.TransactionClient): Promise<void> {
  const s = await tx.appSettings.findUnique({ where: { id: "app" }, select: { journalMode: true } });
  if ((s?.journalMode ?? "OFF") === "OFF") throw new BooksError("JOURNAL_OFF");
}

const postCmd = command({
  permission: "journal:manual",
  audit: { action: "journal-entry.create", entityType: "JournalEntry" },
  async handler(ctx, input: { date?: string; reason: string; lines: ManualLine[] }) {
    const { tx } = ctx;
    await requireJournalOn(tx);
    if (input.lines.length < 2) throw new BooksError("TOO_FEW_LINES");
    const date = entryDateOf(input.date);
    rejectFutureDate(date);

    const ids = [...new Set(input.lines.map((l) => l.accountId))];
    const found = await tx.ledgerAccount.findMany({ where: { id: { in: ids } }, select: { id: true, isControl: true } });
    if (found.length !== ids.length) throw new BooksError("ACCOUNT_NOT_FOUND");
    if (found.some((a) => a.isControl)) throw new BooksError("CONTROL_ACCOUNT");

    const lines = [];
    const cache = new Map<Currency, Prisma.Decimal | null>();
    for (const l of input.lines) {
      let rate = l.rate.trim();
      if (l.currency === "USD") rate = "1";
      else if (rate === "") {
        if (!cache.has(l.currency)) cache.set(l.currency, await perUsdRate(l.currency, date, tx));
        const filled = cache.get(l.currency);
        if (!filled) throw new BooksError("NO_RATE");
        rate = filled.toString();
      }
      const usd = lineUsd({ amount: l.amount, currency: l.currency, rate });
      // An unusable amount or rate goes to postJournal as given so it refuses with INVALID_LINE.
      const value = usd ? usd.toFixed(2) : "0";
      lines.push({
        accountId: l.accountId,
        ...(l.side === "DEBIT" ? { debitUsd: value } : { creditUsd: value }),
        amount: l.amount,
        currency: l.currency,
        rate,
      });
    }

    const posted = await postJournal(tx, {
      date,
      kind: "MANUAL",
      reason: input.reason,
      createdById: ctx.user.id,
      lines,
    });
    ctx.audit({
      entityId: posted.id,
      entityRef: posted.number,
      after: { number: posted.number, reason: input.reason, lines: input.lines.length },
    });
    return { id: posted.id, number: posted.number };
  },
});

export async function postManualEntry(input: ManualEntryInput): Promise<{ id: string; number: string }> {
  const parsed = manualEntrySchema.parse(input);
  return postCmd(parsed as { date?: string; reason: string; lines: ManualLine[] });
}

const reverseCmd = command({
  permission: "journal:manual",
  audit: { action: "journal-entry.reverse", entityType: "JournalEntry" },
  async handler(ctx, input: { entryId: string; reason: string }) {
    const { tx } = ctx;
    await requireJournalOn(tx);
    const original = await tx.journalEntry.findUniqueOrThrow({
      where: { id: input.entryId },
      select: { id: true, number: true, kind: true },
    });
    if (original.kind !== "MANUAL") throw new BooksError("NOT_MANUAL");
    const reversal = await reverseJournal(tx, {
      entryId: original.id,
      date: new Date(),
      reason: input.reason,
      createdById: ctx.user.id,
    });
    ctx.audit({
      entityId: reversal.id,
      entityRef: reversal.number,
      before: { reversed: original.number },
      after: { number: reversal.number, reason: input.reason },
    });
    return { id: reversal.id, number: reversal.number };
  },
});

export async function reverseManualEntry(entryId: string, input: { reason: string }): Promise<{ id: string; number: string }> {
  const { reason } = reverseEntrySchema.parse(input);
  return reverseCmd({ entryId, reason });
}

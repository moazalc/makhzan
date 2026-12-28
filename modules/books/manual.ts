import { CURRENCY_CODES } from "@/lib/currencies";
import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Currency } from "@/lib/generated/prisma/client";
import { command } from "@/lib/command";
import { getMainCurrency, perMainRateOn } from "@/lib/fx";
import { postJournal } from "@/lib/ledger/post";
import { reverseJournal } from "@/lib/ledger/reverse";
import { BooksError } from "./accounts";
import { lineMain, type ManualLine } from "./manual-math";
import { manualEntrySchema, reverseEntrySchema, type ManualEntryInput } from "./schema";

// ---------------------------------------------------------------------------
// Manual journal entries (books 3b, plan Decisions 2-4, 7-10). A person writes
// the lines; postJournal still owns rounding, balance, the closed-month check
// and the number. No approval step: an entry posts at once.
// ---------------------------------------------------------------------------

/** Re-exported under its old name; the rate now lives in lib/fx.ts (books 3c, Decision 10). */
export const perMainRate = perMainRateOn;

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

    const main = await getMainCurrency();
    const lines = [];
    const cache = new Map<Currency, Prisma.Decimal | null>();
    for (const l of input.lines) {
      let rate = l.rate.trim();
      if (l.currency === main) rate = "1";
      else if (rate === "") {
        if (!cache.has(l.currency)) cache.set(l.currency, await perMainRateOn(l.currency, date, tx));
        const filled = cache.get(l.currency);
        if (!filled) throw new BooksError("NO_RATE");
        rate = filled.toString();
      }
      const usd = lineMain({ amount: l.amount, currency: l.currency, rate }, main);
      // An unusable amount or rate goes to postJournal as given so it refuses with INVALID_LINE.
      const value = usd ? usd.toFixed(2) : "0";
      lines.push({
        accountId: l.accountId,
        ...(l.side === "DEBIT" ? { debitMain: value } : { creditMain: value }),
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

export type EntryRates = Partial<Record<Currency, string | null>>;

/** The rates the manual entry form prefills for a day, for every currency but the main one. */
export async function entryRates(date: Date | null): Promise<EntryRates> {
  const main = await getMainCurrency();
  const others = CURRENCY_CODES.filter((c) => c !== main);
  const rates = await Promise.all(others.map((c) => (date ? perMainRate(c, date) : null)));
  return Object.fromEntries(others.map((c, i) => [c, rates[i]?.toString() ?? null]));
}

import type { Currency } from "@/lib/generated/prisma/client";
import { postJournal, type JournalEntryInput, type JournalLineInput } from "@/lib/ledger/post";
import { reverseJournal } from "@/lib/ledger/reverse";
import { prisma } from "../helpers/db";

// Journal rows for the books screens' tests, written the only way the app
// writes them: postJournal inside an explicit transaction.

type Held = { amount?: string; currency?: Currency; rate?: string };

export const dr = (accountId: string, usd: string, held: Held = {}, tags: Partial<JournalLineInput> = {}): JournalLineInput => ({
  accountId,
  debitMain: usd,
  amount: held.amount ?? usd,
  currency: held.currency ?? "USD",
  rate: held.rate ?? "1",
  ...tags,
});

export const cr = (accountId: string, usd: string, held: Held = {}, tags: Partial<JournalLineInput> = {}): JournalLineInput => ({
  accountId,
  creditMain: usd,
  amount: held.amount ?? usd,
  currency: held.currency ?? "USD",
  rate: held.rate ?? "1",
  ...tags,
});

export function post(date: string, lines: JournalLineInput[], extra: Partial<JournalEntryInput> = {}) {
  return prisma.$transaction((tx) => postJournal(tx, { date: new Date(date), kind: "AUTO", lines, ...extra }));
}

export function reverse(entryId: string, date: string) {
  return prisma.$transaction((tx) => reverseJournal(tx, { entryId, date: new Date(date), reason: "test" }));
}

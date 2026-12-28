import type { Prisma } from "@/lib/generated/prisma/client";
import { getMainCurrency } from "@/lib/fx";
import { cashAccountId, expenseAccountId, systemAccountId } from "../accounts";
import { postJournal, type JournalLineInput } from "../post";
import { keepCents } from "./lines";
import type { AccountRef, RuleEntry } from "./types";

/** Resolves a rule entry's account refs and writes it as an AUTO journal entry. */
export async function postRule(
  tx: Prisma.TransactionClient,
  entry: RuleEntry,
  opts: { createdById?: string | null } = {},
): Promise<{ id: string; number: string; period: string }> {
  const cache = new Map<string, string>();
  const resolve = async (ref: AccountRef): Promise<string> => {
    const key = "system" in ref ? `s:${ref.system}` : "cash" in ref ? `c:${ref.cash}` : `e:${ref.expense}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const id =
      "system" in ref
        ? await systemAccountId(tx, ref.system)
        : "cash" in ref
          ? await cashAccountId(tx, ref.cash)
          : await expenseAccountId(tx, ref.expense);
    cache.set(key, id);
    return id;
  };

  const main = await getMainCurrency();
  const lines: JournalLineInput[] = [];
  for (const l of keepCents(entry.lines)) {
    lines.push({
      accountId: await resolve(l.account),
      ...(l.side === "debit" ? { debitMain: l.usd } : { creditMain: l.usd }),
      amount: l.amount,
      currency: l.currency ?? main,
      rate: l.rate,
      counterpartyId: l.counterpartyId,
      productId: l.productId,
      bankAccountId: l.bankAccountId,
      employeeId: l.employeeId,
    });
  }

  return postJournal(tx, {
    date: entry.date,
    kind: "AUTO",
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    reason: entry.reason,
    createdById: opts.createdById,
    lines,
  });
}

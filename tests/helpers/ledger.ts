import { expect } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import type { RuleEntry, RuleLine } from "@/lib/ledger/rules/types";

/** The entry has two or more lines, valid figures, and debits equal credits to the cent. */
export function expectBalanced(entry: RuleEntry): void {
  expect(entry.lines.length).toBeGreaterThanOrEqual(2);
  let dr = new Prisma.Decimal(0);
  let cr = new Prisma.Decimal(0);
  for (const l of entry.lines) {
    expect(l.usd.gt(0)).toBe(true);
    expect(l.usd.decimalPlaces()).toBeLessThanOrEqual(2);
    expect(l.amount.gt(0)).toBe(true);
    if (l.side === "debit") dr = dr.plus(l.usd);
    else cr = cr.plus(l.usd);
  }
  expect(dr.toFixed(2)).toBe(cr.toFixed(2));
}

/** The entry's only line on an account: a system key, or "cash" / "expense" for a generated one. */
export function lineOn(entry: RuleEntry, account: string, side: "debit" | "credit"): RuleLine | undefined {
  const found = entry.lines.filter(
    (l) => l.side === side && ("system" in l.account ? l.account.system === account : account in l.account),
  );
  expect(found.length).toBeLessThanOrEqual(1);
  return found[0];
}

/** Every line as "debit expensesToPay 42.86", in order, so a test can assert the whole entry. */
export function summary(entry: RuleEntry): string[] {
  return entry.lines.map((l) => {
    const account = "system" in l.account ? l.account.system : "cash" in l.account ? "cash" : "expense";
    return `${l.side} ${account} ${l.usd.toFixed(2)}`;
  });
}

/** Sets AppSettings.journalMode, creating the settings row when the reset removed it. */
export async function setJournalMode(mode: "OFF" | "SHADOW" | "LIVE"): Promise<void> {
  const { prisma } = await import("./db");
  await prisma.appSettings.upsert({ where: { id: "app" }, create: { id: "app", journalMode: mode }, update: { journalMode: mode } });
}

import { expect } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import type { RuleEntry } from "@/lib/ledger/rules/types";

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

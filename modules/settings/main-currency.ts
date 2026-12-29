import "server-only";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Currency } from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";

// ---------------------------------------------------------------------------
// The main currency locks once any money is recorded: every stored `*Main` value
// was worked out against it. Until then it is a free choice.
// ---------------------------------------------------------------------------

export class MainCurrencyLockedError extends Error {
  constructor() {
    super("MAIN_CURRENCY_LOCKED");
    this.name = "MainCurrencyLockedError";
  }
}

/** Whether anything has been recorded that is worth something in the main currency. */
export async function isMainCurrencyLocked(db: Prisma.TransactionClient | typeof prisma = prisma): Promise<boolean> {
  const id = { select: { id: true } } as const;
  // One after the other: a transaction has one connection, and most companies stop at the first.
  return !!(
    (await db.accountTransaction.findFirst(id)) ??
    (await db.creditEntry.findFirst(id)) ??
    (await db.order.findFirst(id)) ??
    (await db.invoice.findFirst(id)) ??
    (await db.expense.findFirst(id)) ??
    (await db.payslip.findFirst(id)) ??
    (await db.loan.findFirst(id)) ??
    (await db.landedCost.findFirst(id)) ??
    (await db.product.findFirst({
      where: { OR: [{ costPriceMain: { not: null } }, { sellPrice: { not: null } }, { retailPrice: { not: null } }] },
      ...id,
    }))
  );
}

/**
 * Before the main currency is written: refuses once it is locked, and drops the
 * rates on file, which are all into the old one. Nothing can have used them, or it
 * would be locked.
 */
export async function changeMainCurrency(tx: Prisma.TransactionClient, from: Currency, to: Currency): Promise<void> {
  if (from === to) return;
  if (await isMainCurrencyLocked(tx)) throw new MainCurrencyLockedError();
  await tx.currencyRate.deleteMany({});
}

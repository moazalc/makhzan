import type { Prisma, Currency } from "@/lib/generated/prisma/client";
import type { SystemAccountKey } from "../chart";

// The shapes every posting rule returns. Rules are pure: they turn stored
// figures into a RuleEntry, and postRule (post-rule.ts) writes it.

export type AccountRef =
  | { system: SystemAccountKey }
  | { cash: string /* bankAccountId */ }
  | { expense: string /* expenseCategoryId */ };

export type RuleLine = {
  account: AccountRef;
  side: "debit" | "credit";
  /** > 0, 2 dp. */
  usd: Prisma.Decimal;
  /** > 0, in `currency`. */
  amount: Prisma.Decimal;
  /** Null: the main currency. Rules are pure and do not know which that is; postRule does. */
  currency: Currency | null;
  /** Units of `currency` per one of the main currency; 1 for the main currency. */
  rate: Prisma.Decimal;
  counterpartyId?: string | null;
  productId?: string | null;
  bankAccountId?: string | null;
  employeeId?: string | null;
};

export type RuleEntry = {
  date: Date;
  sourceType: string;
  sourceId: string;
  reason?: string | null;
  lines: RuleLine[];
};

export class RuleError extends Error {
  constructor(
    public code: "MISSING_USD" | "MISSING_COST" | "INVALID_FACTS",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "RuleError";
  }
}

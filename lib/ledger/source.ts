import type { Currency, Prisma } from "@/lib/generated/prisma/client";
import type { JournalSource } from "./rules/coverage";
import type { RuleEntry } from "./rules/types";

// What postSource accepts (books 2d, plan "Sources"): every journal source a
// business row can produce. A loader turns one source's stored rows into its
// rule's entry.

export type SourceType =
  | JournalSource
  | "EXPENSE"
  | "PAYSLIP"
  | "DELIVERY"
  | "RECEIPT"
  | "LANDED_COST"
  | "LANDED_COST_ADJUSTMENT"
  | "STOCK_MOVEMENT"
  | "OLD_SALARY_CASH"
  | "OLD_EXPENSE_CREDIT";

/** One figure a loader filled in because the stored row had none (plan Decision 1). */
export type Fill = { kind: string; id: string; what: string };

export type Loaded = { entry: RuleEntry; fills: Fill[] };

export type LoadCtx = {
  /** A currency's first rate ever entered (1 for the main one), for rows from before it (Decision 1). Memoised. */
  firstRate: (currency: Currency) => Promise<Prisma.Decimal | null>;
  /** The replay's running USD average just before a movement; live posting leaves it out. */
  avgMainBefore?: (movementId: string) => Prisma.Decimal | null | undefined;
};

export type Loader = (tx: Prisma.TransactionClient, id: string, ctx: LoadCtx) => Promise<Loaded>;

import type { Prisma, StockAdjustReason } from "@/lib/generated/prisma/client";
import { cents, credit, debit, requireCost, usdHeld } from "./lines";
import { RuleError, type RuleEntry } from "./types";

export type ManualMovementFacts = {
  /** StockMovement.id */
  movementId: string;
  /** StockMovement.createdAt */
  date: Date;
  /** StockMovement.productId */
  productId: string;
  /** StockMovement.type; sourceType "MANUAL" only. */
  type: "INITIAL" | "PURCHASE_IN" | "ADJUSTMENT";
  /** StockMovement.reasonCode */
  reasonCode: StockAdjustReason | null;
  /** StockMovement.qtyDelta */
  qtyDelta: Prisma.Decimal;
  /** StockMovement.unitCostMain */
  unitCostMain: Prisma.Decimal | null;
};

/**
 * A stock movement with no document behind it. Stock rises or falls at the
 * movement's own cost; the other side is opening balances for an opening
 * count (INITIAL, or reason OPENING) and stock differences for anything else.
 * Transfers post nothing: there is one stock account.
 */
export function manualStockMovement(f: ManualMovementFacts): RuleEntry {
  if (f.qtyDelta.isZero()) throw new RuleError("INVALID_FACTS", "StockMovement.qtyDelta is zero");
  const unitCost = requireCost(f.unitCostMain, "StockMovement.unitCostMain");
  const value = cents(f.qtyDelta.abs().times(unitCost));
  if (value.isZero()) throw new RuleError("INVALID_FACTS", "StockMovement is worth less than a cent");
  const opening = f.type === "INITIAL" || f.reasonCode === "OPENING";
  const other = { system: opening ? "openingBalances" : "stockDifferences" } as const;
  const tags = { productId: f.productId };
  const held = usdHeld(value);
  return {
    date: f.date,
    sourceType: "STOCK_MOVEMENT",
    sourceId: f.movementId,
    lines: f.qtyDelta.isPositive()
      ? [...debit({ system: "stock" }, value, held, tags), ...credit(other, value, held)]
      : [...debit(other, value, held), ...credit({ system: "stock" }, value, held, tags)],
  };
}

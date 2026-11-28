import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type { CostChangeSource } from "@/lib/generated/prisma/enums";
import { handCostUsd } from "@/lib/cost-usd";
import { MEASURE_CURRENCY, rateRowOn } from "@/lib/fx";


/**
 * A cost typed by hand (product form, edit, import): writes the
 * ProductCostChange row and sets Product.costPriceUsd. The conversion uses the
 * CASH rate now (rateRowOn default); no rate on file leaves the USD cost null.
 * Callers invoke it only when the typed cost actually changed, inside the same
 * transaction as the product write.
 */
export async function recordHandCost(
  tx: Prisma.TransactionClient,
  productId: string,
  costBase: Prisma.Decimal | null,
  source: Extract<CostChangeSource, "FORM" | "IMPORT">,
  userId: string | null,
): Promise<void> {
  await recordHandCosts(tx, [{ productId, costBase }], source, userId);
}

/**
 * The same, for many products at once (the import): one rate lookup, one
 * createMany and one UPDATE … FROM unnest — a constant number of statements,
 * not one round trip per row.
 */
export async function recordHandCosts(
  tx: Prisma.TransactionClient,
  entries: { productId: string; costBase: Prisma.Decimal | null }[],
  source: Extract<CostChangeSource, "FORM" | "IMPORT">,
  userId: string | null,
): Promise<void> {
  if (entries.length === 0) return;
  const rate = (await rateRowOn(MEASURE_CURRENCY, new Date(), tx))?.rate ?? null;
  const rows = entries.map((e) => ({
    productId: e.productId,
    costBase: e.costBase,
    usdRate: e.costBase == null ? null : rate,
    costUsd: handCostUsd(e.costBase, rate),
  }));
  await tx.productCostChange.createMany({ data: rows.map((r) => ({ ...r, source, userId })) });

  // One statement whatever the number of distinct costs.
  await tx.$executeRaw`
    UPDATE "Product" p SET "costPriceUsd" = v."cost"
    FROM unnest(${rows.map((r) => r.productId)}::text[], ${rows.map((r) => r.costUsd?.toFixed(6) ?? null)}::numeric[]) AS v("id", "cost")
    WHERE p."id" = v."id"`;
}

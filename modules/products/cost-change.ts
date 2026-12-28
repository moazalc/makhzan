import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type { CostChangeSource } from "@/lib/generated/prisma/enums";
import { MEASURE_CURRENCY, rateRowOn, toBase } from "@/lib/fx";

type HandCostSource = Extract<CostChangeSource, "FORM" | "IMPORT">;

/**
 * A cost typed by hand (product form, edit, import), in the main currency:
 * writes the ProductCostChange row and both product cost columns. The dinar
 * figure is derived at the CASH rate now (rateRowOn default) and stays empty
 * with no rate on file; the typed figure is always kept as it is.
 * Callers invoke it only when the typed cost actually changed, inside the same
 * transaction as the product write.
 */
export async function recordHandCost(
  tx: Prisma.TransactionClient,
  productId: string,
  costMain: Prisma.Decimal | null,
  source: HandCostSource,
  userId: string | null,
): Promise<void> {
  await recordHandCosts(tx, [{ productId, costMain }], source, userId);
}

/**
 * The same, for many products at once (the import): one rate lookup, one
 * createMany and one UPDATE … FROM unnest — a constant number of statements,
 * not one round trip per row.
 */
export async function recordHandCosts(
  tx: Prisma.TransactionClient,
  entries: { productId: string; costMain: Prisma.Decimal | null }[],
  source: HandCostSource,
  userId: string | null,
): Promise<void> {
  if (entries.length === 0) return;
  const rate = (await rateRowOn(MEASURE_CURRENCY, new Date(), tx))?.rate ?? null;
  const rows = entries.map((e) => ({
    productId: e.productId,
    costMain: e.costMain,
    usdRate: e.costMain == null ? null : rate,
    costBase: e.costMain == null || rate == null ? null : toBase(e.costMain, rate),
  }));
  await tx.productCostChange.createMany({ data: rows.map((r) => ({ ...r, source, userId })) });

  // One statement whatever the number of distinct costs.
  await tx.$executeRaw`
    UPDATE "Product" p SET "costPriceMain" = v."usd", "costPriceBase" = v."base"
    FROM unnest(
      ${rows.map((r) => r.productId)}::text[],
      ${rows.map((r) => r.costMain?.toFixed(6) ?? null)}::numeric[],
      ${rows.map((r) => r.costBase?.toFixed(2) ?? null)}::numeric[]
    ) AS v("id", "usd", "base")
    WHERE p."id" = v."id"`;
}

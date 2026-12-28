import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type { CostChangeSource } from "@/lib/generated/prisma/enums";

type HandCostSource = Extract<CostChangeSource, "FORM" | "IMPORT">;

/**
 * A cost typed by hand (product form, edit, import), in the main currency:
 * writes the ProductCostChange row and the product's cost. Callers invoke it only when the typed cost actually changed, inside the same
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
 * The same, for many products at once (the import): one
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
  await tx.productCostChange.createMany({
    data: entries.map((e) => ({ productId: e.productId, costMain: e.costMain, source, userId })),
  });

  // One statement whatever the number of distinct costs.
  await tx.$executeRaw`
    UPDATE "Product" p SET "costPriceMain" = v."cost"
    FROM unnest(
      ${entries.map((e) => e.productId)}::text[],
      ${entries.map((e) => e.costMain?.toFixed(6) ?? null)}::numeric[]
    ) AS v("id", "cost")
    WHERE p."id" = v."id"`;
}

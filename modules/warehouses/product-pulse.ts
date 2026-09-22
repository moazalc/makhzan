import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { getSettings } from "@/modules/settings/service";
import { civilToday, shiftMonth } from "@/modules/invoices/sales-pulse";
import { resolveMovementSources } from "./service";

// ---------------------------------------------------------------------------
// How a product MOVES, for its page's Overview (2026-09-22 redesign).
//
// Read off the stock ledger, not the invoices: "how fast does this sell" is a
// question about goods leaving the shelf, which is what a SALE_OUT row is. An
// invoice not yet delivered has sold nothing off the shelf, and a return that
// came back (SALE_RETURN_IN) put a unit back. Both sit in one signed column, so
// net units sold is simply minus the sum of the two types' deltas.
//
// Gated on `stock:read` alone — the same grant that shows the on-hand figure
// these numbers are read against. No money here, so no sales-report grant.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
/** The window "sold lately" is measured over — long enough to smooth a slow part. */
export const VELOCITY_DAYS = 90;

export type UnitsPoint = { month: string; units: number };

export async function getProductPulse(productId: string, now: Date = new Date()) {
  await enforce("stock:read");
  const { timezone } = await getSettings();
  const thisMonth = civilToday(now, timezone).slice(0, 7);
  const firstMonth = shiftMonth(thisMonth, -11);
  const since = new Date(now.getTime() - VELOCITY_DAYS * DAY_MS);

  // One scan of this product's sale-side rows: the monthly buckets (in the
  // BUSINESS timezone, like every report), the velocity window and the last
  // sale all fall out of it.
  const [monthly, [summary], recent] = await Promise.all([
    prisma.$queryRaw<{ month: string; units: Prisma.Decimal }[]>`
      SELECT
        to_char(m."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone}, 'YYYY-MM') AS month,
        -SUM(m."qtyDelta") AS units
      FROM "StockMovement" m
      WHERE m."productId" = ${productId}
        AND m."type" IN ('SALE_OUT', 'SALE_RETURN_IN')
        AND to_char(m."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone}, 'YYYY-MM') >= ${firstMonth}
      GROUP BY 1
    `,
    prisma.$queryRaw<{ sold: Prisma.Decimal | null; last_sale: Date | null }[]>`
      SELECT
        -SUM(m."qtyDelta") FILTER (WHERE m."createdAt" >= ${since}) AS sold,
        MAX(m."createdAt") FILTER (WHERE m."type" = 'SALE_OUT')    AS last_sale
      FROM "StockMovement" m
      WHERE m."productId" = ${productId}
        AND m."type" IN ('SALE_OUT', 'SALE_RETURN_IN')
    `,
    prisma.stockMovement.findMany({
      where: { productId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        type: true,
        qtyDelta: true,
        createdAt: true,
        sourceType: true,
        sourceId: true,
        warehouse: { select: { id: true, name: true } },
      },
    }),
  ]);

  const sources = await resolveMovementSources(recent);
  const byMonth = new Map(monthly.map((row) => [row.month, Number(row.units)]));
  const slots = Array.from({ length: 12 }, (_, i) => shiftMonth(firstMonth, i));
  // Leading empty months trimmed, as on the dashboard: a part first stocked in
  // June does not open on five months of nothing.
  const first = slots.findIndex((month) => byMonth.has(month));

  return {
    trend: (first === -1 ? [] : slots.slice(first)).map(
      (month): UnitsPoint => ({ month, units: byMonth.get(month) ?? 0 }),
    ),
    soldLately: Number(summary?.sold ?? 0),
    lastSale: summary?.last_sale ?? null,
    recent: recent.map((m) => ({
      id: m.id,
      type: m.type,
      qtyDelta: m.qtyDelta.toString(),
      createdAt: m.createdAt,
      warehouse: m.warehouse.name,
      source: sources.get(m.id) ?? null,
    })),
  };
}

export type ProductPulse = Awaited<ReturnType<typeof getProductPulse>>;

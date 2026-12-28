import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { getSettings } from "@/modules/settings/service";
import type { ReportParams, ReportResult } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// Stock valuation and dead stock — two lenses on one dataset, in one report,
// because the second is only ever read as a follow-up to the first.
//
// Value is measured in dollars (Phase 1d) from `Product.costPriceMain`, frozen
// when the stock was costed, with the dinar figure from `costPriceBase` carried
// beside it for the before/after page. Both are stored, never converted at read
// time: nothing here reads a rate.
//
// R3 in its other form: a product with no recorded cost is NOT a free product.
// It is listed with its quantity and no value, and counted, so the reader can
// see how much of the warehouse the valuation actually covers. Multiplying an
// unknown cost by a real quantity to get zero is how a business concludes it is
// holding nothing.
// ---------------------------------------------------------------------------

export type InventoryRow = {
  id: string;
  label: string;
  quantity: string;
  /** Null when any product behind this row has no recorded cost. */
  valueBase: string | null;
  /** The measured figure, in dollars. Null when any product behind this row has no USD cost. */
  valueMain: string | null;
  /** Dead-stock lens only. Null when the product has never sold at all. */
  daysSinceSale: number | null;
  products: number;
};

export type InventoryExtra = {
  lens: "value" | "dead";
  /** Dead-stock lens: how long without a sale counts as idle. */
  idleDays: number;
};

const GROUPINGS = {
  warehouse: Prisma.raw('sl."warehouseId"'),
  product: Prisma.raw('sl."productId"'),
  manufacturer: Prisma.raw('p."manufacturerId"'),
} as const;

type GroupingKey = keyof typeof GROUPINGS;

const isGrouping = (key: string | undefined): key is GroupingKey => !!key && key in GROUPINGS;

const ZERO = new Prisma.Decimal(0);
const DAY_MS = 86_400_000;

type RawRow = {
  id: string | null;
  quantity: Prisma.Decimal;
  value: Prisma.Decimal | null;
  value_main: Prisma.Decimal | null;
  products: bigint;
  uncosted: bigint;
  uncosted_base: bigint;
  costed: bigint;
  last_sale: Date | null;
};

export async function runInventory(
  params: ReportParams<InventoryExtra>,
): Promise<ReportResult<InventoryRow>> {
  await enforce("reports:inventory");
  await enforce("stock:read");

  const settings = await getSettings();
  const grouping: GroupingKey = isGrouping(params.dimension?.key)
    ? (params.dimension!.key as GroupingKey)
    : "warehouse";

  // A valuation is a POSITION, so the period's end is an as-of moment rather
  // than a window — and for the dead-stock lens it is the point idleness is
  // measured back from.
  const asOf = new Date(params.period.to.getTime() - 1);
  const idleBefore = new Date(
    asOf.getTime() - Math.max(1, params.extra.idleDays) * DAY_MS,
  );
  const deadOnly = params.extra.lens === "dead";

  const rows = await prisma.$queryRaw<RawRow[]>`
    WITH on_hand AS (
      SELECT
        sl."productId"        AS product_id,
        sl."warehouseId"      AS warehouse_id,
        sl."quantity"         AS quantity,
        p."manufacturerId"    AS manufacturer_id,
        p."costPriceBase"     AS unit_cost,
        p."costPriceMain"      AS unit_cost_main,
        ${GROUPINGS[grouping]}::text AS group_id,
        -- The last time this product left on a SALE. NULL where it has never
        -- sold at all, which is the most important row on the dead-stock
        -- report and the one a naive inner join silently drops.
        (
          SELECT MAX(m."createdAt")
          FROM "StockMovement" m
          WHERE m."productId" = sl."productId"
            AND m."warehouseId" = sl."warehouseId"
            AND m."type" = 'SALE_OUT'
            AND m."createdAt" <= ${asOf}
        ) AS last_sale
      FROM "StockLevel" sl
      JOIN "Product" p ON p."id" = sl."productId"
      -- Nothing on the shelf is not a holding, and a zero row would drag a
      -- group's value to blank for a product that is not even there.
      WHERE sl."quantity" > 0
    ),
    filtered AS (
      SELECT * FROM on_hand
      -- The value lens keeps everything; the dead lens keeps only what is idle,
      -- which means never sold OR last sold before the window opened.
      WHERE NOT ${deadOnly}
         OR last_sale IS NULL
         OR last_sale < ${idleBefore}
    )
    SELECT
      group_id                                            AS id,
      SUM(quantity)                                       AS quantity,
      -- One uncosted product blanks the group. Summing only the costed part
      -- understates the holding, which reads as a smaller warehouse rather
      -- than an incomplete answer.
      CASE WHEN bool_or(unit_cost IS NULL) THEN NULL
           ELSE SUM(quantity * unit_cost) END             AS value,
      CASE WHEN bool_or(unit_cost_main IS NULL) THEN NULL
           ELSE SUM(quantity * unit_cost_main) END         AS value_main,
      COUNT(*)                                            AS products,
      -- Coverage follows the figure the report shows: a dinar-only cost is
      -- unknown in dollars, so it is uncosted here.
      COUNT(*) FILTER (WHERE unit_cost_main IS NULL)       AS uncosted,
      COUNT(*) FILTER (WHERE unit_cost_main IS NOT NULL)   AS costed,
      -- The same count on the dinar cost, for the before/after page.
      COUNT(*) FILTER (WHERE unit_cost IS NULL)           AS uncosted_base,
      MAX(last_sale)                                      AS last_sale
    FROM filtered
    GROUP BY group_id
  `;

  const labels = await resolveLabels(grouping, rows.map((r) => r.id));

  const mapped: InventoryRow[] = rows.map((raw) => ({
    id: raw.id ?? "",
    label: labels.get(raw.id ?? "") ?? "—",
    quantity: (raw.quantity ?? ZERO).toDecimalPlaces(3).toString(),
    valueBase: raw.value === null ? null : raw.value.toDecimalPlaces(2).toString(),
    valueMain: raw.value_main === null ? null : raw.value_main.toDecimalPlaces(2).toString(),
    daysSinceSale: raw.last_sale
      ? Math.floor((asOf.getTime() - raw.last_sale.getTime()) / DAY_MS)
      : null,
    products: Number(raw.products),
  }));

  // Value descending — the order anyone would act on it in. Rows whose value is
  // unknown sort last rather than as zero: they are not the smallest holdings,
  // they are the ones nobody has costed.
  mapped.sort((a, b) => {
    if (a.valueMain === null) return b.valueMain === null ? 0 : 1;
    if (b.valueMain === null) return -1;
    return Number(b.valueMain) - Number(a.valueMain);
  });

  return {
    rows: mapped,
    totals: mapped.length ? totalsOf(mapped) : null,
    meta: {
      rowCount: mapped.length,
      baseCurrency: settings.baseCurrency,
      coverage: {
        costed: rows.reduce((sum, r) => sum + Number(r.costed), 0),
        uncosted: rows.reduce((sum, r) => sum + Number(r.uncosted), 0),
      },
      uncostedBase: rows.reduce((sum, r) => sum + Number(r.uncosted_base), 0),
    },
  };
}

function totalsOf(rows: InventoryRow[]): InventoryRow {
  const anyUnknown = rows.some((row) => row.valueBase === null);
  const anyUnknownMain = rows.some((row) => row.valueMain === null);
  return {
    id: "__total__",
    label: "",
    quantity: rows
      .reduce((sum, row) => sum.plus(row.quantity), ZERO)
      .toDecimalPlaces(3)
      .toString(),
    valueBase: anyUnknown
      ? null
      : rows.reduce((sum, row) => sum.plus(row.valueBase!), ZERO).toDecimalPlaces(2).toString(),
    valueMain: anyUnknownMain
      ? null
      : rows.reduce((sum, row) => sum.plus(row.valueMain!), ZERO).toDecimalPlaces(2).toString(),
    daysSinceSale: null,
    products: rows.reduce((sum, row) => sum + row.products, 0),
  };
}

async function resolveLabels(
  grouping: GroupingKey,
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const known = ids.filter((id): id is string => !!id);
  const labels = new Map<string, string>([["", "—"]]);

  if (grouping === "warehouse") {
    const warehouses = await prisma.warehouse.findMany({
      where: { id: { in: known } },
      select: { id: true, name: true },
    });
    for (const w of warehouses) labels.set(w.id, w.name);
    return labels;
  }

  if (grouping === "product") {
    const products = await prisma.product.findMany({
      where: { id: { in: known } },
      select: { id: true, ref: true, label: true },
    });
    for (const p of products) labels.set(p.id, `${p.ref} — ${p.label}`);
    return labels;
  }

  const makers = await prisma.manufacturer.findMany({
    where: { id: { in: known } },
    select: { id: true, name: true },
  });
  for (const m of makers) labels.set(m.id, m.name);
  return labels;
}

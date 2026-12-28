import "server-only";
import { postSource } from "@/lib/ledger/shadow";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { writeAudit } from "@/lib/audit";
import { reserveRefs } from "@/lib/sequence";
import { toData } from "@/modules/products/service";
import { MEASURE_CURRENCY, perMainRates, rateRowOn, toBase } from "@/lib/fx";
import { recordHandCosts } from "@/modules/products/cost-change";
import { normalizeName } from "./coerce";
import type { ImportResource } from "./fields";
import type { ImportPlan, PlannedRow } from "./plan";

// ---------------------------------------------------------------------------
// The commit (spec §9).
//
// One transaction, and a CONSTANT number of statements however many rows there
// are. Nothing is validated here — the plan did that, over the same rows, with
// nothing written. By the time we get here the only question left is how few
// round trips it takes.
//
// Two round trips more than the theoretical minimum, because `createMany`
// cannot return ids and we need them for the join rows. Generating cuids in
// application code to avoid that would put a second id format in the Product
// table forever, which is a permanent cost to save one query.
// ---------------------------------------------------------------------------

export type CommitArgs = {
  resource: ImportResource;
  plan: ImportPlan;
  /** Where opening quantities land (D57). Required once any row carries one. */
  warehouseId?: string;
  fileName: string;
};

export type CommitResult = {
  created: number;
  failed: number;
  skipped: number;
  manufacturersCreated: number;
  categoriesCreated: number;
  stockRows: number;
};

type ReadyRow = Extract<PlannedRow, { status: "ready" }>;

export async function commitImport(args: CommitArgs): Promise<CommitResult> {
  await enforce("data:import");
  await enforce(args.resource.permission);

  const ready = args.plan.rows.filter((row): row is ReadyRow => row.status === "ready");
  const withStock = ready.filter((row) => row.quantity && row.quantity !== "0");

  // D59: an opening quantity is a stock write, so it needs the receiving
  // permission on top. Re-checked here and not only in the mapping screen — a
  // filtered dropdown is a courtesy, not a guard.
  if (withStock.length > 0) {
    await enforce("stock:adjust");
    if (!args.warehouseId) throw new Error("A warehouse is required for opening stock");
  }

  const user = await getCurrentUser();

  const result = await prisma.$transaction(async (tx) => {
    // 1. Reference numbers, in one locked round trip (§9.1).
    const needRefs = ready.filter((row) => !row.input.ref?.trim());
    const generated = await reserveRefs(tx, "product", needRefs.length);
    needRefs.forEach((row, index) => {
      row.input.ref = generated[index];
    });

    // 2 & 3. The relations that do not exist yet. `skipDuplicates` covers a
    //        concurrent import that created the same brand a moment ago.
    if (args.plan.newManufacturers.length > 0) {
      await tx.manufacturer.createMany({
        data: args.plan.newManufacturers.map((name) => ({ name })),
        skipDuplicates: true,
      });
    }
    if (args.plan.newCategories.length > 0) {
      await tx.productCategory.createMany({
        data: args.plan.newCategories.map((name) => ({ name })),
        skipDuplicates: true,
      });
    }

    // 4. Resolve every name in play to an id, in two queries.
    const manufacturerNames = new Set(
      ready.map((row) => row.manufacturerName).filter(Boolean) as string[],
    );
    const categoryNames = new Set(ready.flatMap((row) => row.categoryNames));

    const manufacturers = await idsByName(
      manufacturerNames,
      () => tx.manufacturer.findMany({ select: { id: true, name: true } }),
    );
    const categories = await idsByName(categoryNames, () =>
      tx.productCategory.findMany({ select: { id: true, name: true } }),
    );

    // 5. The products themselves.
    const perMain = await perMainRates(tx);
    const mainRate = (await rateRowOn(MEASURE_CURRENCY, new Date(), tx))?.rate ?? null;
    await tx.product.createMany({
      data: ready.map((row) => ({
        ref: row.input.ref!,
        ...toData(row.input, perMain[row.input.currency] ? new Prisma.Decimal(perMain[row.input.currency]!) : null),
        // The plan may have resolved this to an id already (an override the
        // user set on the review screen); otherwise it is by name.
        manufacturerId:
          row.manufacturerId ??
          (row.manufacturerName
            ? manufacturers.get(normalizeName(row.manufacturerName)) ?? null
            : null),
      })),
    });

    // 6. Read back the ids. `createMany` cannot return them, and the refs are
    //    unique, so this is exact rather than a guess.
    const refs = ready.map((row) => row.input.ref!);
    const created = await tx.product.findMany({
      where: { ref: { in: refs } },
      select: { id: true, ref: true },
    });
    const idByRef = new Map(created.map((row) => [row.ref, row.id]));

    // 6b. Typed costs: one ProductCostChange each, in the main currency.
    await recordHandCosts(
      tx,
      ready.flatMap((row) => {
        const productId = idByRef.get(row.input.ref!);
        if (!productId || row.input.costPriceMain == null) return [];
        return [
          { productId, costMain: new Prisma.Decimal(row.input.costPriceMain).toDecimalPlaces(6) },
        ];
      }),
      "IMPORT",
      user?.id ?? null,
    );

    // 7. Category joins.
    const joins = ready.flatMap((row) => {
      const productId = idByRef.get(row.input.ref!);
      if (!productId) return [];
      return row.categoryNames
        .map((name) => categories.get(normalizeName(name)))
        .filter((categoryId): categoryId is string => !!categoryId)
        .map((categoryId) => ({ productId, categoryId }));
    });
    if (joins.length > 0) {
      await tx.productCategoryOnProduct.createMany({ data: joins, skipDuplicates: true });
    }

    // 8 & 9. Opening stock (§9.2). Written in bulk rather than through
    //        `applyMovement`, because every branch of that function has a
    //        statically known answer here: these products were created three
    //        statements ago, so the current level is zero, `qtyAfter` is the
    //        delta, the negative check cannot fail, and the upsert is an
    //        insert. The ROWS are identical — see the equivalence test.
    let stockRows = 0;
    if (withStock.length > 0 && args.warehouseId) {
      const entries = withStock.flatMap((row) => {
        const productId = idByRef.get(row.input.ref!);
        if (!productId) return [];
        return [
          {
            productId,
            quantity: new Prisma.Decimal(row.quantity!),
            unitCostMain: row.unitCost ? new Prisma.Decimal(row.unitCost).toDecimalPlaces(6) : null,
          },
        ];
      });

      await tx.stockLevel.createMany({
        data: entries.map((entry) => ({
          productId: entry.productId,
          warehouseId: args.warehouseId!,
          quantity: entry.quantity,
        })),
      });
      const movements = await tx.stockMovement.createManyAndReturn({
        select: { id: true },
        data: entries.map((entry) => ({
          productId: entry.productId,
          warehouseId: args.warehouseId!,
          type: "INITIAL" as const,
          qtyDelta: entry.quantity,
          qtyAfter: entry.quantity,
          unitCost: entry.unitCostMain && mainRate ? toBase(entry.unitCostMain, mainRate) : null,
          unitCostMain: entry.unitCostMain,
          userId: user?.id ?? null,
        })),
      });
      // Opening stock is a journal source of its own (books 2d, Decision 13).
      for (const m of movements) await postSource(tx, "STOCK_MOVEMENT", m.id, { createdById: user?.id ?? null });
      stockRows = entries.length;
    }

    const outcome: CommitResult = {
      created: ready.length,
      failed: args.plan.counts.failed,
      skipped: args.plan.counts.empty,
      manufacturersCreated: args.plan.newManufacturers.length,
      categoriesCreated: args.plan.newCategories.length,
      stockRows,
    };

    // D53: ONE row for the import, not one per product. The precedent is
    // `product.reprice`, which made the same call for the same reason — a
    // hundred audit rows would bury the fact that it was one press of one
    // button. In the same transaction, so the trail cannot outlive a rollback.
    await writeAudit(tx, {
      action: "product.import",
      userId: user?.id ?? null,
      userEmail: user?.email ?? null,
      userName: user?.name ?? null,
      entityType: "Product",
      meta: { fileName: args.fileName, ...outcome },
    });

    return outcome;
    // In SHADOW every opening movement posts an entry; a big import needs the room.
  }, { timeout: 120_000, maxWait: 10_000 });

  return result;
}

/**
 * name → id for the names we care about, matched the way the plan matched them
 * (D50). Reads the whole table rather than filtering in SQL because the match
 * is on a NORMALISED name and Postgres has no index on that; these tables are
 * hundreds of rows, not millions.
 */
async function idsByName(
  names: Set<string>,
  load: () => Promise<{ id: string; name: string }[]>,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  if (names.size === 0) return ids;

  const wanted = new Set([...names].map(normalizeName));
  for (const row of await load()) {
    const key = normalizeName(row.name);
    if (wanted.has(key) && !ids.has(key)) ids.set(key, row.id);
  }
  return ids;
}

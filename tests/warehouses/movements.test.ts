import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec, makeProduct, makeWarehouse } from "../helpers/fixtures";
import {
  adjustStock,
  applyMovement,
  createTransfer,
  receiveStock,
  StockError,
} from "@/modules/warehouses/service";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// The stock ledger invariants (architecture §14). `applyMovement` is the ONLY
// place a count changes, so everything here targets it and the operations that
// wrap it. These are the assertions that catch a silent inventory corruption —
// the class of bug that is invisible until someone counts the shelf.
// ---------------------------------------------------------------------------

async function levelOf(productId: string, warehouseId: string) {
  const level = await prisma.stockLevel.findUnique({
    where: { productId_warehouseId: { productId, warehouseId } },
    select: { quantity: true },
  });
  return level?.quantity ?? null;
}

describe("stock ledger", () => {
  beforeEach(async () => {
    await resetDb();
  });

  describe("applyMovement", () => {
    it("creates the balance row on the first movement and writes qtyAfter", async () => {
      const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);

      const movement = await prisma.$transaction((tx) =>
        applyMovement(tx, {
          productId: product.id,
          warehouseId: warehouse.id,
          type: "INITIAL",
          qtyDelta: dec(10),
        }),
      );

      expect(movement.qtyAfter.equals(dec(10))).toBe(true);
      expect((await levelOf(product.id, warehouse.id))?.equals(dec(10))).toBe(true);
    });

    it("chains qtyAfter across a sequence of movements", async () => {
      const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
      const deltas = [dec(10), dec("5.5"), dec(-3), dec("0.5")];
      const expected = ["10", "15.5", "12.5", "13"];

      for (const [index, qtyDelta] of deltas.entries()) {
        const movement = await prisma.$transaction((tx) =>
          applyMovement(tx, {
            productId: product.id,
            warehouseId: warehouse.id,
            type: "ADJUSTMENT",
            qtyDelta,
          }),
        );
        expect(movement.qtyAfter.equals(dec(expected[index]))).toBe(true);
      }

      // The denormalized balance must equal the sum of the ledger — the whole
      // point of the pattern. If these ever diverge, every stock read is a lie.
      const rows = await prisma.stockMovement.findMany({
        where: { productId: product.id, warehouseId: warehouse.id },
        orderBy: { createdAt: "asc" },
      });
      const summed = rows.reduce((total, row) => total.plus(row.qtyDelta), new Prisma.Decimal(0));
      const balance = await levelOf(product.id, warehouse.id);
      expect(balance?.equals(summed)).toBe(true);
      expect(balance?.equals(dec(13))).toBe(true);
    });

    it("rejects a movement that would drive the balance negative", async () => {
      const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
      await prisma.$transaction((tx) =>
        applyMovement(tx, {
          productId: product.id,
          warehouseId: warehouse.id,
          type: "INITIAL",
          qtyDelta: dec(5),
        }),
      );

      await expect(
        prisma.$transaction((tx) =>
          applyMovement(tx, {
            productId: product.id,
            warehouseId: warehouse.id,
            type: "SALE_OUT",
            qtyDelta: dec("-5.001"),
          }),
        ),
      ).rejects.toThrow(StockError);

      // Nothing partially applied: still 5 on hand, still one ledger row.
      expect((await levelOf(product.id, warehouse.id))?.equals(dec(5))).toBe(true);
      expect(await prisma.stockMovement.count()).toBe(1);
    });

    it("allows a movement down to exactly zero", async () => {
      const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
      await prisma.$transaction(async (tx) => {
        await applyMovement(tx, {
          productId: product.id,
          warehouseId: warehouse.id,
          type: "INITIAL",
          qtyDelta: dec("7.25"),
        });
        await applyMovement(tx, {
          productId: product.id,
          warehouseId: warehouse.id,
          type: "SALE_OUT",
          qtyDelta: dec("-7.25"),
        });
      });

      expect((await levelOf(product.id, warehouse.id))?.equals(dec(0))).toBe(true);
    });

    it("keeps balances independent per warehouse", async () => {
      const [product, a, b] = await Promise.all([makeProduct(), makeWarehouse(), makeWarehouse()]);
      await prisma.$transaction(async (tx) => {
        await applyMovement(tx, { productId: product.id, warehouseId: a.id, type: "INITIAL", qtyDelta: dec(10) });
        await applyMovement(tx, { productId: product.id, warehouseId: b.id, type: "INITIAL", qtyDelta: dec(3) });
      });

      expect((await levelOf(product.id, a.id))?.equals(dec(10))).toBe(true);
      expect((await levelOf(product.id, b.id))?.equals(dec(3))).toBe(true);

      // A warehouse with no stock must not be able to ship the other's goods.
      await expect(
        prisma.$transaction((tx) =>
          applyMovement(tx, { productId: product.id, warehouseId: b.id, type: "SALE_OUT", qtyDelta: dec(-4) }),
        ),
      ).rejects.toThrow(StockError);
    });
  });

  describe("receiveStock / adjustStock", () => {
    it("requires stock:adjust to receive, and stock:adjust-count to correct", async () => {
      const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
      await asUser(["stock:read"]);

      await expect(
        receiveStock({ productId: product.id, warehouseId: warehouse.id, quantity: "5", initial: false }),
      ).rejects.toThrow(ForbiddenError);
      await expect(
        adjustStock({
          productId: product.id,
          warehouseId: warehouse.id,
          direction: "DECREASE",
          quantity: "1",
          reasonCode: "LOSS",
          reason: "Gone",
        }),
      ).rejects.toThrow(ForbiddenError);
      expect(await prisma.stockMovement.count()).toBe(0);
    });

    it("records the acting user on the movement", async () => {
      const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
      const user = await asUser(["stock:adjust"]);

      const movement = await receiveStock({
        productId: product.id,
        warehouseId: warehouse.id,
        quantity: "4",
        initial: true,
      });

      expect(movement.userId).toBe(user.id);
      expect(movement.type).toBe("INITIAL");
      expect(movement.sourceType).toBe("MANUAL");
    });

    it("a stock adjustment records the product cost", async () => {
      const [costed, uncosted, warehouse] = await Promise.all([
        makeProduct({ costPriceMain: dec("12.5") }),
        makeProduct({ costPriceMain: null }),
        makeWarehouse(),
      ]);
      await asUser(["stock:adjust", "stock:adjust-count"]);
      for (const p of [costed, uncosted]) {
        await receiveStock({ productId: p.id, warehouseId: warehouse.id, quantity: "5", initial: false });
      }
      const adjust = (productId: string) =>
        adjustStock({
          productId, warehouseId: warehouse.id, direction: "DECREASE", quantity: "2",
          reasonCode: "DAMAGE", reason: "Broken in the shelf",
        });

      const a = await adjust(costed.id);
      const b = await adjust(uncosted.id);

      expect(a.unitCostMain?.toFixed(2)).toBe("12.50");
      expect(b.unitCostMain).toBeNull();
      const after = await prisma.product.findUniqueOrThrow({ where: { id: costed.id }, select: { costPriceMain: true } });
      expect(after.costPriceMain?.toFixed(2)).toBe("12.50");
    });

    it("a decrease larger than the on-hand quantity is refused", async () => {
      const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
      await asUser(["stock:adjust", "stock:adjust-count"]);
      await receiveStock({ productId: product.id, warehouseId: warehouse.id, quantity: "2", initial: false });

      await expect(
        adjustStock({
          productId: product.id,
          warehouseId: warehouse.id,
          direction: "DECREASE",
          quantity: "3",
          reasonCode: "LOSS",
          reason: "Cannot find them",
        }),
      ).rejects.toThrow(StockError);
      expect((await levelOf(product.id, warehouse.id))?.equals(dec(2))).toBe(true);
    });
  });

  describe("createTransfer", () => {
    it("moves stock between warehouses and writes an OUT + IN pair per line", async () => {
      const [product, from, to] = await Promise.all([makeProduct(), makeWarehouse(), makeWarehouse()]);
      await asSuperAdmin();
      await receiveStock({ productId: product.id, warehouseId: from.id, quantity: "10", initial: false });

      const transfer = await createTransfer({
        fromWarehouseId: from.id,
        toWarehouseId: to.id,
        lines: [{ productId: product.id, quantity: "4" }],
      });

      expect((await levelOf(product.id, from.id))?.equals(dec(6))).toBe(true);
      expect((await levelOf(product.id, to.id))?.equals(dec(4))).toBe(true);

      const legs = await prisma.stockMovement.findMany({
        where: { transferId: transfer.id },
        orderBy: { type: "asc" },
      });
      expect(legs.map((leg) => leg.type).sort()).toEqual(["TRANSFER_IN", "TRANSFER_OUT"]);
      expect(legs.every((leg) => leg.sourceId === transfer.id)).toBe(true);
    });

    it("rolls the WHOLE transfer back when a later line has insufficient stock", async () => {
      // The invariant that matters most here: a multi-line transfer is atomic.
      // A partial transfer would move goods that were never received.
      const [plentiful, scarce, from, to] = await Promise.all([
        makeProduct(),
        makeProduct(),
        makeWarehouse(),
        makeWarehouse(),
      ]);
      await asSuperAdmin();
      await receiveStock({ productId: plentiful.id, warehouseId: from.id, quantity: "10", initial: false });
      await receiveStock({ productId: scarce.id, warehouseId: from.id, quantity: "1", initial: false });

      await expect(
        createTransfer({
          fromWarehouseId: from.id,
          toWarehouseId: to.id,
          lines: [
            { productId: plentiful.id, quantity: "5" }, // fine
            { productId: scarce.id, quantity: "99" }, // fails
          ],
        }),
      ).rejects.toThrow(StockError);

      // The first line must NOT have been applied, and no header/lines persisted.
      expect((await levelOf(plentiful.id, from.id))?.equals(dec(10))).toBe(true);
      expect(await levelOf(plentiful.id, to.id)).toBeNull();
      expect(await prisma.stockTransfer.count()).toBe(0);
      expect(await prisma.stockTransferLine.count()).toBe(0);
      expect(await prisma.stockMovement.count()).toBe(2); // only the two receipts
    });

    it("refuses a transfer to the same warehouse", async () => {
      const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
      await asSuperAdmin();
      await receiveStock({ productId: product.id, warehouseId: warehouse.id, quantity: "5", initial: false });

      await expect(
        createTransfer({
          fromWarehouseId: warehouse.id,
          toWarehouseId: warehouse.id,
          lines: [{ productId: product.id, quantity: "1" }],
        }),
      ).rejects.toThrow(StockError);
    });

    it("requires stock:transfer", async () => {
      const [product, from, to] = await Promise.all([makeProduct(), makeWarehouse(), makeWarehouse()]);
      await asSuperAdmin();
      await receiveStock({ productId: product.id, warehouseId: from.id, quantity: "5", initial: false });

      await asUser(["stock:adjust", "stock:read"]);
      await expect(
        createTransfer({
          fromWarehouseId: from.id,
          toWarehouseId: to.id,
          lines: [{ productId: product.id, quantity: "1" }],
        }),
      ).rejects.toThrow(ForbiddenError);
    });
  });
});

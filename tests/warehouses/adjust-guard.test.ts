import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec, makeProduct, makeWarehouse } from "../helpers/fixtures";
import { adjustStock, receiveStock } from "@/modules/warehouses/service";
import { adjustStockSchema } from "@/modules/warehouses/schema";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// The adjustment guard.
//
// A correction to a stock count is the one write in the module with NO document
// behind it — nothing to check it against, and nothing that disagrees when it
// is wrong. Three things stand in its way, and each is tested for the failure
// it exists to prevent:
//
//   1. its own permission, so it can be withheld from everyone who merely
//      receives goods;
//   2. a reason — coded so the corrections can be counted, and written so this
//      one can be explained;
//   3. a stated direction with a strictly positive amount, so "remove three"
//      can never be typed as "add three".
// ---------------------------------------------------------------------------

const base = {
  productId: "p",
  warehouseId: "w",
  direction: "DECREASE" as const,
  quantity: "3",
  reasonCode: "DAMAGE" as const,
  reason: "Two boxes crushed by the forklift",
};

describe("adjustment validation", () => {
  it("requires a note, not just a code", () => {
    // The code says what KIND of thing happened; only the note says what
    // happened. Optional until now — which is how a −40 with no explanation
    // was possible.
    const parsed = adjustStockSchema.safeParse({ ...base, reason: "   " });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].message).toBe("REQUIRED");
  });

  it("requires a reason code, and refuses one outside the vocabulary", () => {
    expect(adjustStockSchema.safeParse({ ...base, reasonCode: undefined }).success).toBe(
      false,
    );
    expect(
      adjustStockSchema.safeParse({ ...base, reasonCode: "BECAUSE" }).success,
    ).toBe(false);
  });

  it("requires a direction and will not invent one", () => {
    // No default anywhere in the stack: an unstated direction fails here
    // rather than resolving to whichever one the form happened to render.
    const parsed = adjustStockSchema.safeParse({ ...base, direction: undefined });
    expect(parsed.success).toBe(false);
  });

  it("refuses a negative amount", () => {
    // The failure this catches: "-5" typed into the box AND "Decrease" picked.
    // Multiplied together that is +5 — stock ADDED by someone certain they had
    // removed it. A positive-only amount makes the pair impossible to express.
    expect(adjustStockSchema.safeParse({ ...base, quantity: "-5" }).success).toBe(false);
    expect(adjustStockSchema.safeParse({ ...base, quantity: "0" }).success).toBe(false);
    expect(adjustStockSchema.safeParse({ ...base, quantity: "" }).success).toBe(false);
  });

  it("accepts a well-formed correction in either direction", () => {
    expect(adjustStockSchema.safeParse(base).success).toBe(true);
    expect(
      adjustStockSchema.safeParse({ ...base, direction: "INCREASE" }).success,
    ).toBe(true);
  });
});

describe("adjustStock", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  async function stocked(quantity: string) {
    const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
    await prisma.stockLevel.create({
      data: { productId: product.id, warehouseId: warehouse.id, quantity: dec(quantity) },
    });
    return { product, warehouse };
  }

  it("composes the signed delta from the direction, not from the typed sign", async () => {
    const { product, warehouse } = await stocked("120");

    await adjustStock({
      productId: product.id,
      warehouseId: warehouse.id,
      direction: "DECREASE",
      quantity: "3",
      reasonCode: "DAMAGE",
      reason: "Crushed",
    });

    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { productId: product.id },
    });
    expect(movement.qtyDelta.toString()).toBe("-3");
    expect(movement.qtyAfter.toString()).toBe("117");
    expect(movement.type).toBe("ADJUSTMENT");
    expect(movement.reasonCode).toBe("DAMAGE");
    expect(movement.reason).toBe("Crushed");

    const level = await prisma.stockLevel.findFirstOrThrow({
      where: { productId: product.id },
    });
    expect(level.quantity.toString()).toBe("117");
  });

  it("adds on INCREASE", async () => {
    const { product, warehouse } = await stocked("10");
    await adjustStock({
      productId: product.id,
      warehouseId: warehouse.id,
      direction: "INCREASE",
      quantity: "5",
      reasonCode: "RECOUNT",
      reason: "Found a box behind the shelf",
    });
    const level = await prisma.stockLevel.findFirstOrThrow({
      where: { productId: product.id },
    });
    expect(level.quantity.toString()).toBe("15");
  });

  it("still refuses to drive stock below zero", async () => {
    // Untouched by the guard work: an existing, deliberate policy.
    const { product, warehouse } = await stocked("2");
    await expect(
      adjustStock({
        productId: product.id,
        warehouseId: warehouse.id,
        direction: "DECREASE",
        quantity: "5",
        reasonCode: "LOSS",
        reason: "Cannot find them",
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
  });

  it("corrects a mistake with a new opposing row, leaving the first in place", async () => {
    // Append-only: the ledger shows both what was done and what undid it.
    const { product, warehouse } = await stocked("100");
    const args = {
      productId: product.id,
      warehouseId: warehouse.id,
      reasonCode: "CORRECTION" as const,
      reason: "Reversing the previous line",
    };
    await adjustStock({ ...args, direction: "DECREASE", quantity: "10" });
    await adjustStock({ ...args, direction: "INCREASE", quantity: "10" });

    const movements = await prisma.stockMovement.findMany({
      where: { productId: product.id },
      orderBy: { createdAt: "asc" },
    });
    expect(movements).toHaveLength(2);
    expect(movements.map((m) => m.qtyDelta.toString())).toEqual(["-10", "10"]);
    const level = await prisma.stockLevel.findFirstOrThrow({
      where: { productId: product.id },
    });
    expect(level.quantity.toString()).toBe("100");
  });
});

describe("adjustment permission", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("refuses a holder of stock:adjust who lacks stock:adjust-count", async () => {
    // The whole point of the split: unloading the truck and asserting a count
    // are different acts, and the second can now be withheld.
    await asSuperAdmin();
    const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);

    await asUser(["stock:read", "stock:adjust"]);
    await expect(
      adjustStock({
        productId: product.id,
        warehouseId: warehouse.id,
        direction: "INCREASE",
        quantity: "5",
        reasonCode: "OPENING",
        reason: "Opening count",
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // …while receiving, which that permission IS for, still works — and still
    // needs no note, because the goods themselves are the explanation.
    await expect(
      receiveStock({
        productId: product.id,
        warehouseId: warehouse.id,
        quantity: "5",
        initial: false,
      }),
    ).resolves.toBeDefined();
  });

  it("allows a holder of stock:adjust-count", async () => {
    await asSuperAdmin();
    const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);

    await asUser(["stock:read", "stock:adjust-count"]);
    await expect(
      adjustStock({
        productId: product.id,
        warehouseId: warehouse.id,
        direction: "INCREASE",
        quantity: "5",
        reasonCode: "OPENING",
        reason: "Opening count",
      }),
    ).resolves.toBeDefined();
  });
});

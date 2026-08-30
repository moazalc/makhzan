import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { getAvailabilityFor } from "@/modules/products/availability";
import { searchSellableProducts } from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// "Available" — the one figure the products list and the order picker both put
// in front of a salesperson, now computed in one place
// (modules/products/availability.ts) instead of once per screen.
//
// What the arithmetic has to keep true:
//   • on-hand is the sum across warehouses, and the breakdown behind the ⓘ
//     names the warehouses that actually hold something;
//   • available is on-hand MINUS what confirmed sale orders are holding — a
//     part that is entirely spoken for reads as zero, not as "in stock";
//   • only CONFIRMED SALE orders reserve. A draft is a quote nobody has
//     committed to, and a purchase order brings stock in rather than out.
// ---------------------------------------------------------------------------

async function stock(productId: string, warehouseId: string, quantity: string) {
  await prisma.stockLevel.create({
    data: { productId, warehouseId, quantity: dec(quantity) },
  });
}

async function order(
  productId: string,
  customerId: string,
  quantity: string,
  over: { status?: "DRAFT" | "CONFIRMED"; direction?: "SALE" | "PURCHASE"; ref?: string } = {},
) {
  return prisma.order.create({
    data: {
      ref: over.ref ?? `SO-${productId.slice(-4)}-${quantity}`,
      direction: over.direction ?? "SALE",
      status: over.status ?? "CONFIRMED",
      customerId,
      currency: "LYD",
      lines: {
        create: [{ productId, description: "line", quantity: dec(quantity), unitPrice: dec(10) }],
      },
    },
  });
}

describe("product availability", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("sums on-hand across warehouses and breaks it down by name", async () => {
    const product = await makeProduct();
    const beta = await makeWarehouse({ name: "ب", nameEn: "Beta" });
    const alpha = await makeWarehouse({ name: "أ", nameEn: "Alpha" });
    await stock(product.id, beta.id, "4");
    await stock(product.id, alpha.id, "6");

    const position = (await getAvailabilityFor([product.id])).get(product.id)!;

    expect(position.onHand).toBe("10");
    expect(position.available).toBe("10");
    expect(position.warehouses.map((w) => w.name)).toEqual(["أ", "ب"]);
    expect(position.warehouses.map((w) => w.quantity)).toEqual(["6", "4"]);
  });

  it("drops warehouses holding nothing from the breakdown", async () => {
    const product = await makeProduct();
    const full = await makeWarehouse();
    const empty = await makeWarehouse();
    await stock(product.id, full.id, "3");
    await stock(product.id, empty.id, "0");

    const position = (await getAvailabilityFor([product.id])).get(product.id)!;

    expect(position.onHand).toBe("3");
    expect(position.warehouses).toHaveLength(1);
    expect(position.warehouses[0].id).toBe(full.id);
  });

  it("subtracts what confirmed sale orders hold, and names them", async () => {
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    const customer = await makeThirdParty({ name: "زبون" });
    await stock(product.id, warehouse.id, "10");
    const held = await order(product.id, customer.id, "4");

    const position = (await getAvailabilityFor([product.id])).get(product.id)!;

    expect(position.onHand).toBe("10");
    expect(position.reserved).toBe("4");
    expect(position.available).toBe("6");
    expect(position.reservations).toEqual([
      {
        orderId: held.id,
        orderRef: held.ref,
        customerName: "زبون",
        quantity: "4",
      },
    ]);
  });

  it("aggregates several lines of the same order into one reservation", async () => {
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    const customer = await makeThirdParty();
    await stock(product.id, warehouse.id, "10");
    const held = await order(product.id, customer.id, "2");
    await prisma.orderLine.create({
      data: {
        orderId: held.id,
        productId: product.id,
        description: "line",
        quantity: dec(3),
        unitPrice: dec(10),
      },
    });

    const position = (await getAvailabilityFor([product.id])).get(product.id)!;

    expect(position.reservations).toHaveLength(1);
    expect(position.reservations[0].quantity).toBe("5");
    expect(position.available).toBe("5");
  });

  it("ignores drafts and purchase orders", async () => {
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    const party = await makeThirdParty();
    await stock(product.id, warehouse.id, "10");
    await order(product.id, party.id, "4", { status: "DRAFT", ref: "SO-draft" });
    await order(product.id, party.id, "7", { direction: "PURCHASE", ref: "PO-1" });

    const position = (await getAvailabilityFor([product.id])).get(product.id)!;

    expect(position.reserved).toBe("0");
    expect(position.available).toBe("10");
    expect(position.reservations).toEqual([]);
  });

  it("goes negative rather than pretending, when more is sold than is held", async () => {
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    const customer = await makeThirdParty();
    await stock(product.id, warehouse.id, "2");
    await order(product.id, customer.id, "5");

    const position = (await getAvailabilityFor([product.id])).get(product.id)!;

    expect(position.available).toBe("-3");
  });

  it("answers for a product with no stock at all", async () => {
    const product = await makeProduct();

    const position = (await getAvailabilityFor([product.id])).get(product.id)!;

    expect(position).toEqual({
      onHand: "0",
      reserved: "0",
      available: "0",
      warehouses: [],
      reservations: [],
    });
  });

  it("keeps products apart", async () => {
    const [one, two] = [await makeProduct(), await makeProduct()];
    const warehouse = await makeWarehouse();
    await stock(one.id, warehouse.id, "5");
    await stock(two.id, warehouse.id, "9");

    const positions = await getAvailabilityFor([one.id, two.id]);

    expect(positions.get(one.id)!.onHand).toBe("5");
    expect(positions.get(two.id)!.onHand).toBe("9");
  });

  // The whole point of the shared helper: the figure on the products list and
  // the figure in the order picker are the same figure.
  it("agrees with what the order picker shows", async () => {
    const product = await makeProduct({ forSale: true });
    const warehouse = await makeWarehouse();
    const customer = await makeThirdParty();
    await stock(product.id, warehouse.id, "10");
    await order(product.id, customer.id, "4");

    const { rows } = await searchSellableProducts({ page: 1 });
    const picker = rows.find((row) => row.id === product.id)!;
    const position = (await getAvailabilityFor([product.id])).get(product.id)!;

    expect(picker.onHand).toBe(position.onHand);
    expect(picker.reserved).toBe(position.reserved);
    expect(picker.available).toBe(position.available);
    expect(picker.warehouses).toEqual(position.warehouses);
    expect(picker.reservations).toEqual(position.reservations);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeWarehouse } from "../helpers/fixtures";
import { getWarehouseFigures } from "@/modules/warehouses/service";

describe("warehouse list figures", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("warehouse value is in dollars", async () => {
    const warehouse = await makeWarehouse();
    const first = await makeProduct({ costPriceBase: dec(70), costPriceMain: dec(10) });
    await prisma.stockLevel.create({
      data: { productId: first.id, warehouseId: warehouse.id, quantity: dec(10) },
    });

    let figures = (await getWarehouseFigures([warehouse.id])).get(warehouse.id)!;
    expect(figures.value).toBe("100");
    expect(figures.uncosted).toBe(0);

    const second = await makeProduct({ costPriceBase: dec(50), costPriceMain: null });
    await prisma.stockLevel.create({
      data: { productId: second.id, warehouseId: warehouse.id, quantity: dec(5) },
    });

    figures = (await getWarehouseFigures([warehouse.id])).get(warehouse.id)!;
    expect(figures.uncosted).toBe(1);
  });
});

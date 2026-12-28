import { beforeEach, describe, expect, it } from "vitest";
import { searchPurchasableProducts, searchSellableProducts } from "@/modules/invoices/service";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct } from "../helpers/fixtures";

// Both pickers hand the builders the dollar cost, never the dinar one.
describe("the product pickers' cost", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("is the stored dollar cost", async () => {
    await makeProduct({ costPriceBase: dec(500), costPriceUsd: dec(100) });
    for (const search of [searchPurchasableProducts, searchSellableProducts]) {
      const { rows } = await search({ page: 1 });
      expect(Number(rows[0].costPriceUsd)).toBe(100);
    }
  });

  it("is empty when only a dinar cost is known", async () => {
    await makeProduct({ costPriceBase: dec(500), costPriceUsd: null });
    const { rows } = await searchPurchasableProducts({ page: 1 });
    expect(rows[0].costPriceUsd).toBe("");
  });
});

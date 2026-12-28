import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { dec, makeBankAccount, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { resolveEntrySources } from "@/modules/books/sources";

beforeEach(resetDb);

async function invoice(direction: "SALE" | "PURCHASE", n: string) {
  const party = await makeThirdParty();
  return prisma.invoice.create({
    data: {
      ref: `SI-${n}`,
      number: `INV-${n}`,
      direction,
      type: "INVOICE",
      status: "VALIDATED",
      customerId: party.id,
      currency: "LYD",
      subtotal: dec(10),
      total: dec(10),
    },
  });
}

async function cashRow(ref: string) {
  const account = await makeBankAccount();
  const txn = await prisma.accountTransaction.create({
    data: { accountId: account.id, type: "INVOICE_PAYMENT_IN", ref, amountDelta: dec(10), balanceAfter: dec(10) },
  });
  return { account, txn };
}

describe("resolveEntrySources", () => {
  it("links a sale invoice and a purchase invoice", async () => {
    const sale = await invoice("SALE", "1");
    const purchase = await invoice("PURCHASE", "2");
    const [a, b] = await resolveEntrySources([
      { sourceType: "INVOICE", sourceId: sale.id },
      { sourceType: "INVOICE", sourceId: purchase.id },
    ]);
    expect(a.source).toEqual({ label: "INV-1", href: `/invoices/${sale.id}` });
    expect(b.source).toEqual({ label: "INV-2", href: `/invoices/purchases/${purchase.id}` });
  });

  it("links a cash row to its bank account with the voucher number", async () => {
    const { account, txn } = await cashRow("RV-2026-000007");
    const [row] = await resolveEntrySources([{ sourceType: "PAYMENT", sourceId: txn.id }]);
    expect(row.source).toEqual({ label: "RV-2026-000007", href: `/banking/${account.id}` });
  });

  it("links a stock movement to the product's movement log", async () => {
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    const move = await prisma.stockMovement.create({
      data: { productId: product.id, warehouseId: warehouse.id, type: "ADJUSTMENT", qtyDelta: dec(1), qtyAfter: dec(1), sourceType: "MANUAL" },
    });
    const [row] = await resolveEntrySources([{ sourceType: "STOCK_MOVEMENT", sourceId: move.id }]);
    expect(row.source).toEqual({ label: product.ref, href: `/products/${product.id}?tab=stock&view=movement` });
  });

  it("a cash row with no voucher number keeps its link", async () => {
    const account = await makeBankAccount();
    const txn = await prisma.accountTransaction.create({
      data: { accountId: account.id, type: "MANUAL_IN", amountDelta: dec(10), balanceAfter: dec(10) },
    });
    const [row] = await resolveEntrySources([{ sourceType: "MANUAL_CASH", sourceId: txn.id }]);
    expect(row.source?.href).toBe(`/banking/${account.id}`);
    expect(row.source?.label).not.toBe("MANUAL_CASH");
  });

  it("links a landed cost adjustment to its landed cost, or to the invoice once that is deleted", async () => {
    const inv = await invoice("PURCHASE", "3");
    const lc = await prisma.landedCost.create({ data: { ref: "LC-1", invoiceId: inv.id, date: new Date() } });
    const mk = (landedCostId: string | null) =>
      prisma.landedCostAdjustment.create({
        data: { invoiceId: inv.id, landedCostId, kind: "CREATE", deltaMain: dec(1), transitMain: dec(1), remainderMain: dec(0), date: new Date() },
      });
    const [a, b] = [await mk(lc.id), await mk(null)];
    const [x, y] = await resolveEntrySources([
      { sourceType: "LANDED_COST_ADJUSTMENT", sourceId: a.id },
      { sourceType: "LANDED_COST_ADJUSTMENT", sourceId: b.id },
    ]);
    expect(x.source).toEqual({ label: "LC-1", href: `/invoices/purchases/landed-costs/${lc.id}` });
    expect(y.source).toEqual({ label: "INV-3", href: `/invoices/purchases/${inv.id}` });
  });

  it("a deleted source gives a label without a link", async () => {
    const [row] = await resolveEntrySources([{ sourceType: "LANDED_COST", sourceId: "gone" }]);
    expect(row.source).toEqual({ label: "LANDED_COST", href: null });
  });

  it("no source gives null", async () => {
    const [row] = await resolveEntrySources([{ sourceType: null, sourceId: null }]);
    expect(row.source).toBeNull();
  });

  it("resolves a mixed page in input order", async () => {
    const s1 = await invoice("SALE", "11");
    const s2 = await invoice("SALE", "12");
    const c1 = await cashRow("RV-1");
    const c2 = await cashRow("RV-2");
    const rows = await resolveEntrySources([
      { sourceType: "PAYMENT", sourceId: c2.txn.id },
      { sourceType: "INVOICE", sourceId: s1.id },
      { sourceType: "PAYMENT", sourceId: c1.txn.id },
      { sourceType: "INVOICE", sourceId: s2.id },
      { sourceType: "INVOICE", sourceId: s1.id },
    ]);
    expect(rows.map((r) => r.source?.label)).toEqual(["RV-2", "INV-11", "RV-1", "INV-12", "INV-11"]);
  });
});

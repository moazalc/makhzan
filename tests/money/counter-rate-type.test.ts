import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct } from "../helpers/fixtures";
import { setupSale } from "../helpers/invoice-flow";
import { refundAtCounter, sellAtCounter } from "@/modules/invoices/service";
import { applyMovement } from "@/modules/warehouses/service";
import { runChecks } from "@/lib/reconcile/run";
import { USD_CHECKS } from "@/lib/reconcile/checks";
import { correctExchangeRate } from "@/modules/money/service";

// ---------------------------------------------------------------------------
// The counter with two rates (Phase 1c, Decision 7).
//
// A counter sale stays an LYD document. Its prices were converted from USD at
// the cash rate or, for a transfer, at the bank rate (مصرف); the invoice keeps
// which (`priceRateType`, `priceRate`) and its own bank rate difference:
// `totalUsd − round(totalBase ÷ priceRate, 2)`. Its `usdRate` stays the cash
// rate, so measurement does not move.
//
// The fixture throughout: cash 7, bank 7.5, a part listed at $100 — 700 LYD by
// cash, 750 LYD by transfer — and an LYD drawer.
// ---------------------------------------------------------------------------

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { sellAtCounterAction } = await import("@/modules/invoices/actions");

const str = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));

const rate = (type: "CASH" | "BANK", rateToBase: string, effectiveFrom = new Date()) =>
  prisma.exchangeRate.create({
    data: { currency: "USD", type, effectiveFrom, rateToBase: dec(rateToBase) },
  });

async function stock(productId: string, warehouseId: string) {
  await applyMovement(prisma, {
    productId,
    warehouseId,
    type: "ADJUSTMENT",
    qtyDelta: dec(5),
    unitCost: dec(10),
    sourceType: "ADJUSTMENT",
    sourceId: null,
    userId: null,
  });
}

async function counter({ bank = true }: { bank?: boolean } = {}) {
  await rate("CASH", "7");
  // A second earlier, so a newer rate a test types next can never tie with it
  // (rates are stamped to the millisecond).
  if (bank) await rate("BANK", "7.5", new Date(Date.now() - 1000));
  const setup = await setupSale();
  // The part is listed in USD: $100 retail, $90 bulk.
  await prisma.product.update({
    where: { id: setup.productId },
    data: { currency: "USD", retailPrice: dec("100"), sellPrice: dec("90") },
  });
  await stock(setup.productId, setup.warehouseId);
  // A second part listed in dinars: 140 LYD whichever way the customer pays.
  const lydPart = await makeProduct({ currency: "LYD", retailPrice: dec("140") });
  await stock(lydPart.id, setup.warehouseId);
  return { ...setup, lydProductId: lydPart.id };
}

type Setup = Awaited<ReturnType<typeof counter>>;

type SaleLine = { productId: string; unitPrice: string; taxRate?: string };

const sell = (
  setup: Setup,
  rateType: "CASH" | "BANK",
  lines: SaleLine[],
  extra: { shownRate?: string } = {},
) =>
  sellAtCounter({
    warehouseId: setup.warehouseId,
    accountId: setup.accountId,
    currency: "LYD",
    rateType,
    discountPct: "0",
    ...extra,
    lines: lines.map((l, i) => ({
      productId: l.productId,
      description: `Part ${i + 1}`,
      quantity: "1",
      unitPrice: l.unitPrice,
      discountPct: "0",
      taxRate: l.taxRate ?? "0",
    })),
  });

const sale = (
  setup: Setup,
  rateType: "CASH" | "BANK",
  unitPrice: string,
  { taxRate = "0" }: { taxRate?: string } = {},
) => sell(setup, rateType, [{ productId: setup.productId, unitPrice, taxRate }]);

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("counter sale with two rates", () => {
  it("a transfer counter sale is priced at the bank rate", async () => {
    const setup = await counter();

    const invoice = await sale(setup, "BANK", "750");

    expect(invoice.priceRateType).toBe("BANK");
    expect(invoice.priceRate?.toString()).toBe("7.5");
    expect(invoice.usdRate?.toString()).toBe("7");
    expect(str(invoice.totalUsd)).toBe("107.14");
    expect(str(invoice.bankRateDiffUsd)).toBe("7.14");
    const drawer = await prisma.bankAccount.findUniqueOrThrow({ where: { id: setup.accountId } });
    expect(str(drawer.balance)).toBe("750.00");
    // The gap lives on the invoice, not on its LYD→LYD payment.
    const alloc = await prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    expect(alloc.rateType).toBeNull();
    expect(alloc.bankRateDiffUsd).toBeNull();
  });

  it("a cash counter sale has no gap", async () => {
    const setup = await counter();

    const invoice = await sale(setup, "CASH", "700");

    expect(invoice.priceRateType).toBe("CASH");
    expect(invoice.priceRate?.toString()).toBe("7");
    expect(invoice.bankRateDiffUsd).toBeNull();
  });

  it("no bank rate today refuses a transfer sale", async () => {
    const setup = await counter({ bank: false });

    await expect(sale(setup, "BANK", "750")).rejects.toMatchObject({ code: "NO_BANK_RATE_TODAY" });

    expect(await prisma.invoice.count()).toBe(0);
    expect(await prisma.accountTransaction.count()).toBe(0);
    expect(await prisma.stockMovement.count({ where: { type: { not: "ADJUSTMENT" } } })).toBe(0);
  });

  it("a full counter refund cancels the bank rate difference", async () => {
    const setup = await counter();
    const invoice = await sale(setup, "BANK", "750");
    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } });

    const note = await refundAtCounter({
      invoiceId: invoice.id,
      accountId: setup.accountId,
      returnToStock: true,
      lines: [{ invoiceLineId: line.id, quantity: "1", warehouseId: setup.warehouseId }],
    });

    expect(note.priceRateType).toBe("BANK");
    expect(note.priceRate?.toString()).toBe("7.5");
    expect(str(note.bankRateDiffUsd)).toBe("7.14");
  });

  it("an LYD-listed part sold by transfer has no gap", async () => {
    const setup = await counter();

    const cash = await sell(setup, "CASH", [{ productId: setup.lydProductId, unitPrice: "140" }]);
    const transfer = await sell(setup, "BANK", [{ productId: setup.lydProductId, unitPrice: "140" }]);

    // 140 dinars either way — the bank rate never touched it.
    expect(str(transfer.totalBase)).toBe(str(cash.totalBase));
    expect(transfer.bankRateDiffUsd).toBeNull();
    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: transfer.id } });
    expect(line.bankPriced).toBe(false);
  });

  it("a mixed transfer sale carries the gap on the USD-listed line only", async () => {
    const setup = await counter();

    const invoice = await sell(setup, "BANK", [
      { productId: setup.productId, unitPrice: "750" },
      { productId: setup.lydProductId, unitPrice: "140" },
    ]);

    // 890 LYD in all; only the 750 came from the bank rate: 107.14 − 100.
    expect(str(invoice.totalBase)).toBe("890.00");
    expect(str(invoice.bankRateDiffUsd)).toBe("7.14");
    const lines = await prisma.invoiceLine.findMany({
      where: { invoiceId: invoice.id },
      orderBy: { description: "asc" },
    });
    expect(lines.map((l) => l.bankPriced)).toEqual([true, false]);
  });

  it("the bulk price at the bank rate is bank-priced too", async () => {
    const setup = await counter();

    const invoice = await sale(setup, "BANK", "675");

    // $90 × 7.5 = 675: 96.43 − 90.
    expect(str(invoice.bankRateDiffUsd)).toBe("6.43");
  });

  it("a hand-typed price on a USD-listed line is not bank-priced", async () => {
    const setup = await counter();

    const invoice = await sale(setup, "BANK", "740");

    expect(invoice.bankRateDiffUsd).toBeNull();
    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    expect(line.bankPriced).toBe(false);
  });

  it("a cash sale at the converted price is not bank-priced", async () => {
    const setup = await counter();

    const invoice = await sale(setup, "CASH", "700");

    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    expect(line.bankPriced).toBe(false);
  });

  it("a full refund of a mixed transfer sale cancels the gap", async () => {
    const setup = await counter();
    const invoice = await sell(setup, "BANK", [
      { productId: setup.productId, unitPrice: "750" },
      { productId: setup.lydProductId, unitPrice: "140" },
    ]);
    const lines = await prisma.invoiceLine.findMany({ where: { invoiceId: invoice.id } });

    const note = await refundAtCounter({
      invoiceId: invoice.id,
      accountId: setup.accountId,
      returnToStock: true,
      lines: lines.map((l) => ({ invoiceLineId: l.id, quantity: "1", warehouseId: setup.warehouseId })),
    });

    expect(str(note.bankRateDiffUsd)).toBe("7.14");
    const noteLines = await prisma.invoiceLine.findMany({
      where: { invoiceId: note.id },
      orderBy: { description: "asc" },
    });
    expect(noteLines.map((l) => l.bankPriced)).toEqual([true, false]);
  });

  it("a partial refund of only the LYD-listed line carries no gap", async () => {
    const setup = await counter();
    const invoice = await sell(setup, "BANK", [
      { productId: setup.productId, unitPrice: "750" },
      { productId: setup.lydProductId, unitPrice: "140" },
    ]);
    const lydLine = await prisma.invoiceLine.findFirstOrThrow({
      where: { invoiceId: invoice.id, productId: setup.lydProductId },
    });

    const note = await refundAtCounter({
      invoiceId: invoice.id,
      accountId: setup.accountId,
      returnToStock: true,
      lines: [{ invoiceLineId: lydLine.id, quantity: "1", warehouseId: setup.warehouseId }],
    });

    expect(note.bankRateDiffUsd).toBeNull();
  });

  it("a transfer sale priced at a bank rate the server no longer uses is refused", async () => {
    const setup = await counter();
    // The screen showed 7.5; a new bank rate was entered while the sale was open.
    await rate("BANK", "7.6");

    await expect(
      sell(setup, "BANK", [{ productId: setup.productId, unitPrice: "750" }], { shownRate: "7.5" }),
    ).rejects.toMatchObject({ code: "BANK_RATE_CHANGED" });
    expect(await prisma.invoice.count()).toBe(0);
  });

  it("the bank rate the screen showed is accepted however it is written", async () => {
    const setup = await counter();

    const invoice = await sell(setup, "BANK", [{ productId: setup.productId, unitPrice: "750" }], {
      shownRate: "7.500000",
    });

    expect(str(invoice.bankRateDiffUsd)).toBe("7.14");
  });

  it("the service refuses a transfer on a counter sale that is not in dinars", async () => {
    const setup = await counter();

    await expect(
      sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "USD",
        rateType: "BANK",
        discountPct: "0",
        lines: [
          { productId: setup.productId, description: "Part", quantity: "1", unitPrice: "100", discountPct: "0", taxRate: "0" },
        ],
      }),
    ).rejects.toMatchObject({ code: "COUNTER_MUST_BE_LYD" });
    expect(await prisma.invoice.count()).toBe(0);
  });

  it("the counter action passes the rate the screen showed, and a changed one is refused", async () => {
    const setup = await counter();
    await rate("BANK", "7.6");
    const form = new FormData();
    form.set(
      "payload",
      JSON.stringify({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "LYD",
        rateType: "BANK",
        shownRate: "7.5",
        discountPct: "0",
        lines: [
          { productId: setup.productId, description: "Part", quantity: "1", unitPrice: "750", discountPct: "0", taxRate: "0" },
        ],
      }),
    );

    const state = await sellAtCounterAction({}, form);

    expect(state.errors?._form?.[0]).toBe("BANK_RATE_CHANGED");
    expect(await prisma.invoice.count()).toBe(0);
  });

  it("the counter action refuses a non-LYD sale", async () => {
    const setup = await counter();
    const form = new FormData();
    form.set(
      "payload",
      JSON.stringify({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "USD",
        rateType: "CASH",
        discountPct: "0",
        lines: [
          { productId: setup.productId, description: "Part", quantity: "1", unitPrice: "100", discountPct: "0", taxRate: "0" },
        ],
      }),
    );

    const state = await sellAtCounterAction({}, form);

    expect(state.errors?._form?.[0]).toBe("COUNTER_MUST_BE_LYD");
    expect(await prisma.invoice.count()).toBe(0);
  });
});

describe("counter gap reconcile", () => {
  async function measure() {
    const all = await runChecks(prisma, USD_CHECKS);
    return Object.fromEntries(all.map((r) => [r.key, r]));
  }

  it("a transfer counter sale, taxed, passes the checks", async () => {
    const setup = await counter();
    // Tax so subtotalUsd + taxTotalUsd and round(totalBase ÷ usdRate) can part.
    await sale(setup, "BANK", "750", { taxRate: "3" });
    await sale(setup, "CASH", "700");

    const r = await measure();
    expect(r["usd-measure"]!.failures).toEqual([]);
    expect(r["usd-rate-missing"]!.failures).toEqual([]);
  });

  it("a mixed transfer sale and its refund pass the checks", async () => {
    const setup = await counter();
    const invoice = await sell(setup, "BANK", [
      { productId: setup.productId, unitPrice: "750", taxRate: "3" },
      { productId: setup.lydProductId, unitPrice: "140" },
    ]);
    const lines = await prisma.invoiceLine.findMany({ where: { invoiceId: invoice.id } });
    await refundAtCounter({
      invoiceId: invoice.id,
      accountId: setup.accountId,
      returnToStock: true,
      lines: lines.map((l) => ({ invoiceLineId: l.id, quantity: "1", warehouseId: setup.warehouseId })),
    });

    expect((await measure())["usd-measure"]!.failures).toEqual([]);
  });

  it("a bank-priced flag that drifts fails", async () => {
    const setup = await counter();
    const invoice = await sell(setup, "BANK", [
      { productId: setup.productId, unitPrice: "750" },
      { productId: setup.lydProductId, unitPrice: "140" },
    ]);
    // Flip the LYD-listed line to bank-priced: the stored gap no longer follows.
    await prisma.invoiceLine.updateMany({
      where: { invoiceId: invoice.id, productId: setup.lydProductId },
      data: { bankPriced: true },
    });

    expect((await measure())["usd-measure"]!.failures).toEqual([
      expect.objectContaining({ table: "Invoice", id: invoice.id, column: "bankRateDiffUsd", expected: "8.47" }),
    ]);
  });

  it("a counter gap that does not follow fails", async () => {
    const setup = await counter();
    const invoice = await sale(setup, "BANK", "750");
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { bankRateDiffUsd: invoice.bankRateDiffUsd!.plus("0.01") },
    });

    const r = await measure();
    expect(r["usd-rate-missing"]!.ok).toBe(true);
    expect(r["usd-measure"]!.failures).toEqual([
      expect.objectContaining({ table: "Invoice", id: invoice.id, column: "bankRateDiffUsd", expected: "7.14" }),
    ]);
  });

  it("a corrected cash rate keeps the counter gap in step", async () => {
    const setup = await counter();
    const invoice = await sale(setup, "BANK", "750");

    await correctExchangeRate({ id: invoice.usdRateId!, rateToBase: "7.2", note: "Typo" });

    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(str(after.totalUsd)).toBe("104.17");
    expect(str(after.bankRateDiffUsd)).toBe("4.17");
    // The price rate is the bank rate the sale was struck at; a cash correction leaves it.
    expect(after.priceRate?.toString()).toBe("7.5");
    expect((await measure())["usd-measure"]!.failures).toEqual([]);
  });

  it("a counter gap on a cash sale fails", async () => {
    const setup = await counter();
    const invoice = await sale(setup, "CASH", "700");
    await prisma.invoice.update({ where: { id: invoice.id }, data: { bankRateDiffUsd: dec("1") } });

    const r = await measure();
    expect(r["usd-measure"]!.failures).toEqual([
      expect.objectContaining({ table: "Invoice", id: invoice.id, column: "bankRateDiffUsd" }),
    ]);
  });
});

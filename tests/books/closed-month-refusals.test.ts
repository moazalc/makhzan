import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { setJournalMode } from "../helpers/ledger";
import { makeProduct, makeWarehouse } from "../helpers/fixtures";
import { makeDraftInvoice, makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { periodOf } from "@/lib/ledger/post";
import { isPeriodClosed } from "@/lib/ledger/shadow";
import { createAccount, createTransfer } from "@/modules/banking/service";
import { postManualTransaction } from "@/modules/banking/manual";
import { validateInvoice } from "@/modules/invoices/service";
import { adjustStock, receiveStock } from "@/modules/warehouses/service";

// Books 3c, Decision 13. A document dated in a closed month is refused by the
// services (Decision 2); every module's action turns that refusal into the
// code PERIOD_CLOSED, which its dictionary spells out, instead of an error page.

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const bankingActions = await import("@/modules/banking/actions");
const invoiceActions = await import("@/modules/invoices/actions");
const warehouseActions = await import("@/modules/warehouses/actions");

const TZ = "Africa/Tripoli";

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("SHADOW");
});

const close = (period: string) =>
  prisma.accountingPeriod.upsert({
    where: { period },
    create: { period, closedAt: new Date() },
    update: { closedAt: new Date() },
  });

const closeNow = () => close(periodOf(new Date(), TZ));

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

async function refusal(run: () => Promise<unknown>) {
  let caught: unknown;
  try {
    await run();
  } catch (e) {
    caught = e;
  }
  return caught;
}

const cash = (openingBalance = "10000") =>
  createAccount({ name: "صندوق", type: "CASH", currency: "LYD", isDefault: false, openingBalance });

describe("services refuse a closed month", () => {
  it("validating a sales invoice", async () => {
    const setup = await setupSale();
    const { invoice } = await makeDraftInvoice(setup);
    await closeNow();
    expect(isPeriodClosed(await refusal(() => validateInvoice(invoice.id)))).toBe(true);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe("DRAFT");
  });

  it("a stock adjustment", async () => {
    const [product, warehouse] = await Promise.all([makeProduct({ costPriceMain: "5" }), makeWarehouse()]);
    await receiveStock({ productId: product.id, warehouseId: warehouse.id, quantity: "10", initial: true, reason: "" } as never);
    await closeNow();
    const before = await prisma.stockMovement.count();
    const caught = await refusal(() =>
      adjustStock({
        productId: product.id,
        warehouseId: warehouse.id,
        direction: "DECREASE",
        quantity: "2",
        reasonCode: "DAMAGE",
        reason: "crushed",
      }),
    );
    expect(isPeriodClosed(caught)).toBe(true);
    expect(await prisma.stockMovement.count()).toBe(before);
  });

  it("a bank transfer", async () => {
    const [a, b] = await Promise.all([cash(), cash("0")]);
    await close("2026-03");
    const before = await prisma.accountTransaction.count();
    const caught = await refusal(() =>
      createTransfer({ fromAccountId: a.id, toAccountId: b.id, fromAmount: "100", date: "2026-03-10T10:00:00Z" }),
    );
    expect(isPeriodClosed(caught)).toBe(true);
    expect(await prisma.accountTransaction.count()).toBe(before);
  });

  it("a manual receipt", async () => {
    const a = await cash();
    await close("2026-03");
    const before = await prisma.accountTransaction.count();
    const caught = await refusal(() =>
      postManualTransaction({ kind: "OWNER_IN", accountId: a.id, amount: "100", date: "2026-03-10T10:00:00Z" } as never),
    );
    expect(isPeriodClosed(caught)).toBe(true);
    expect(await prisma.accountTransaction.count()).toBe(before);
  });
});

describe("actions say PERIOD_CLOSED", () => {
  it("banking: a transfer and a manual receipt", async () => {
    const [a, b] = await Promise.all([cash(), cash("0")]);
    await close("2026-03");

    const transfer = await bankingActions.createTransferAction(
      {},
      form({ fromAccountId: a.id, toAccountId: b.id, fromAmount: "100", date: "2026-03-10T10:00:00Z" }),
    );
    expect(transfer).toEqual({ errors: { _form: ["PERIOD_CLOSED"] } });

    const manual = await bankingActions.postManualTransactionAction(
      {},
      form({ kind: "OWNER_IN", accountId: a.id, amount: "100", date: "2026-03-10T10:00:00Z", externalRef: "", note: "" }),
    );
    expect(manual.errors).toEqual({ _form: ["PERIOD_CLOSED"] });
  });

  it("invoices: a payment", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 500 }]);
    await closeNow();
    const state = await invoiceActions.registerPaymentAction(
      invoice.id,
      setup.customerId,
      {},
      form({ accountId: setup.accountId, amount: "100" }),
    );
    expect(state.errors).toEqual({ _form: ["PERIOD_CLOSED"] });
    expect(await prisma.paymentAllocation.count()).toBe(0);
  });

  it("invoices: validating a draft dated in a closed month goes back to the invoice with the code", async () => {
    const setup = await setupSale();
    const { invoice } = await makeDraftInvoice(setup);
    await prisma.invoice.update({ where: { id: invoice.id }, data: { date: new Date("2026-03-28T10:00:00Z") } });
    await close("2026-03");
    const caught = await refusal(() => invoiceActions.validateInvoiceAction(invoice.id));
    expect((caught as Error).message).toBe(`NEXT_REDIRECT:/invoices/${invoice.id}?error=PERIOD_CLOSED`);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe("DRAFT");
  });

  it("warehouses: a stock adjustment", async () => {
    const [product, warehouse] = await Promise.all([makeProduct({ costPriceMain: "5" }), makeWarehouse()]);
    await receiveStock({ productId: product.id, warehouseId: warehouse.id, quantity: "10", initial: true, reason: "" } as never);
    await closeNow();
    const state = await warehouseActions.adjustStockAction(
      {},
      form({
        productId: product.id,
        warehouseId: warehouse.id,
        direction: "DECREASE",
        quantity: "2",
        reasonCode: "DAMAGE",
        reason: "crushed",
      }),
    );
    expect(state).toEqual({ errors: { _form: ["PERIOD_CLOSED"] } });
  });
});

describe("dictionaries", () => {
  it("every module that posts spells the code out in both languages", async () => {
    const { default: ar } = await import("@/lib/i18n/dictionaries/ar");
    const { default: en } = await import("@/lib/i18n/dictionaries/en");
    for (const d of [ar, en] as unknown as Array<Record<string, { errors: { PERIOD_CLOSED?: unknown } }>>) {
      for (const mod of ["banking", "invoices", "warehouses"]) {
        expect(typeof d[mod].errors.PERIOD_CLOSED).toBe("string");
      }
      expect(typeof d.money.errors.PERIOD_CLOSED).toBe("string");
    }
  });
});

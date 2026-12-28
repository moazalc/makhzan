import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { createAccount } from "@/modules/banking/service";
import { createReturn, getInvoiceCreditables, registerPayment } from "@/modules/invoices/service";
import { runChecks } from "@/lib/reconcile/run";

// ---------------------------------------------------------------------------
// A dollar debt paid in dinars: one rate, typed on the payment.
//
// The customer owes dollars until the dollars are paid. Each payment clears what
// it clears at the rate agreed that day, and the dinars go into the drawer worth
// exactly that many dollars. What they are worth later is the drawer's gain or
// loss, when they leave it (tests/banking/book-worth.test.ts).
// ---------------------------------------------------------------------------

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { registerPaymentAction, registerBulkPaymentAction, refundCreditNoteAction } = await import(
  "@/modules/invoices/actions"
);

const str = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));
const failures = async () => (await runChecks(prisma)).filter((r) => !r.ok);
const account = (id: string) => prisma.bankAccount.findUniqueOrThrow({ where: { id } });

async function usdDebt(amounts: number[] = [1000]) {
  await prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom: new Date(Date.now() - 60_000), rateToMain: perMain(7) },
  });
  const setup = await setupSale({ currency: "USD" });
  const invoices = [];
  for (const amount of amounts) {
    invoices.push((await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: amount }], "USD")).invoice);
  }
  const lyd = await createAccount({ name: "الصندوق", type: "CASH", currency: "LYD", isDefault: false });
  return { setup, invoices, lyd };
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("paying a dollar debt in dinars", () => {
  it("part payments at different rates add up to the dollar price", async () => {
    const { setup, invoices, lyd } = await usdDebt();
    const pay = (amount: string, rate: string) =>
      registerPayment({
        customerId: setup.customerId,
        accountId: lyd.id,
        rate,
        allocations: [{ invoiceId: invoices[0]!.id, amount }],
      });

    await pay("400", "7");
    expect(str((await prisma.invoice.findUniqueOrThrow({ where: { id: invoices[0]!.id } })).paidAmount)).toBe("400.00");
    await pay("600", "7.5");

    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoices[0]!.id } });
    expect(invoice.status).toBe("PAID");
    // 2,800 + 4,500 dinars, worth the $1,000 they paid off and no more.
    const drawer = await account(lyd.id);
    expect(str(drawer.balance)).toBe("7300.00");
    expect(str(drawer.bookWorthMain)).toBe("1000.00");
    const rows = await prisma.paymentAllocation.findMany({ where: { invoiceId: invoice.id } });
    expect(rows.map((r) => str(r.fxGainLossMain))).toEqual(["0.00", "0.00"]);
    expect(rows.map((r) => r.rateType)).toEqual([null, null]);
    expect(await failures()).toEqual([]);
  });

  it("asks for the rate: a payment without one is refused", async () => {
    const { setup, invoices, lyd } = await usdDebt();
    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: lyd.id,
        allocations: [{ invoiceId: invoices[0]!.id, amount: "1000" }],
      }),
    ).rejects.toMatchObject({ code: "RATE_REQUIRED" });

    const form = new FormData();
    form.set("accountId", lyd.id);
    form.set("amount", "1000");
    const state = await registerPaymentAction(invoices[0]!.id, setup.customerId, {}, form);
    expect(Object.values(state.errors ?? {}).flat()).toContain("RATE_REQUIRED");
    expect(await prisma.paymentAllocation.count()).toBe(0);
  });

  it("one payment over several invoices goes at one rate", async () => {
    const { setup, invoices, lyd } = await usdDebt([600, 400]);
    const form = new FormData();
    form.set(
      "payload",
      JSON.stringify({
        customerId: setup.customerId,
        accountId: lyd.id,
        rate: "7.5",
        allocations: [
          { invoiceId: invoices[0]!.id, amount: "600" },
          { invoiceId: invoices[1]!.id, amount: "400" },
        ],
      }),
    );
    await registerBulkPaymentAction("SALE", {}, form).catch((e: Error) => {
      if (!e.message.startsWith("NEXT_REDIRECT")) throw e;
    });

    expect(str((await account(lyd.id)).balance)).toBe("7500.00");
    expect(str((await account(lyd.id)).bookWorthMain)).toBe("1000.00");
    expect(await failures()).toEqual([]);
  });
});

describe("refunding a dollar return in dinars", () => {
  it("goes at the rate of the day it is paid back", async () => {
    const { setup, invoices, lyd } = await usdDebt([100]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rate: "7",
      allocations: [{ invoiceId: invoices[0]!.id, amount: "100" }],
    });
    const [line] = await getInvoiceCreditables(invoices[0]!.id);
    const { note } = await createReturn({
      invoiceId: invoices[0]!.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line!.lineId, quantity: "1" }],
    });

    const form = new FormData();
    form.set("accountId", lyd.id);
    form.set("amount", "50");
    form.set("rate", "8");
    expect((await refundCreditNoteAction(note.id, {}, form)).errors).toBeUndefined();

    // $50 at 8 is 400 dinars. They had come in worth $57.14, so $7.14 is lost.
    const drawer = await account(lyd.id);
    expect(str(drawer.balance)).toBe("300.00");
    expect(str(drawer.bookWorthMain)).toBe("42.86");
    const out = await prisma.accountTransaction.findFirstOrThrow({
      where: { accountId: lyd.id, amountDelta: { lt: 0 } },
    });
    expect(str(out.fxGainLossMain)).toBe("-7.14");
    expect(await failures()).toEqual([]);
  });
});

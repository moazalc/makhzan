import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeEmployee, makeExpenseCategory, makeThirdParty } from "../helpers/fixtures";
import { makeDraftInvoice, setupSale } from "../helpers/invoice-flow";
import {
  createAccount,
  createAdvance,
  createExpense,
  createLoan,
  createPayslip,
  payExpense,
  paySalary,
  repayLoan,
} from "@/modules/banking/service";
import {
  confirmOrder,
  createInvoiceFromPO,
  createPurchaseOrder,
  sellAtCounter,
  validateInvoice,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import { receiveStock } from "@/modules/warehouses/service";

// ---------------------------------------------------------------------------
// Two people (or two clicks) at the same moment. Each test holds a row the two
// actions both need, starts them, waits until both are stuck on it, then lets
// go. Without a lock taken BEFORE the read, both have already read the same
// "what is left" and both use it.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

async function together<T>(hold: (tx: Tx) => Promise<unknown>, a: () => Promise<T>, b: () => Promise<T>) {
  let both!: Promise<PromiseSettledResult<T>[]>;
  await prisma.$transaction(
    async (tx) => {
      await hold(tx);
      both = Promise.allSettled([a(), b()]);
      await new Promise((r) => setTimeout(r, 400));
    },
    { timeout: 10_000 },
  );
  return (await both).map((r) => r.status).sort();
}

const holdAccount = (id: string) => (tx: Tx) => tx.$queryRaw`SELECT 1 FROM "BankAccount" WHERE "id" = ${id} FOR UPDATE`;
const holdParty = (id: string) => (tx: Tx) => tx.$queryRaw`SELECT 1 FROM "ThirdParty" WHERE "id" = ${id} FOR UPDATE`;

const line = (productId: string, unitPrice = "100") => ({
  productId, description: "فلتر", quantity: "1", unitPrice, discountPct: "0", taxRate: "0",
});
const balance = async (id: string) => (await prisma.bankAccount.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);
const owed = async (counterpartyId: string) =>
  (await prisma.creditBalance.findMany({ where: { counterpartyId } })).map((r) => `${r.direction} ${r.balance.toFixed(2)}`);
const onShelf = async (productId: string) =>
  (await prisma.stockLevel.findFirstOrThrow({ where: { productId } })).quantity.toString();

const ONE_WINS = ["fulfilled", "rejected"];
const BOTH = ["fulfilled", "fulfilled"];

describe("two at the same moment", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("the last part is sold once", async () => {
    const s = await setupSale({ currency: "USD" });
    await receiveStock({ productId: s.productId, warehouseId: s.warehouseId, quantity: "1", initial: true });
    const sell = () =>
      sellAtCounter({ warehouseId: s.warehouseId, accountId: s.accountId, discountPct: "0", lines: [line(s.productId)] });

    const done = await together(
      (tx) => tx.$queryRaw`SELECT 1 FROM "StockLevel" WHERE "productId" = ${s.productId} FOR UPDATE`,
      sell,
      sell,
    );

    expect(done).toEqual(ONE_WINS);
    expect(await onShelf(s.productId)).toBe("0");
    expect(await balance(s.accountId)).toBe("100.00");
  });

  it("two first receipts onto an empty shelf both count", async () => {
    const s = await setupSale({ currency: "USD" });
    const receive = () => receiveStock({ productId: s.productId, warehouseId: s.warehouseId, quantity: "5", initial: true });
    const done = await together(
      (tx) => tx.$queryRaw`SELECT 1 FROM "Product" WHERE "id" = ${s.productId} FOR UPDATE`,
      receive,
      receive,
    );
    expect(done).toEqual(BOTH);
    expect(await onShelf(s.productId)).toBe("10");
  });

  it("a sale invoice issued twice is owed once", async () => {
    const s = await setupSale({ currency: "USD" });
    const { invoice } = await makeDraftInvoice(s, undefined, "USD");
    const issue = () => validateInvoice(invoice.id);
    const done = await together(
      (tx) => tx.$queryRaw`SELECT 1 FROM "Invoice" WHERE "id" = ${invoice.id} FOR UPDATE`,
      issue,
      issue,
    );
    expect(done).toEqual(ONE_WINS);
    expect(await owed(s.customerId)).toEqual(["RECEIVABLE 100.00"]);
  });

  async function vendorDraft(vendorId: string, productId: string) {
    const order = await createPurchaseOrder({
      customerId: vendorId, currency: "USD", discountPct: "0", lines: [line(productId)],
    });
    await confirmOrder(order.id);
    return (await createInvoiceFromPO(order.id)).id;
  }

  it("a supplier invoice issued twice is owed once", async () => {
    const s = await setupSale({ currency: "USD" });
    const id = await vendorDraft(s.customerId, s.productId);
    const issue = () => validateVendorInvoice(id, "V-1");
    const done = await together(
      (tx) => tx.$queryRaw`SELECT 1 FROM "Invoice" WHERE "id" = ${id} FOR UPDATE`,
      issue,
      issue,
    );
    expect(done).toEqual(ONE_WINS);
    expect(await owed(s.customerId)).toEqual(["PAYABLE 100.00"]);
  });

  it("two first invoices from a new supplier are both owed", async () => {
    const s = await setupSale({ currency: "USD" });
    const [one, two] = [await vendorDraft(s.customerId, s.productId), await vendorDraft(s.customerId, s.productId)];
    const done = await together(
      holdParty(s.customerId),
      () => validateVendorInvoice(one, "V-1"),
      () => validateVendorInvoice(two, "V-2"),
    );
    expect(done).toEqual(BOTH);
    expect(await owed(s.customerId)).toEqual(["PAYABLE 200.00"]);
  });

  const account = async () =>
    (await createAccount({ name: "الصندوق", type: "CASH", currency: "USD", isDefault: false, openingBalance: "1000" })).id;

  it("an expense is paid once", async () => {
    const accountId = await account();
    const expense = await createExpense({ categoryId: (await makeExpenseCategory()).id, accountId, amount: "100" });
    const pay = () => payExpense(expense.id, { amount: "100" });
    expect(await together(holdAccount(accountId), pay, pay)).toEqual(ONE_WINS);
    expect(await balance(accountId)).toBe("900.00");
  });

  it("a salary is paid once", async () => {
    const accountId = await account();
    const employee = await makeEmployee({ currency: "USD", baseSalary: "100" });
    const slip = await createPayslip({ employeeId: employee.id, period: "2026-12" });
    const pay = () => paySalary(slip.id, { amount: "100", accountId });
    expect(await together(holdAccount(accountId), pay, pay)).toEqual(ONE_WINS);
    expect(await balance(accountId)).toBe("900.00");
  });

  it("two advances to one employee both count", async () => {
    const [one, two] = [await account(), await account()];
    const employee = await makeEmployee({ currency: "USD" });
    const done = await together(
      (tx) => tx.$queryRaw`SELECT 1 FROM "Employee" WHERE "id" = ${employee.id} FOR NO KEY UPDATE`,
      () => createAdvance({ employeeId: employee.id, amount: "50", accountId: one }),
      () => createAdvance({ employeeId: employee.id, amount: "50", accountId: two }),
    );
    expect(done).toEqual(BOTH);
    const after = await prisma.employee.findUniqueOrThrow({ where: { id: employee.id } });
    expect(after.advanceOutstanding.toFixed(2)).toBe("100.00");
  });

  it("a loan is repaid once, even when the same person has another", async () => {
    const accountId = await account();
    const party = await makeThirdParty();
    const lend = () =>
      createLoan({ counterpartyId: party.id, direction: "RECEIVABLE", currency: "USD", principal: "100", accountId });
    const loan = await lend();
    await lend();
    const repay = () => repayLoan(loan.id, { amount: "100", accountId });
    expect(await together(holdAccount(accountId), repay, repay)).toEqual(ONE_WINS);
    expect(await balance(accountId)).toBe("900.00");
  });
});

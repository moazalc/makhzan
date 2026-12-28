import { existsSync, readdirSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { absolute } from "@/lib/storage";
import { uploadAttachment } from "@/modules/attachments/service";
import {
  createAccount,
  deleteExpense,
  getVoucherForPrint,
  postTransaction,
} from "@/modules/banking/service";
import { getOrderForPrint, registerPayment } from "@/modules/invoices/service";
import { getReorderReportForPrint, getCountSheetForPrint } from "@/modules/warehouses/service";
import { getPayslipForPrint } from "@/modules/banking/service";

// ---------------------------------------------------------------------------
// The document layer (spec §6). These are READ paths, so the interesting claims
// are not "does it render" — a component test would only re-assert JSX — but the
// three things the printable queries decide on the caller's behalf:
//
//   1. the voucher's DIRECTION, which is read off the sign of the ledger delta
//      and not off the transaction type, so a new type prints correctly;
//   2. that every printable read is behind the same permission as the screen it
//      is printed from — a print URL is a URL people share;
//   3. that a parent delete takes its attachments with it (§6.3.3 item 1),
//      which is the one WRITE this phase changed.
// ---------------------------------------------------------------------------

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngFile(name: string): File {
  const bytes = new Uint8Array(PNG.length + 32);
  bytes.set(PNG, 0);
  return new File([bytes], name);
}

function storedFileCount(): number {
  const root = absolute("attachment");
  if (!existsSync(root)) return 0;
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .length;
}

/** `postTransaction` takes the caller's transaction — it is a post-helper, not
 *  a command, so a test drives it the same way the services do. */
async function post(
  accountId: string,
  type: Parameters<typeof postTransaction>[1]["type"],
  amountDelta: string,
  description?: string,
) {
  return prisma.$transaction((tx) =>
    postTransaction(tx, { accountId, type, amountDelta: dec(amountDelta), description }),
  );
}

async function anAccount() {
  return createAccount({
    name: "الصندوق",
    type: "CASH",
    currency: "LYD",
    isDefault: false,
    openingBalance: "10000",
  });
}

describe("cash voucher", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("reads its direction off the SIGN of the movement, not the type", async () => {
    await asSuperAdmin();
    const account = await anAccount();

    const out = await post(account.id, "EXPENSE", "-250", "وقود");
    const into = await post(account.id, "ADJUSTMENT", "400", "تسوية");

    const paid = await getVoucherForPrint(out.id);
    const received = await getVoucherForPrint(into.id);

    expect(paid?.voucher.direction).toBe("OUT");
    expect(received?.voucher.direction).toBe("IN");
    // ADJUSTMENT is not an "incoming" type by name — the sign is what decided.
    expect(received?.voucher.type).toBe("ADJUSTMENT");
  });

  it("states the amount unsigned — the sign lives in the direction", async () => {
    await asSuperAdmin();
    const account = await anAccount();
    const txn = await post(account.id, "EXPENSE", "-250");

    const data = await getVoucherForPrint(txn.id);
    expect(data?.voucher.amount).toBe("250");
  });

  it("states what dinars were worth in the main currency, and nothing for the main currency itself", async () => {
    await asSuperAdmin();
    const dinars = await anAccount();
    const fromDinars = await post(dinars.id, "ADJUSTMENT", "100");
    const row = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: fromDinars.id } });
    expect((await getVoucherForPrint(fromDinars.id))?.voucher.main).toMatchObject({
      amount: row.amountDeltaMain!.toString(),
      currency: "USD",
    });

    // "USD 100 ≈ USD 100 at 1" is noise.
    const dollars = await createAccount({ name: "دولار", type: "CASH", currency: "USD", isDefault: false, openingBalance: "0" });
    const fromDollars = await post(dollars.id, "ADJUSTMENT", "100");
    expect((await getVoucherForPrint(fromDollars.id))?.voucher.main).toBeNull();
  });

  it("returns null for an id that is not a transaction", async () => {
    await asSuperAdmin();
    expect(await getVoucherForPrint("nope")).toBeNull();
  });

  it("is refused without banking:read", async () => {
    await asSuperAdmin();
    const account = await anAccount();
    const txn = await post(account.id, "ADJUSTMENT", "100");

    await asUser(["stock:read"]);
    await expect(getVoucherForPrint(txn.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  // One invoice payment writes the SAME money into two ledgers — a
  // PaymentAllocation against the invoice, and a CreditEntry settling the
  // customer's آجل receivable. Both hang off this transaction, so listing both
  // made the voucher's "Allocated" total exactly twice the cash received.
  it("lists an invoice payment once, not once per ledger it touched", async () => {
    await asSuperAdmin();
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 200 }]);

    const cashTxn = await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "200" }],
    });

    const { voucher } = (await getVoucherForPrint(cashTxn.id))!;

    // The credit leg is bookkeeping, not a second thing settled.
    expect(voucher.settles).toHaveLength(1);
    expect(voucher.settles[0].kind).toBe("INVOICE");
    const allocated = voucher.settles.reduce((sum, row) => sum + Number(row.amount), 0);
    expect(allocated).toBe(Number(voucher.amount));
  });

  // A voucher is a piece of paper somebody files and later has to find again.
  // Without a printed number the only handle on it is a cuid nobody retypes.
  it("carries a human ref, prefixed by which way the money went", async () => {
    await asSuperAdmin();
    const account = await anAccount();

    const into = await post(account.id, "ADJUSTMENT", "400");
    const out = await post(account.id, "EXPENSE", "-250");

    const received = await getVoucherForPrint(into.id);
    const paid = await getVoucherForPrint(out.id);

    expect(received?.voucher.ref).toMatch(/^RV-\d{4}-\d{4}$/);
    expect(paid?.voucher.ref).toMatch(/^PV-\d{4}-\d{4}$/);
    // Two series, each counting on its own — not one shared counter.
    expect(received?.voucher.ref).not.toBe(paid?.voucher.ref);
  });

  it("issues a distinct ref to every movement in the same series", async () => {
    await asSuperAdmin();
    const account = await anAccount();

    const refs = [];
    for (const amount of ["10", "20", "30"]) {
      refs.push((await post(account.id, "ADJUSTMENT", amount)).ref);
    }

    expect(new Set(refs).size).toBe(3);
  });
});

describe("stock reports", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("reports the shortfall back to the threshold, floored at zero", async () => {
    await asSuperAdmin();
    const warehouse = await makeWarehouse();
    const low = await makeProduct({ minStock: dec("10") });
    const exactlyAt = await makeProduct({ minStock: dec("5") });

    await prisma.stockLevel.createMany({
      data: [
        { productId: low.id, warehouseId: warehouse.id, quantity: dec("3") },
        { productId: exactlyAt.id, warehouseId: warehouse.id, quantity: dec("5") },
      ],
    });

    const { doc } = await getReorderReportForPrint();
    const byRef = new Map(doc.rows.map((r) => [r.ref, r]));

    expect(byRef.get(low.ref)?.shortfall).toBe("7");
    // At the threshold counts as low (`lte`), but nothing is owed to get back
    // to a line you are already standing on.
    expect(byRef.get(exactlyAt.ref)?.shortfall).toBe("0");
  });

  it("is not truncated to the dashboard widget's top N", async () => {
    await asSuperAdmin();
    const warehouse = await makeWarehouse();
    for (let i = 0; i < 12; i++) {
      const product = await makeProduct({ minStock: dec("10") });
      await prisma.stockLevel.create({
        data: { productId: product.id, warehouseId: warehouse.id, quantity: dec("1") },
      });
    }

    // listLowStockProducts defaults to 8; the paper copy must show all 12.
    expect((await getReorderReportForPrint()).doc.rows).toHaveLength(12);
  });

  it("counts a warehouse's shelves including the empty ones", async () => {
    await asSuperAdmin();
    const warehouse = await makeWarehouse();
    const held = await makeProduct();
    const empty = await makeProduct();
    await prisma.stockLevel.createMany({
      data: [
        { productId: held.id, warehouseId: warehouse.id, quantity: dec("4") },
        { productId: empty.id, warehouseId: warehouse.id, quantity: dec("0") },
      ],
    });

    const { doc } = await getCountSheetForPrint(warehouse.id);
    // A count that skips empty bins never finds the stock nobody booked in.
    expect(doc.rows).toHaveLength(2);
    expect(doc.warehouse?.ref).toBe(warehouse.ref);
    // Shelf order, so the counter can walk the catalogue.
    expect(doc.rows.map((r) => r.ref)).toEqual([...doc.rows.map((r) => r.ref)].sort());
  });

  it("is refused without stock:read", async () => {
    await asUser(["banking:read"]);
    await expect(getReorderReportForPrint()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getCountSheetForPrint()).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("deleting a parent takes its attachments with it", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("removes both the rows and the bytes when an expense is deleted", async () => {
    await asSuperAdmin();
    const account = await anAccount();
    const category = await prisma.expenseCategory.create({ data: { name: "نثريات" } });
    const expense = await prisma.expense.create({
      data: {
        ref: "EX0001",
        categoryId: category.id,
        accountId: account.id,
        amount: dec("100"),
        currency: "LYD",
      },
    });

    const before = storedFileCount();
    await uploadAttachment({ entityType: "Expense", entityId: expense.id }, pngFile("receipt.png"));
    expect(storedFileCount()).toBe(before + 1);

    await deleteExpense(expense.id);

    // (entityType, entityId) is not a foreign key — nothing cascades on its own.
    expect(
      await prisma.attachment.count({ where: { entityType: "Expense", entityId: expense.id } }),
    ).toBe(0);
    // `resetDb` empties the database but not the disk, so this counts rather
    // than asserting the directory is empty.
    expect(storedFileCount()).toBe(before);
  });
});

describe("printable purchase order", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("computes its totals once, and they reconcile", async () => {
    await asSuperAdmin();
    const vendor = await makeThirdParty();
    const product = await makeProduct();

    // An Order stores NO totals — every figure on the paper is derived. A
    // whole-document discount is folded into each line's net, so the printed
    // line amounts are already discounted and the gross has to be recovered
    // separately or the concession is invisible to the reader.
    const order = await prisma.order.create({
      data: {
        ref: "PO0001",
        direction: "PURCHASE",
        customerId: vendor.id,
        currency: "LYD",
        discountPct: dec("10"),
        lines: {
          create: [
            {
              productId: product.id,
              description: "فلتر",
              quantity: dec("10"),
              unitPrice: dec("100"),
              taxRate: dec("5"),
            },
          ],
        },
      },
    });

    const data = await getOrderForPrint(order.id);
    expect(data?.direction).toBe("PURCHASE");
    const doc = data!.doc;

    // 10 × 100 = 1,000 before the document discount, 900 after it.
    expect(doc.grossBeforeDiscount).toBe("1000");
    expect(doc.subtotal).toBe("900");
    expect(doc.taxTotal).toBe("45");
    // The one invariant the document itself relies on.
    expect(Number(doc.total)).toBe(Number(doc.subtotal) + Number(doc.taxTotal));
    // The product ref is resolved from the loose snapshot id, not joined.
    expect(doc.lines[0].productRef).toBe(product.ref);
  });

  it("returns null for an id that is not an order", async () => {
    await asSuperAdmin();
    expect(await getOrderForPrint("nope")).toBeNull();
  });

  it("is refused without invoices:read", async () => {
    await asUser(["stock:read"]);
    await expect(getOrderForPrint("anything")).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("printable payslip", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("nets the advance off the gross, and survives a payment that moved no cash", async () => {
    await asSuperAdmin();
    const account = await anAccount();
    const employee = await prisma.employee.create({
      data: { ref: "EM0001", name: "موظف", baseSalary: dec("2000"), currency: "LYD" },
    });
    const slip = await prisma.payslip.create({
      data: {
        ref: "PS0001",
        employeeId: employee.id,
        period: "2026-08",
        currency: "LYD",
        grossSalary: dec("2000"),
        advanceDeducted: dec("500"),
        paidAmount: dec("1500"),
      },
    });
    await prisma.salaryPayment.createMany({
      data: [
        {
          ref: "SP0001",
          payslipId: slip.id,
          accountId: account.id,
          amount: dec("1500"),
          currency: "LYD",
        },
        // A deduction-only payment recovers an advance and names NO account —
        // the nullable relation that a naive `p.account.name` would throw on.
        {
          ref: "SP0002",
          payslipId: slip.id,
          amount: dec("0"),
          advanceDeduction: dec("500"),
          currency: "LYD",
        },
      ],
    });

    const { doc } = (await getPayslipForPrint(slip.id))!;

    expect(doc.netPayable).toBe("1500");
    expect(Number(doc.netPayable)).toBe(Number(doc.grossSalary) - Number(doc.advanceDeducted));
    expect(doc.payments).toHaveLength(2);
    expect(doc.payments.map((p) => p.account)).toContain("—");
  });

  it("is refused without banking:read", async () => {
    await asUser(["stock:read"]);
    await expect(getPayslipForPrint("anything")).rejects.toBeInstanceOf(ForbiddenError);
  });
});

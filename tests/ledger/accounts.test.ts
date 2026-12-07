import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeBankAccount, makeExpenseCategory } from "../helpers/fixtures";
import {
  LedgerError,
  cashAccountId,
  ensureChart,
  systemAccountId,
} from "@/lib/ledger/accounts";
import {
  createAccount,
  createExpenseCategory,
  updateAccount,
  updateExpenseCategory,
} from "@/modules/banking/service";

beforeEach(resetDb);

describe("chart of accounts", () => {
  it("system accounts are created on first lookup and reused", async () => {
    const a = await systemAccountId(prisma, "sales");
    const b = await systemAccountId(prisma, "sales");
    expect(b).toBe(a);
    const row = await prisma.ledgerAccount.findUniqueOrThrow({ where: { id: a } });
    expect(row.code).toBe("4100");
    expect(row.type).toBe("INCOME");
    expect(row.isControl).toBe(false);
  });

  it("systemAccountId returns an existing account without writing", async () => {
    const first = await systemAccountId(prisma, "sales");
    let createMany = 0;
    const spy = {
      ledgerAccount: {
        findUnique: prisma.ledgerAccount.findUnique.bind(prisma.ledgerAccount),
        findUniqueOrThrow: prisma.ledgerAccount.findUniqueOrThrow.bind(prisma.ledgerAccount),
        createMany: (...args: Parameters<typeof prisma.ledgerAccount.createMany>) => {
          createMany++;
          return prisma.ledgerAccount.createMany(...args);
        },
      },
    } as unknown as Parameters<typeof systemAccountId>[0];
    const second = await systemAccountId(spy, "sales");
    expect(createMany).toBe(0);
    expect(second).toBe(first);
  });

  it("a new bank account gets its cash account", async () => {
    await asSuperAdmin();
    const acc = await createAccount({
      name: "صندوق دولار",
      nameEn: "USD box",
      type: "CASH",
      currency: "USD",
      isDefault: false,
    });
    const row = await prisma.ledgerAccount.findUniqueOrThrow({ where: { systemKey: `cash:${acc.id}` } });
    expect(row).toMatchObject({
      code: "1101",
      currency: "USD",
      isControl: true,
      type: "ASSET",
      name: "صندوق دولار",
      nameEn: "USD box",
    });
  });

  it("a bank account with no ledger account gets one on first lookup", async () => {
    const a = await makeBankAccount();
    const b = await makeBankAccount();
    const ra = await prisma.ledgerAccount.findUniqueOrThrow({ where: { id: await cashAccountId(prisma, a.id) } });
    const rb = await prisma.ledgerAccount.findUniqueOrThrow({ where: { id: await cashAccountId(prisma, b.id) } });
    expect(ra.code).toBe("1101");
    expect(rb.code).toBe("1102");
  });

  it("renaming a bank account renames its ledger account", async () => {
    await asSuperAdmin();
    const acc = await createAccount({ name: "قديم", nameEn: "Old", type: "CASH", currency: "LYD", isDefault: false });
    await updateAccount(acc.id, { name: "جديد", nameEn: "New", type: "CASH", currency: "LYD", isDefault: false });
    const row = await prisma.ledgerAccount.findUniqueOrThrow({ where: { systemKey: `cash:${acc.id}` } });
    expect(row.name).toBe("جديد");
    expect(row.nameEn).toBe("New");
  });

  it("changing a bank account's currency updates its ledger account", async () => {
    await asSuperAdmin();
    const acc = await createAccount({ name: "حساب", nameEn: "Acc", type: "CASH", currency: "LYD", isDefault: false });
    await cashAccountId(prisma, acc.id);
    await updateAccount(acc.id, { name: "حساب", nameEn: "Acc", type: "CASH", currency: "USD", isDefault: false });
    const row = await prisma.ledgerAccount.findUniqueOrThrow({ where: { systemKey: `cash:${acc.id}` } });
    expect(row.currency).toBe("USD");
  });

  it("a new expense category gets its account", async () => {
    await asSuperAdmin();
    const cat = await createExpenseCategory({ name: "كهرباء", nameEn: "Electricity" });
    const row = await prisma.ledgerAccount.findUniqueOrThrow({ where: { systemKey: `expense:${cat.id}` } });
    expect(row).toMatchObject({ code: "6101", type: "EXPENSE", isControl: false, name: "كهرباء", nameEn: "Electricity" });
  });

  it("renaming an expense category renames its account", async () => {
    await asSuperAdmin();
    const cat = await createExpenseCategory({ name: "كهرباء", nameEn: "Electricity" });
    await updateExpenseCategory(cat.id, { name: "ماء", nameEn: "Water" });
    const row = await prisma.ledgerAccount.findUniqueOrThrow({ where: { systemKey: `expense:${cat.id}` } });
    expect(row.name).toBe("ماء");
    expect(row.nameEn).toBe("Water");
  });

  it("an unknown bank account id is refused", async () => {
    await expect(cashAccountId(prisma, "nope")).rejects.toMatchObject({
      name: "LedgerError",
      code: "LEDGER_SOURCE_MISSING",
    });
    await expect(cashAccountId(prisma, "nope")).rejects.toBeInstanceOf(LedgerError);
    expect(await prisma.ledgerAccount.count()).toBe(0);
  });

  it("a full code range is refused", async () => {
    await prisma.ledgerAccount.create({
      data: { code: "1199", systemKey: "cash:x", name: "x", type: "ASSET", isControl: true },
    });
    const b = await makeBankAccount();
    await expect(cashAccountId(prisma, b.id)).rejects.toMatchObject({ code: "LEDGER_CODE_RANGE_FULL" });
  });

  it("ensureChart is idempotent", async () => {
    await makeBankAccount();
    await makeBankAccount();
    await makeExpenseCategory();
    expect((await ensureChart(prisma)).created).toBe(30);
    expect((await ensureChart(prisma)).created).toBe(0);
  });

  it("concurrent first lookups make one account", async () => {
    const b = await makeBankAccount();
    const [x, y] = await Promise.all([
      prisma.$transaction((tx) => cashAccountId(tx, b.id)),
      prisma.$transaction((tx) => cashAccountId(tx, b.id)),
    ]);
    expect(x).toBe(y);
    expect(await prisma.ledgerAccount.count({ where: { systemKey: { startsWith: "cash:" } } })).toBe(1);
  });
});

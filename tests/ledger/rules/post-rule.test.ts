import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../../helpers/db";
import { makeBankAccount, makeEmployee, makeExpenseCategory } from "../../helpers/fixtures";
import { expectBalanced } from "../../helpers/ledger";
import { cashAccountId, expenseAccountId, systemAccountId } from "@/lib/ledger/accounts";
import { postRule } from "@/lib/ledger/rules/post-rule";
import type { RuleEntry } from "@/lib/ledger/rules/types";

beforeEach(resetDb);

const D = (v: string) => new Prisma.Decimal(v);

describe("postRule", () => {
  it("postRule resolves system and cash accounts and posts AUTO", async () => {
    const bank = await makeBankAccount();
    const entry: RuleEntry = {
      date: new Date("2026-12-05T10:00:00Z"),
      sourceType: "TEST",
      sourceId: "t1",
      lines: [
        { account: { cash: bank.id }, side: "debit", usd: D("100"), amount: D("700"), currency: "LYD", rate: D("7"), bankAccountId: bank.id },
        { account: { system: "sales" }, side: "credit", usd: D("100"), amount: D("100"), currency: "USD", rate: D("1") },
      ],
    };
    expectBalanced(entry);
    const posted = await prisma.$transaction((tx) => postRule(tx, entry));
    const row = await prisma.journalEntry.findUniqueOrThrow({ where: { id: posted.id }, include: { lines: true } });
    expect(row.kind).toBe("AUTO");
    expect(row.sourceType).toBe("TEST");
    const cash = row.lines.find((l) => l.bankAccountId === bank.id)!;
    expect(cash.accountId).toBe(await cashAccountId(prisma, bank.id));
    expect(cash.debitMain.toFixed(2)).toBe("100.00");
    const sales = row.lines.find((l) => l.bankAccountId === null)!;
    expect(sales.accountId).toBe(await systemAccountId(prisma, "sales"));
  });

  it("the new accounts exist", async () => {
    const code = async (key: "landedCostsToPay" | "tax" | "stockDifferences") =>
      (await prisma.ledgerAccount.findUniqueOrThrow({ where: { id: await systemAccountId(prisma, key) } })).code;
    expect(await code("landedCostsToPay")).toBe("2110");
    expect(await code("tax")).toBe("2400");
    expect(await code("stockDifferences")).toBe("5200");
  });

  it("postRule resolves an expense account and writes the employee tag", async () => {
    const category = await makeExpenseCategory();
    const employee = await makeEmployee();
    const entry: RuleEntry = {
      date: new Date("2026-12-05T10:00:00Z"),
      sourceType: "TEST",
      sourceId: "t2",
      lines: [
        { account: { expense: category.id }, side: "debit", usd: D("100"), amount: D("100"), currency: "USD", rate: D("1") },
        { account: { system: "salaryAdvances" }, side: "credit", usd: D("100"), amount: D("700"), currency: "LYD", rate: D("7"), employeeId: employee.id },
      ],
    };
    expectBalanced(entry);
    const posted = await prisma.$transaction((tx) => postRule(tx, entry));
    const lines = await prisma.journalLine.findMany({ where: { entryId: posted.id } });
    const expense = lines.find((l) => l.debitMain.gt(0))!;
    expect(expense.accountId).toBe(await expenseAccountId(prisma, category.id));
    expect(expense.employeeId).toBeNull();
    expect(lines.find((l) => l.creditMain.gt(0))!.employeeId).toBe(employee.id);
  });

  it("the 2c accounts exist", async () => {
    const code = async (key: "expensesToPay" | "salariesToPay" | "cashDifferences" | "debtAdjustments") =>
      (await prisma.ledgerAccount.findUniqueOrThrow({ where: { id: await systemAccountId(prisma, key) } })).code;
    expect(await code("expensesToPay")).toBe("2120");
    expect(await code("salariesToPay")).toBe("2130");
    expect(await code("cashDifferences")).toBe("5210");
    expect(await code("debtAdjustments")).toBe("5220");
  });
});

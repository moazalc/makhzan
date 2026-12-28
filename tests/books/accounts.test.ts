import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asUser } from "../helpers/auth";
import { makeBankAccount, makeExpenseCategory } from "../helpers/fixtures";
import { cashAccountId, ensureChart, expenseAccountId, systemAccountId } from "@/lib/ledger/accounts";
import { ForbiddenError } from "@/lib/rbac/enforce";
import {
  BooksError,
  createUserAccount,
  isUserAccount,
  nextUserCode,
  postableAccounts,
  renameUserAccount,
} from "@/modules/books/accounts";
import { listAccountBalances } from "@/modules/books/ledger";

beforeEach(async () => {
  await resetDb();
});

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof BooksError) return e.code;
    throw e;
  }
  return null;
};

describe("user accounts", () => {
  it("suggests the next free code per type", async () => {
    await asUser(["journal:manual", "books:read"]);
    expect(await nextUserCode("ASSET")).toBe("1500");
    await createUserAccount({ type: "ASSET", name: "عهدة" });
    expect(await nextUserCode("ASSET")).toBe("1501");
    expect(await nextUserCode("EXPENSE")).toBe("7000");
  });

  it("creates a non-control account with a user key", async () => {
    await asUser(["journal:manual", "books:read"]);
    const made = await createUserAccount({ type: "EXPENSE", name: "إهلاك" });
    const row = await prisma.ledgerAccount.findUniqueOrThrow({ where: { id: made.id } });
    expect(row).toMatchObject({ code: "7000", systemKey: "user:7000", isControl: false, currency: null, type: "EXPENSE" });
    expect(isUserAccount(row)).toBe(true);
  });

  it("refuses a code outside the range or taken", async () => {
    await asUser(["journal:manual", "books:read"]);
    expect(await code(createUserAccount({ type: "ASSET", code: "1200", name: "x" }))).toBe("CODE_OUT_OF_RANGE");
    expect(await code(createUserAccount({ type: "ASSET", code: "abc", name: "x" }))).toBe("CODE_OUT_OF_RANGE");
    await createUserAccount({ type: "ASSET", code: "1600", name: "x" });
    expect(await code(createUserAccount({ type: "ASSET", code: "01600", name: "y" }))).toBe("CODE_OUT_OF_RANGE");
    expect(await code(createUserAccount({ type: "ASSET", code: "1600", name: "y" }))).toBe("CODE_TAKEN");
  });

  it("renames a user account but never a system one", async () => {
    await asUser(["journal:manual", "books:read"]);
    const made = await createUserAccount({ type: "INCOME", name: "قديم", nameEn: "Old" });
    await renameUserAccount(made.id, { name: "جديد", nameEn: null });
    const row = await prisma.ledgerAccount.findUniqueOrThrow({ where: { id: made.id } });
    expect(row.name).toBe("جديد");
    expect(row.nameEn).toBeNull();
    expect(await code(renameUserAccount(await systemAccountId(prisma, "sales"), { name: "x" }))).toBe("NOT_USER_ACCOUNT");
    expect(await code(renameUserAccount("nope", { name: "x" }))).toBe("ACCOUNT_NOT_FOUND");
  });

  it("postable accounts are exactly the non-control ones", async () => {
    await asUser(["journal:manual", "books:read"]);
    const bank = await makeBankAccount();
    const cat = await makeExpenseCategory();
    await cashAccountId(prisma, bank.id);
    await expenseAccountId(prisma, cat.id);
    const user = await createUserAccount({ type: "EXPENSE", name: "إهلاك" });
    const list = await postableAccounts();
    const ids = new Set(list.map((a) => a.id));
    for (const k of ["sales", "rounding", "ownerCapital"] as const) expect(ids.has(await systemAccountId(prisma, k))).toBe(true);
    expect(ids.has(await expenseAccountId(prisma, cat.id))).toBe(true);
    expect(ids.has(user.id)).toBe(true);
    for (const k of ["receivables", "stock"] as const) expect(ids.has(await systemAccountId(prisma, k))).toBe(false);
    expect(ids.has(await cashAccountId(prisma, bank.id))).toBe(false);
    expect(list.map((a) => a.code)).toEqual([...list.map((a) => a.code)].sort());
  });

  it("needs journal:manual", async () => {
    await asUser(["books:read"]);
    await expect(createUserAccount({ type: "ASSET", name: "x" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(renameUserAccount("x", { name: "y" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a user account with no lines shows on the accounts list with a zero balance", async () => {
    await asUser(["journal:manual", "books:read"]);
    await ensureChart(prisma);
    const made = await createUserAccount({ type: "ASSET", name: "عهدة" });
    const list = await listAccountBalances("2026-01");
    const row = list.find((a) => a.id === made.id);
    expect(row?.balanceMain.toString()).toBe("0");
    // system accounts with no lines stay hidden
    expect(list.find((a) => a.code === "4100")).toBeUndefined();
  });
});

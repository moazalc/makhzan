import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { setJournalMode } from "../helpers/ledger";
import { postSource, repostSource, unpostSource } from "@/lib/ledger/shadow";
import { __setLoaderForTest } from "@/lib/ledger/load";
import { RuleError, type RuleEntry } from "@/lib/ledger/rules/types";
import { periodOf } from "@/lib/ledger/post";

beforeEach(resetDb);
afterEach(() => __setLoaderForTest("EXPENSE", null));

const D = (v: string) => new Prisma.Decimal(v);
const DATE = new Date("2026-12-05T10:00:00Z");

function entry(id: string, usd = "100"): RuleEntry {
  return {
    date: DATE,
    sourceType: "EXPENSE",
    sourceId: id,
    lines: [
      { account: { system: "salaries" }, side: "debit", usd: D(usd), amount: D(usd), currency: "USD", rate: D("1") },
      { account: { system: "expensesToPay" }, side: "credit", usd: D(usd), amount: D(usd), currency: "USD", rate: D("1") },
    ],
  };
}

const ok = (id: string) => __setLoaderForTest("EXPENSE", async () => ({ entry: entry(id), fills: [] }));

describe("postSource", () => {
  it("OFF posts nothing", async () => {
    ok("x1");
    const r = await prisma.$transaction((tx) => postSource(tx, "EXPENSE", "x1"));
    expect(r.status).toBe("OFF");
    expect(await prisma.journalEntry.count()).toBe(0);
    expect(await prisma.journalFailure.count()).toBe(0);
  });

  it("a successful post writes the entry and resolves old failures", async () => {
    await setJournalMode("SHADOW");
    const old = await prisma.journalFailure.create({
      data: { sourceType: "EXPENSE", sourceId: "x1", action: "POST", code: "MISSING_USD", message: "m" },
    });
    ok("x1");
    const r = await prisma.$transaction((tx) => postSource(tx, "EXPENSE", "x1"));
    expect(r.status).toBe("POSTED");
    const row = await prisma.journalEntry.findFirstOrThrow({ where: { sourceType: "EXPENSE", sourceId: "x1" } });
    expect(row.id).toBe(r.entryId);
    const f = await prisma.journalFailure.findUniqueOrThrow({ where: { id: old.id } });
    expect(f.resolvedAt).not.toBeNull();
    expect(f.resolvedById).toBe(row.id);
  });

  it("a failing post leaves the action committed and a failure row", async () => {
    await setJournalMode("SHADOW");
    __setLoaderForTest("EXPENSE", async () => {
      throw new RuleError("MISSING_USD", "Expense.amountMain");
    });
    await prisma.$transaction(async (tx) => {
      await tx.expenseCategory.create({ data: { name: "Rent" } });
      const r = await postSource(tx, "EXPENSE", "x1");
      expect(r.status).toBe("FAILED");
    });
    expect(await prisma.expenseCategory.count({ where: { name: "Rent" } })).toBe(1);
    const f = await prisma.journalFailure.findFirstOrThrow();
    expect(f.code).toBe("MISSING_USD");
    expect(f.action).toBe("POST");
    expect(f.sourceId).toBe("x1");
    expect(f.resolvedAt).toBeNull();
  });

  it("a database refusal rolls back to the savepoint", async () => {
    await setJournalMode("SHADOW");
    __setLoaderForTest("EXPENSE", async (tx) => {
      await tx.$executeRawUnsafe(`SELECT * FROM "NoSuchTable"`);
      return { entry: entry("x1"), fills: [] };
    });
    await prisma.$transaction(async (tx) => {
      const r = await postSource(tx, "EXPENSE", "x1");
      expect(r.status).toBe("FAILED");
      await tx.expenseCategory.create({ data: { name: "After" } });
    });
    expect(await prisma.expenseCategory.count({ where: { name: "After" } })).toBe(1);
    expect(await prisma.journalFailure.count()).toBe(1);
  });

  it("a closed period aborts the action", async () => {
    await setJournalMode("SHADOW");
    await prisma.accountingPeriod.create({ data: { period: periodOf(DATE, "Africa/Tripoli"), closedAt: new Date() } });
    ok("x1");
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.expenseCategory.create({ data: { name: "Closed" } });
        await postSource(tx, "EXPENSE", "x1");
      }),
    ).rejects.toMatchObject({ code: "PERIOD_CLOSED" });
    expect(await prisma.expenseCategory.count({ where: { name: "Closed" } })).toBe(0);
  });

  it("an entry with no lines is skipped", async () => {
    await setJournalMode("SHADOW");
    __setLoaderForTest("EXPENSE", async () => ({ entry: { ...entry("x1"), lines: [] }, fills: [] }));
    const r = await prisma.$transaction((tx) => postSource(tx, "EXPENSE", "x1"));
    expect(r.status).toBe("EMPTY");
    expect(await prisma.journalFailure.count()).toBe(0);
    expect(await prisma.journalEntry.count()).toBe(0);
  });

  it("unpost reverses the active entry; repost reverses then posts", async () => {
    await setJournalMode("SHADOW");
    ok("x1");
    const first = await prisma.$transaction((tx) => postSource(tx, "EXPENSE", "x1"));
    const re = await prisma.$transaction((tx) =>
      repostSource(tx, "EXPENSE", "x1", { date: DATE, reason: "edited" }),
    );
    expect(re.status).toBe("POSTED");
    expect(re.entryId).not.toBe(first.entryId);
    const reversal = await prisma.journalEntry.findFirstOrThrow({ where: { reversesId: first.entryId } });
    expect(reversal.kind).toBe("REVERSAL");

    const un = await prisma.$transaction((tx) => unpostSource(tx, "EXPENSE", "x1", { date: DATE, reason: "deleted" }));
    expect(un.status).toBe("POSTED");
    expect(await prisma.journalEntry.count({ where: { reversesId: re.entryId } })).toBe(1);
  });

  it("unpost with nothing posted does nothing", async () => {
    await setJournalMode("SHADOW");
    const un = await prisma.$transaction((tx) => unpostSource(tx, "EXPENSE", "nope", { date: DATE, reason: "x" }));
    expect(un.status).toBe("EMPTY");
    expect(await prisma.journalFailure.count()).toBe(0);
  });
});

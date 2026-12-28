import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { makeBankAccount, makeEmployee } from "../helpers/fixtures";
import { postRule } from "@/lib/ledger/rules/post-rule";
import { activeEntryFor, reverseJournal } from "@/lib/ledger/reverse";
import type { RuleEntry } from "@/lib/ledger/rules/types";

beforeEach(resetDb);

const D = (v: string) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");

async function entryFor(sourceId: string): Promise<RuleEntry> {
  const bank = await makeBankAccount();
  return {
    date,
    sourceType: "TEST",
    sourceId,
    lines: [
      { account: { cash: bank.id }, side: "debit", usd: D("100"), amount: D("700"), currency: "LYD", rate: D("7"), bankAccountId: bank.id },
      { account: { system: "sales" }, side: "credit", usd: D("100"), amount: D("100"), currency: "USD", rate: D("1") },
    ],
  };
}
const post = async (e: RuleEntry) => prisma.$transaction((tx) => postRule(tx, e));
const reverse = (entryId: string) =>
  prisma.$transaction((tx) => reverseJournal(tx, { entryId, date, reason: "undo" }));

describe("reverseJournal", () => {
  it("reverseJournal posts the mirror and marks the link", async () => {
    const a = await post(await entryFor("x"));
    const r = await reverse(a.id);
    const rev = await prisma.journalEntry.findUniqueOrThrow({ where: { id: r.id }, include: { lines: true } });
    const orig = await prisma.journalEntry.findUniqueOrThrow({ where: { id: a.id }, include: { lines: true } });
    expect(rev.kind).toBe("REVERSAL");
    expect(rev.reversesId).toBe(a.id);
    expect(rev.sourceType).toBe("TEST");
    expect(rev.lines).toHaveLength(orig.lines.length);
    for (const o of orig.lines) {
      const m = rev.lines.find((l) => l.accountId === o.accountId)!;
      expect(m.debitMain.toFixed(2)).toBe(o.creditMain.toFixed(2));
      expect(m.creditMain.toFixed(2)).toBe(o.debitMain.toFixed(2));
      expect(m.amount.toFixed(2)).toBe(o.amount.toFixed(2));
      expect(m.currency).toBe(o.currency);
      expect(m.rate.toString()).toBe(o.rate.toString());
      expect(m.bankAccountId).toBe(o.bankAccountId);
    }
    expect(orig.reversesId).toBeNull();
    expect(orig.kind).toBe("AUTO");
  });

  it("activeEntryFor ignores reversed entries", async () => {
    const e = await entryFor("x");
    const a = await post(e);
    await reverse(a.id);
    expect(await activeEntryFor(prisma, "TEST", "x")).toBeNull();
    const b = await post(e);
    expect(await activeEntryFor(prisma, "TEST", "x")).toBe(b.id);
  });

  it("an entry cannot be reversed twice", async () => {
    const a = await post(await entryFor("x"));
    await reverse(a.id);
    await expect(reverse(a.id)).rejects.toMatchObject({ code: "LEDGER_ALREADY_REVERSED" });
  });

  it("a reversal cannot be reversed", async () => {
    const a = await post(await entryFor("x"));
    const r = await reverse(a.id);
    await expect(reverse(r.id)).rejects.toMatchObject({ code: "LEDGER_NOT_REVERSIBLE" });
  });

  it("an entry awaiting approval cannot be reversed", async () => {
    const a = await post(await entryFor("x"));
    const lines = await prisma.journalLine.findMany({ where: { entryId: a.id }, orderBy: { id: "asc" } });
    const pending = await prisma.journalEntry.create({
      data: {
        number: "JE-PENDING-1",
        date,
        period: "2026-12",
        kind: "MANUAL",
        status: "PENDING_APPROVAL",
        lineCount: lines.length,
        lines: {
          create: lines.map((l) => ({
            accountId: l.accountId,
            debitMain: l.debitMain,
            creditMain: l.creditMain,
            amount: l.amount,
            currency: l.currency,
            rate: l.rate,
          })),
        },
      },
    });
    await expect(reverse(pending.id)).rejects.toMatchObject({ code: "LEDGER_NOT_REVERSIBLE" });
  });

  it("a reversal keeps the employee tag", async () => {
    const employee = await makeEmployee();
    const e = await entryFor("x");
    e.lines[1] = { ...e.lines[1], account: { system: "salaryAdvances" }, employeeId: employee.id };
    const r = await reverse((await post(e)).id);
    const lines = await prisma.journalLine.findMany({ where: { entryId: r.id } });
    expect(lines.find((l) => l.debitMain.gt(0))!.employeeId).toBe(employee.id);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { systemAccountId } from "@/lib/ledger/accounts";
import { makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import {
  JournalError,
  periodOf,
  postJournal,
  type JournalEntryInput,
  type JournalLineInput,
} from "@/lib/ledger/post";

beforeEach(resetDb);

const dr = (accountId: string, amount: string): JournalLineInput => ({
  accountId,
  debitMain: amount,
  amount,
  currency: "USD",
  rate: "1",
});
const cr = (accountId: string, amount: string): JournalLineInput => ({
  accountId,
  creditMain: amount,
  amount,
  currency: "USD",
  rate: "1",
});

// Every post runs inside an explicit transaction: the balance trigger is
// deferred, and in Prisma's implicit nested-write transaction its message
// would surface as "Transaction already closed".
const post = (entry: Partial<JournalEntryInput> & { lines: JournalLineInput[] }) =>
  prisma.$transaction((tx) =>
    postJournal(tx, { date: new Date("2026-12-05T10:00:00Z"), kind: "MANUAL", ...entry }),
  );

async function accounts() {
  return {
    stock: await systemAccountId(prisma, "stock"),
    payables: await systemAccountId(prisma, "payables"),
    rounding: await systemAccountId(prisma, "rounding"),
  };
}

describe("postJournal", () => {
  it("a zero or negative original amount is refused", async () => {
    const a = await accounts();
    for (const amount of ["0", "-5"]) {
      const bad = { accountId: a.stock, debitMain: "5", amount, currency: "USD" as const, rate: "1" };
      const p = post({ lines: [bad, cr(a.payables, "5")] });
      await expect(p).rejects.toBeInstanceOf(JournalError);
      await expect(p).rejects.toMatchObject({ code: "INVALID_LINE" });
    }
  });

  it("a zero rate is refused", async () => {
    const a = await accounts();
    const bad = { accountId: a.stock, debitMain: "5", amount: "5", currency: "USD" as const, rate: "0" };
    await expect(post({ lines: [bad, cr(a.payables, "5")] })).rejects.toMatchObject({ code: "INVALID_LINE" });
  });

  it("a balanced entry posts with a JE number", async () => {
    const a = await accounts();
    const product = await makeProduct();
    const warehouse = await makeWarehouse();
    const party = await makeThirdParty();
    const res = await post({
      lines: [
        { ...dr(a.stock, "100"), productId: product.id, warehouseId: warehouse.id },
        { ...cr(a.payables, "100"), counterpartyId: party.id },
      ],
    });
    expect(res.number).toMatch(/^JE-\d{4}-\d{6}$/);
    expect(res.period).toBe("2026-12");
    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: res.id },
      include: { lines: true },
    });
    expect(entry.status).toBe("POSTED");
    expect(entry.lineCount).toBe(2);
    expect(entry.lines).toHaveLength(2);
    const stock = entry.lines.find((l) => l.accountId === a.stock)!;
    expect(stock.debitMain.toString()).toBe("100");
    expect(stock.productId).toBe(product.id);
    expect(stock.warehouseId).toBe(warehouse.id);
    expect(stock.creditMain.toString()).toBe("0");
    const pay = entry.lines.find((l) => l.accountId === a.payables)!;
    expect(pay.creditMain.toString()).toBe("100");
    expect(pay.counterpartyId).toBe(party.id);
  });

  it("the original amount and rate are kept", async () => {
    const a = await accounts();
    const res = await post({
      lines: [
        { accountId: a.stock, debitMain: "100", amount: "500", currency: "LYD", rate: "5" },
        cr(a.payables, "100"),
      ],
    });
    const line = await prisma.journalLine.findFirstOrThrow({
      where: { entryId: res.id, accountId: a.stock },
    });
    expect(line.amount.toString()).toBe("500");
    expect(line.currency).toBe("LYD");
    expect(line.rate.toString()).toBe("5");
  });

  it("a cent of rounding goes to the rounding account", async () => {
    const a = await accounts();
    const res = await post({ lines: [dr(a.stock, "1.005"), dr(a.stock, "1.005"), cr(a.payables, "2.01")] });
    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: res.id },
      include: { lines: true },
    });
    expect(entry.lines).toHaveLength(4); // the 3 given lines plus the rounding line
    expect(entry.lineCount).toBe(4);
    const r = entry.lines.find((l) => l.accountId === a.rounding)!;
    expect(r.creditMain.toString()).toBe("0.01");
    expect(r.debitMain.toString()).toBe("0");
    expect(r.currency).toBe("USD");
    expect(r.rate.toString()).toBe("1");
    expect(r.amount.toString()).toBe("0.01");
  });

  it("a real imbalance writes nothing", async () => {
    const a = await accounts();
    await expect(post({ lines: [dr(a.stock, "10"), cr(a.payables, "9")] })).rejects.toMatchObject({
      name: "JournalError",
      code: "UNBALANCED",
    });
    expect(await prisma.journalEntry.count()).toBe(0);
    const ok = await post({ lines: [dr(a.stock, "10"), cr(a.payables, "10")] });
    expect(ok.number).toMatch(/^JE-\d{4}-000001$/);
  });

  it("a line rounding to zero is dropped", async () => {
    const a = await accounts();
    const res = await post({ lines: [dr(a.stock, "10"), cr(a.payables, "10"), dr(a.stock, "0.004")] });
    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: res.id },
      include: { lines: true },
    });
    expect(entry.lines).toHaveLength(2);
    expect(entry.lineCount).toBe(2);
    expect(entry.lines.some((l) => l.accountId === a.rounding)).toBe(false);
  });

  it("a negative or two-sided line is refused", async () => {
    const a = await accounts();
    await expect(post({ lines: [dr(a.stock, "-5"), cr(a.payables, "5")] })).rejects.toMatchObject({
      code: "INVALID_LINE",
    });
    await expect(
      post({
        lines: [{ ...dr(a.stock, "5"), creditMain: "5" }, cr(a.payables, "5")],
      }),
    ).rejects.toMatchObject({ code: "INVALID_LINE" });
  });

  it("an entry needs a debit and a credit", async () => {
    const a = await accounts();
    await expect(post({ lines: [dr(a.stock, "5")] })).rejects.toMatchObject({ code: "EMPTY_ENTRY" });
    await expect(post({ lines: [] })).rejects.toBeInstanceOf(JournalError);
    await expect(post({ lines: [] })).rejects.toMatchObject({ code: "EMPTY_ENTRY" });
  });

  it("period follows the business timezone", async () => {
    const a = await accounts();
    const res = await post({
      date: new Date("2026-11-30T23:30:00Z"),
      lines: [dr(a.stock, "1"), cr(a.payables, "1")],
    });
    expect(res.period).toBe("2026-12");
  });

  it("a closed month is refused by the app", async () => {
    const a = await accounts();
    await prisma.accountingPeriod.create({ data: { period: "2026-11", closedAt: new Date() } });
    const p = post({
      date: new Date("2026-11-10T10:00:00Z"),
      lines: [dr(a.stock, "1"), cr(a.payables, "1")],
    });
    await expect(p).rejects.toBeInstanceOf(JournalError);
    await expect(p).rejects.toMatchObject({ code: "PERIOD_CLOSED" });
    expect(await prisma.journalEntry.count()).toBe(0);
  });

  it("an entry can be reversed once", async () => {
    const a = await accounts();
    const A = await post({ lines: [dr(a.stock, "7"), cr(a.payables, "7")] });
    await post({ kind: "REVERSAL", reversesId: A.id, lines: [dr(a.payables, "7"), cr(a.stock, "7")] });
    await expect(
      post({ kind: "REVERSAL", reversesId: A.id, lines: [dr(a.payables, "7"), cr(a.stock, "7")] }),
    ).rejects.toThrow();
    expect(await prisma.journalEntry.count()).toBe(2);
  });
});

describe("periodOf", () => {
  it("uses the business timezone", () => {
    expect(periodOf(new Date("2026-01-31T21:59:00Z"), "Africa/Tripoli")).toBe("2026-01");
    expect(periodOf(new Date("2026-01-31T22:00:00Z"), "Africa/Tripoli")).toBe("2026-02");
  });
});

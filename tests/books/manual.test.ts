import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asUser } from "../helpers/auth";
import { ensureChart, systemAccountId } from "@/lib/ledger/accounts";
import { postJournal, JournalError } from "@/lib/ledger/post";
import { LedgerError } from "@/lib/ledger/accounts";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { ZodError } from "zod";
import { BooksError, createUserAccount } from "@/modules/books/accounts";
import { manualEntrySchema } from "@/modules/books/schema";
import { perMainRate, postManualEntry, reverseManualEntry } from "@/modules/books/manual";
import type { ManualLine } from "@/modules/books/manual-math";
import { dr, cr } from "./helpers";

const setMode = (journalMode: "OFF" | "SHADOW") =>
  prisma.appSettings.upsert({ where: { id: "app" }, update: { journalMode }, create: { id: "app", journalMode } });

const PERMS = ["books:read", "journal:manual"] as const;

beforeEach(async () => {
  await resetDb();
  await setMode("SHADOW");
});

const usd = (accountId: string, side: "DEBIT" | "CREDIT", amount: string): ManualLine => ({
  accountId,
  side,
  amount,
  currency: "USD",
  rate: "1",
});

async function accounts() {
  await ensureChart(prisma);
  const viewer = await asUser([...PERMS]);
  const expense = await createUserAccount({ type: "EXPENSE", name: "مصروف" });
  const capital = await systemAccountId(prisma, "ownerCapital");
  return { viewer, expense: expense.id, capital };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof BooksError || e instanceof JournalError || e instanceof LedgerError) return e.code;
    throw e;
  }
  return null;
};

describe("postManualEntry", () => {
  it("posts a balanced manual entry", async () => {
    const { viewer, expense, capital } = await accounts();
    const made = await postManualEntry({
      reason: "  فتح رأس المال ",
      lines: [usd(expense, "DEBIT", "50"), usd(capital, "CREDIT", "50")],
    });
    const e = await prisma.journalEntry.findUniqueOrThrow({ where: { id: made.id }, include: { lines: true } });
    expect(e).toMatchObject({
      kind: "MANUAL",
      status: "POSTED",
      sourceType: null,
      reason: "فتح رأس المال",
      createdById: viewer.id,
      number: made.number,
    });
    expect(e.lines).toHaveLength(2);
  });

  it("stores the line currency and rate", async () => {
    const { expense, capital } = await accounts();
    const made = await postManualEntry({
      reason: "x",
      lines: [
        { accountId: expense, side: "DEBIT", amount: "650", currency: "LYD", rate: "6.5" },
        usd(capital, "CREDIT", "100"),
      ],
    });
    const line = await prisma.journalLine.findFirstOrThrow({ where: { entryId: made.id, accountId: expense } });
    expect(line.amount.toFixed(2)).toBe("650.00");
    expect(line.currency).toBe("LYD");
    expect(line.rate.toString()).toBe("6.5");
    expect(line.debitMain.toFixed(2)).toBe("100.00");
  });

  it("LYD lines that round post with a rounding cent", async () => {
    const { expense, capital } = await accounts();
    const l = (accountId: string, side: "DEBIT" | "CREDIT", amount: string): ManualLine => ({
      accountId,
      side,
      amount,
      currency: "LYD",
      rate: "6.5",
    });
    const made = await postManualEntry({
      reason: "x",
      lines: [l(expense, "DEBIT", "1000"), l(expense, "DEBIT", "1000"), l(expense, "DEBIT", "1000"), l(capital, "CREDIT", "3000")],
    });
    const rounding = await systemAccountId(prisma, "rounding");
    const lines = await prisma.journalLine.findMany({ where: { entryId: made.id } });
    expect(lines).toHaveLength(5);
    const r = lines.find((x) => x.accountId === rounding)!;
    expect(r.creditMain.toFixed(2)).toBe("0.01");
  });

  it("a control account is refused even if posted directly", async () => {
    const { expense } = await accounts();
    const receivables = await systemAccountId(prisma, "receivables");
    const before = await prisma.journalEntry.count();
    expect(
      await codeOf(postManualEntry({ reason: "x", lines: [usd(receivables, "DEBIT", "5"), usd(expense, "CREDIT", "5")] })),
    ).toBe("CONTROL_ACCOUNT");
    expect(await prisma.journalEntry.count()).toBe(before);
  });

  it("refuses an unknown account", async () => {
    const { expense } = await accounts();
    expect(
      await codeOf(postManualEntry({ reason: "x", lines: [usd("nope", "DEBIT", "5"), usd(expense, "CREDIT", "5")] })),
    ).toBe("ACCOUNT_NOT_FOUND");
  });

  it("refuses one line, a blank reason, a future date and an unbalanced entry", async () => {
    const { expense, capital } = await accounts();
    expect(await codeOf(postManualEntry({ reason: "x", lines: [usd(expense, "DEBIT", "5")] }))).toBe("TOO_FEW_LINES");
    await expect(
      postManualEntry({ reason: "   ", lines: [usd(expense, "DEBIT", "5"), usd(capital, "CREDIT", "5")] }),
    ).rejects.toBeInstanceOf(ZodError);
    const tomorrow = new Date(Date.now() + 36 * 3_600_000).toISOString().slice(0, 10);
    expect(
      await codeOf(
        postManualEntry({ reason: "x", date: tomorrow, lines: [usd(expense, "DEBIT", "5"), usd(capital, "CREDIT", "5")] }),
      ),
    ).toBe("FUTURE_DATE");
    expect(
      await codeOf(postManualEntry({ reason: "x", lines: [usd(expense, "DEBIT", "100"), usd(capital, "CREDIT", "90")] })),
    ).toBe("UNBALANCED");
  });

  it("refuses while the journal is OFF", async () => {
    const { expense, capital } = await accounts();
    await setMode("OFF");
    expect(
      await codeOf(postManualEntry({ reason: "x", lines: [usd(expense, "DEBIT", "5"), usd(capital, "CREDIT", "5")] })),
    ).toBe("JOURNAL_OFF");
  });

  it("fills a missing LYD rate from the cash rate of the entry date", async () => {
    const { expense, capital } = await accounts();
    await prisma.currencyRate.create({
      data: { currency: "LYD", effectiveFrom: new Date("2026-11-01T00:00:00.000Z"), rateToMain: perMain("6.4") },
    });
    const lines: ManualLine[] = [
      { accountId: expense, side: "DEBIT", amount: "640", currency: "LYD", rate: "" },
      usd(capital, "CREDIT", "100"),
    ];
    const made = await postManualEntry({ reason: "x", date: "2026-11-15", lines });
    const line = await prisma.journalLine.findFirstOrThrow({ where: { entryId: made.id, accountId: expense } });
    expect(line.rate.toString()).toBe("6.4");
    expect(await perMainRate("LYD", new Date("2026-11-15"))).not.toBeNull();

    await prisma.currencyRate.deleteMany({ where: { currency: "LYD" } });
    expect(await codeOf(postManualEntry({ reason: "x", date: "2026-11-15", lines }))).toBe("NO_RATE");
    expect(await perMainRate("LYD", new Date("2026-11-15"))).toBeNull();
    expect((await perMainRate("USD", new Date()))?.toString()).toBe("1");
  });
});

describe("reverseManualEntry", () => {
  it("reverses a manual entry once", async () => {
    const { expense, capital } = await accounts();
    const made = await postManualEntry({ reason: "x", lines: [usd(expense, "DEBIT", "50"), usd(capital, "CREDIT", "50")] });
    const rev = await reverseManualEntry(made.id, { reason: "خطأ" });
    const e = await prisma.journalEntry.findUniqueOrThrow({ where: { id: rev.id }, include: { lines: true } });
    expect(e).toMatchObject({ kind: "REVERSAL", reversesId: made.id, reason: "خطأ" });
    const l = e.lines.find((x) => x.accountId === expense)!;
    expect(l.creditMain.toFixed(2)).toBe("50.00");
    expect(await codeOf(reverseManualEntry(made.id, { reason: "again" }))).toBe("LEDGER_ALREADY_REVERSED");
  });

  it("reverse refuses an auto entry and a second reversal", async () => {
    const { expense, capital } = await accounts();
    const auto = await prisma.$transaction((tx) =>
      postJournal(tx, { date: new Date(), kind: "AUTO", lines: [dr(expense, "5"), cr(capital, "5")] }),
    );
    expect(await codeOf(reverseManualEntry(auto.id, { reason: "x" }))).toBe("NOT_MANUAL");
    const made = await postManualEntry({ reason: "x", lines: [usd(expense, "DEBIT", "5"), usd(capital, "CREDIT", "5")] });
    const rev = await reverseManualEntry(made.id, { reason: "x" });
    expect(await codeOf(reverseManualEntry(rev.id, { reason: "x" }))).toBe("NOT_MANUAL");
  });

  it("refuses a blank reason and journal OFF", async () => {
    const { expense, capital } = await accounts();
    const made = await postManualEntry({ reason: "x", lines: [usd(expense, "DEBIT", "5"), usd(capital, "CREDIT", "5")] });
    await expect(reverseManualEntry(made.id, { reason: " " })).rejects.toBeInstanceOf(ZodError);
    await setMode("OFF");
    expect(await codeOf(reverseManualEntry(made.id, { reason: "x" }))).toBe("JOURNAL_OFF");
  });
});

describe("permission", () => {
  it("needs journal:manual", async () => {
    const { expense, capital } = await accounts();
    const made = await postManualEntry({ reason: "x", lines: [usd(expense, "DEBIT", "5"), usd(capital, "CREDIT", "5")] });
    await asUser(["books:read"]);
    await expect(
      postManualEntry({ reason: "x", lines: [usd(expense, "DEBIT", "5"), usd(capital, "CREDIT", "5")] }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(reverseManualEntry(made.id, { reason: "x" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("manual line scale and size", () => {
  const codes = (amount: string, rate = "1", currency: "USD" | "LYD" = "USD") =>
    manualEntrySchema
      .safeParse({ reason: "x", lines: [{ accountId: "a", side: "DEBIT", amount, currency, rate }] })
      .error?.issues.map((i) => i.message) ?? [];

  it("refuses an amount with more than 2 decimals or 1e14 and above", () => {
    expect(codes("1.005")).toEqual(["AMOUNT_INVALID"]);
    expect(codes("100000000000000")).toEqual(["AMOUNT_INVALID"]);
    expect(codes("99999999999999.99")).toEqual([]);
    expect(codes("12.5")).toEqual([]);
  });

  it("refuses a rate with more than 6 decimals", () => {
    expect(codes("5", "6.1234567", "LYD")).toEqual(["RATE_INVALID"]);
    expect(codes("5", "6.123456", "LYD")).toEqual([]);
    expect(codes("5", "", "LYD")).toEqual([]);
  });
});

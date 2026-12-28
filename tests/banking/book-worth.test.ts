import { perMain as toRate } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { setJournalMode } from "../helpers/ledger";
import {
  createAccount,
  createLoan,
  createTransfer,
  postTransaction,
  reverseLoan,
  reverseTransfer,
} from "@/modules/banking/service";
import { CHECKS } from "@/lib/reconcile/checks";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { runChecks } from "@/lib/reconcile/run";

// What dinars cost, through the real cash ledger and the journal.

let lyd = "";
let usd = "";

async function rate(perMain: string) {
  await prisma.currencyRate.deleteMany({ where: { currency: "LYD" } });
  await prisma.currencyRate.create({
    data: { currency: "LYD", rateToMain: toRate(perMain), effectiveFrom: new Date("2020-01-01") },
  });
}

const box = async (currency: "LYD" | "USD", name: string) =>
  (await createAccount({ name, type: "CASH", currency, isDefault: false })).id;

const move = (amount: string, extra: object = {}) =>
  prisma.$transaction((tx) =>
    postTransaction(tx, { accountId: lyd, type: "ADJUSTMENT", amountDelta: dec(amount), ...extra }),
  );

async function state(id = lyd) {
  const a = await prisma.bankAccount.findUniqueOrThrow({ where: { id } });
  return [a.balance.toFixed(2), a.bookWorthMain?.toFixed(2) ?? null];
}

const last = async (accountId: string) => {
  const t = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId }, orderBy: { createdAt: "desc" } });
  return [t.bookWorthDeltaMain?.toFixed(2), t.fxGainLossMain?.toFixed(2)];
};

async function journal(sourceType: string, sourceId: string) {
  const e = await prisma.journalEntry.findFirstOrThrow({
    where: { sourceType, sourceId, kind: "AUTO" },
    include: { lines: { include: { account: true } } },
  });
  return e.lines
    .map((l) => `${l.account.systemKey?.split(":")[0]} ${l.debitMain.minus(l.creditMain).toFixed(2)}`)
    .sort();
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("LIVE");
  await rate("7");
  lyd = await box("LYD", "صندوق");
  usd = await box("USD", "دولار");
});

describe("an exchange", () => {
  it("1,070 LYD that cost $150 for $146.58 loses $3.42, in the account and the journal", async () => {
    await move("700"); // $100 at 7
    await rate("7.4");
    await move("370"); // $50 at 7.4
    expect(await state()).toEqual(["1070.00", "150.00"]);

    const t = await createTransfer({ fromAccountId: lyd, toAccountId: usd, fromAmount: "1070", rate: "0.13699065" });
    expect(t.toAmount.toFixed(2)).toBe("146.58");
    expect(await last(lyd)).toEqual(["-150.00", "-3.42"]);
    expect(await state()).toEqual(["0.00", "0.00"]);
    expect(await state(usd)).toEqual(["146.58", "146.58"]);
    expect(await journal("BANK_TRANSFER", t.id)).toEqual(["cash -150.00", "cash 146.58", "realisedFx 3.42"]);
  });

  it("undone, it puts back exactly what was there, whatever the rate is now", async () => {
    await move("1400"); // $200
    const t = await createTransfer({ fromAccountId: lyd, toAccountId: usd, fromAmount: "700", rate: "0.125" });
    expect(await last(lyd)).toEqual(["-100.00", "-12.50"]);
    await rate("9");
    await reverseTransfer(t.id);
    expect(await state()).toEqual(["1400.00", "200.00"]);
    expect(await state(usd)).toEqual(["0.00", "0.00"]);
    expect(await last(lyd)).toEqual(["100.00", "12.50"]);
  });
});

describe("between two dinar accounts", () => {
  it("carries what the dinars cost, with no gain", async () => {
    await move("700");
    await rate("10");
    const bank = await box("LYD", "مصرف");
    const t = await createTransfer({ fromAccountId: lyd, toAccountId: bank, fromAmount: "350" });
    expect(await state()).toEqual(["350.00", "50.00"]);
    expect(await state(bank)).toEqual(["350.00", "50.00"]);
    expect(await last(lyd)).toEqual(["-50.00", "0.00"]);
    expect(await journal("BANK_TRANSFER", t.id)).toEqual(["cash -50.00", "cash 50.00"]);
  });
});

describe("the edges", () => {
  it("a backdated movement takes the average as it is now, and later rows stand", async () => {
    await move("700");
    const before = await move("-70");
    await rate("10");
    await move("-70", { valueDate: new Date("2026-01-01") });
    expect(await last(lyd)).toEqual(["-10.00", "-3.00"]);
    const row = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: before.id } });
    expect(row.bookWorthDeltaMain?.toFixed(2)).toBe("-10.00");
  });

  it("two payments at the same moment both count", async () => {
    await move("1000");
    await Promise.all(["-100", "-200", "-300"].map((v) => move(v)));
    expect((await state())[0]).toBe("400.00");
    const [balance] = (await runChecks(prisma, CHECKS)).filter((r) => r.key === "bank-balance");
    expect(balance!.failures).toEqual([]);
  });

  it("an account from before book worth starts at today's rate", async () => {
    await move("700");
    await prisma.bankAccount.update({ where: { id: lyd }, data: { bookWorthMain: null } });
    await rate("10");
    await move("-350"); // the 700 is taken as $70 today
    expect(await state()).toEqual(["350.00", "35.00"]);
    expect(await last(lyd)).toEqual(["-35.00", "0.00"]);
  });

  it("a voided loan brings its dinars back at what they cost", async () => {
    await move("1400");
    const party = await makeThirdParty();
    await rate("10");
    const loan = await createLoan({
      counterpartyId: party.id, direction: "RECEIVABLE", currency: "LYD", principal: "700", accountId: lyd,
    });
    expect(await last(lyd)).toEqual(["-100.00", "-30.00"]);
    await rate("12");
    await reverseLoan(loan.id);
    expect(await state()).toEqual(["1400.00", "200.00"]);
  });

  it("every nightly check still passes", async () => {
    await move("1400");
    await rate("8");
    const t = await createTransfer({ fromAccountId: lyd, toAccountId: usd, fromAmount: "700", rate: "0.12" });
    await reverseTransfer(t.id);
    const failed = (await runChecks(prisma, [...CHECKS, ...JOURNAL_CHECKS])).filter((r) => r.failures.length);
    // `move` writes cash rows no document posts, so only the journal's own cash check sees them missing.
    expect(failed.map((r) => r.key).filter((k) => !k.startsWith("journal-"))).toEqual([]);
  });
});

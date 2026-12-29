import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { createAccount, getCashFlowThisMonth } from "@/modules/banking/service";
import { postManualTransaction, postPartyOpeningBalance, reverseManualTransaction } from "@/modules/banking/manual";
import { runChecks } from "@/lib/reconcile/run";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { asSuperAdmin } from "../helpers/auth";
import { resetDb } from "../helpers/db";
import { makeThirdParty } from "../helpers/fixtures";
import { setJournalMode } from "../helpers/ledger";
import { perMain } from "../helpers/rates";

// A debt still held in dinars leaves the books at what it was booked at. What the money
// that settles it is worth beyond that is exchange gain or loss (audit finding 5).

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const rate = (perOne: string) => prisma.currencyRate.create({ data: { currency: "LYD", rateToMain: perMain(perOne), effectiveFrom: new Date() } });

/** Closing dollars per journal account, debit positive. */
async function books() {
  const lines = await prisma.journalLine.findMany({ include: { account: true } });
  const sums: Record<string, number> = {};
  for (const l of lines) sums[l.account.code] = (sums[l.account.code] ?? 0) + Number(l.debitMain) - Number(l.creditMain);
  return Object.fromEntries(Object.entries(sums).map(([code, sum]) => [code, sum.toFixed(2)]));
}
const failures = async () =>
  [...(await runChecks(prisma as never)), ...(await runChecks(prisma as never, JOURNAL_CHECKS as never))]
    .filter((r) => !r.ok)
    .map((r) => [r.key, r.failures]);

let drawer: string;
let party: string;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-11-01T08:00:00Z");
  await resetDb();
  await prisma.currencyRate.deleteMany();
  await prisma.appSettings.create({
    data: { id: "app", mainCurrency: "USD", otherCurrencies: ["LYD"], timezone: "Africa/Tripoli", setupCompletedAt: new Date() },
  });
  await setJournalMode("SHADOW");
  await asSuperAdmin();
  await rate("7");
  drawer = (await createAccount({ name: "Drawer", nameEn: "Drawer", currency: "LYD", type: "CASH", isDefault: false, openingBalance: "7000" })).id;
  party = (await makeThirdParty({ name: "Salem" })).id;
});
afterAll(() => vi.useRealTimers());

const owe = (direction: "RECEIVABLE" | "PAYABLE") =>
  postPartyOpeningBalance({ counterpartyId: party, currency: "LYD", direction, amount: "1400" });
const move = (kind: "RECEIVE" | "PAY", amount: string) => postManualTransaction({ kind, accountId: drawer, counterpartyId: party, amount });

describe("an old dinar debt paid at another rate", () => {
  it("collected in two parts: the debt clears to nothing and the difference is a gain", async () => {
    await owe("RECEIVABLE"); // $200
    at("2026-12-20T08:00:00Z");
    await rate("6.9");
    await move("RECEIVE", "700"); // worth $101.45, clears $100
    expect(await books()).toMatchObject({ "1200": "100.00", "4810": "-1.45" });
    await move("RECEIVE", "700");
    expect(await books()).toMatchObject({ "1200": "0.00", "4810": "-2.90" });
    expect(await failures()).toEqual([]);
  });

  it("collected when dinars are weaker: a loss", async () => {
    await owe("RECEIVABLE");
    at("2026-12-20T08:00:00Z");
    await rate("8");
    await move("RECEIVE", "1400"); // worth $175
    expect(await books()).toMatchObject({ "1200": "0.00", "4810": "25.00" });
    expect(await failures()).toEqual([]);
  });

  it("undone: the debt and the gain go back", async () => {
    await owe("RECEIVABLE");
    at("2026-12-20T08:00:00Z");
    await rate("6.9");
    await move("RECEIVE", "700");
    const txn = await prisma.accountTransaction.findFirstOrThrow({ where: { sourceType: "MANUAL", counterpartyId: party } });
    await reverseManualTransaction(txn.id, { reason: "typed twice" });
    const after = await books();
    expect(after["1200"]).toBe("200.00");
    expect(Number(after["4810"] ?? 0)).toBeCloseTo(0, 2);
    expect(await failures()).toEqual([]);
  });

  it("owed by us and paid from the drawer: the dinars and the debt leave at the same rate, no gain", async () => {
    await owe("PAYABLE"); // $200, and the drawer's dinars cost 7 too
    at("2026-12-20T08:00:00Z");
    await rate("6.9");
    await move("PAY", "1400");
    const after = await books();
    expect(after["2100"]).toBe("0.00");
    expect(Number(after["4810"] ?? 0)).toBeCloseTo(0, 2);
    expect(await failures()).toEqual([]);
  });
});

it("money at 11:30 pm on the last night counts in that month, wherever the server is", async () => {
  at("2026-11-30T21:30:00Z"); // 23:30 in Tripoli
  await postManualTransaction({ kind: "OWNER_IN", accountId: drawer, amount: "700" });
  const november = (await getCashFlowThisMonth()).inflow.toString();
  expect(Number(november)).toBeGreaterThan(0);
  at("2026-12-01T08:00:00Z");
  expect(Number((await getCashFlowThisMonth()).inflow)).toBe(0);
});

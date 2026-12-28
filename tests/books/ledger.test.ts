import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { makeBankAccount, makeThirdParty } from "../helpers/fixtures";
import { systemAccountId, cashAccountId } from "@/lib/ledger/accounts";
import { getLedger, listAccountBalances } from "@/modules/books/ledger";
import { getTrialBalance } from "@/modules/books/trial-balance";
import { cr, dr, post, reverse } from "./helpers";
import { ledgerColumns } from "@/modules/books/ledger-columns";
import { ledgerViewRows } from "@/modules/books/ledger";

beforeEach(resetDb);

const all = { page: 1, pageSize: 100 };

describe("getLedger", () => {
  it("opening sums everything before from", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    await post("2026-01-10T10:00:00Z", [dr(stock, "100"), cr(payables, "100")]);
    await post("2026-01-20T10:00:00Z", [dr(payables, "30"), cr(stock, "30")]);
    await post("2026-02-05T10:00:00Z", [dr(stock, "5"), cr(payables, "5")]);

    const l = await getLedger({ accountId: stock, range: { from: "2026-02", to: "2026-02" } }, all);
    expect(l!.openingMain.toString()).toBe("70");
    expect(l!.rows).toHaveLength(1);
    expect(l!.rows[0].runningMain.toString()).toBe("75");
    expect(l!.total).toBe(1);
  });

  it("leaves out lines after to", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    await post("2026-01-10T10:00:00Z", [dr(stock, "1"), cr(payables, "1")]);
    await post("2026-03-10T10:00:00Z", [dr(stock, "2"), cr(payables, "2")]);
    const l = await getLedger({ accountId: stock, range: { from: "2026-01", to: "2026-02" } }, all);
    expect(l!.rows.map((r) => r.debitMain.toString())).toEqual(["1"]);
  });

  it("page two continues the running balance", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    for (let i = 1; i <= 25; i++) {
      const day = String(i).padStart(2, "0");
      const lines = i % 3 === 0 ? [dr(payables, `${i}`), cr(stock, `${i}`)] : [dr(stock, `${i}`), cr(payables, `${i}`)];
      await post(`2026-01-${day}T10:00:00Z`, lines);
    }
    const range = { from: "2026-01", to: "2026-01" };
    const p1 = await getLedger({ accountId: stock, range }, { page: 1, pageSize: 10 });
    const p2 = await getLedger({ accountId: stock, range }, { page: 2, pageSize: 10 });
    expect(p1!.total).toBe(25);
    const last1 = p1!.rows[9];
    const first2 = p2!.rows[0];
    expect(first2.runningMain.toString()).toBe(last1.runningMain.plus(first2.debitMain).minus(first2.creditMain).toString());
    expect(p2!.openingMain.toString()).toBe("0");
  });

  it("a cash account runs in its own currency too", async () => {
    const bank = await makeBankAccount({ currency: "LYD" });
    const cash = await cashAccountId(prisma, bank.id);
    const sales = await systemAccountId(prisma, "sales");
    await post("2026-01-10T10:00:00Z", [dr(cash, "100", { amount: "700", currency: "LYD", rate: "7" }), cr(sales, "100")]);
    await post("2026-01-11T10:00:00Z", [dr(sales, "42.86"), cr(cash, "42.86", { amount: "300", currency: "LYD", rate: "7" })]);
    const l = await getLedger({ accountId: cash, range: { from: "2026-01", to: "2026-01" } }, all);
    expect(l!.rows.map((r) => r.runningHeld?.toString())).toEqual(["700", "400"]);
    expect(l!.openingHeld?.toString()).toBe("0");
  });

  it("an account with no currency runs in USD only", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    await post("2026-01-10T10:00:00Z", [dr(stock, "1"), cr(payables, "1")]);
    const l = await getLedger({ accountId: stock, range: { from: "2026-01", to: "2026-01" } }, all);
    expect(l!.rows[0].runningHeld).toBeNull();
    expect(l!.openingHeld).toBeNull();
  });

  it("party and currency filters run over the filtered set", async () => {
    const recv = await systemAccountId(prisma, "receivables");
    const sales = await systemAccountId(prisma, "sales");
    const p1 = await makeThirdParty();
    const p2 = await makeThirdParty();
    await post("2026-01-10T10:00:00Z", [dr(recv, "10", {}, { counterpartyId: p1.id }), cr(sales, "10")]);
    await post("2026-01-11T10:00:00Z", [dr(recv, "20", {}, { counterpartyId: p2.id }), cr(sales, "20")]);
    await post("2026-01-12T10:00:00Z", [dr(recv, "1", { amount: "7", currency: "LYD", rate: "7" }, { counterpartyId: p1.id }), cr(sales, "1")]);
    const range = { from: "2026-01", to: "2026-01" };

    const byParty = await getLedger({ accountId: recv, range, partyId: p1.id }, all);
    expect(byParty!.rows.map((r) => r.runningMain.toString())).toEqual(["10", "11"]);
    expect(byParty!.rows[0].partyName).toBe(p1.name);

    const byCurrency = await getLedger({ accountId: recv, range, currency: "LYD" }, all);
    expect(byCurrency!.rows).toHaveLength(1);
    expect(byCurrency!.rows[0].runningHeld?.toString()).toBe("7");
  });

  it("an unknown account is null", async () => {
    expect(await getLedger({ accountId: "nope", range: { from: "2026-01", to: "2026-01" } }, all)).toBeNull();
  });
});

describe("income and expense accounts", () => {
  it("a P&L account's ledger opens at the fiscal year start, matching the trial balance", async () => {
    const recv = await systemAccountId(prisma, "receivables");
    const sales = await systemAccountId(prisma, "sales");
    await post("2025-11-10T10:00:00Z", [dr(recv, "50"), cr(sales, "50")]);
    await post("2026-01-10T10:00:00Z", [dr(recv, "20"), cr(sales, "20")]);
    await post("2026-02-10T10:00:00Z", [dr(recv, "5"), cr(sales, "5")]);
    const range = { from: "2026-02", to: "2026-02" };

    const l = await getLedger({ accountId: sales, range }, all);
    const tb = (await getTrialBalance(range)).rows.find((r) => r.accountId === sales)!;
    expect(l!.openingMain.toString()).toBe(tb.openingMain.toString());
    expect(l!.openingMain.toString()).toBe("-20");
    expect(l!.rows.at(-1)!.runningMain.toString()).toBe(tb.closingMain.toString());

    // A balance-sheet account keeps everything before `from`.
    const r = await getLedger({ accountId: recv, range }, all);
    expect(r!.openingMain.toString()).toBe("70");
  });

  it("the accounts page shows P&L accounts for the current fiscal year only", async () => {
    const recv = await systemAccountId(prisma, "receivables");
    const sales = await systemAccountId(prisma, "sales");
    await post("2025-11-10T10:00:00Z", [dr(recv, "50"), cr(sales, "50")]);
    await post("2026-01-10T10:00:00Z", [dr(recv, "20"), cr(sales, "20")]);
    const rows = await listAccountBalances("2026-01");
    expect(rows.find((x) => x.id === sales)!.balanceMain.toString()).toBe("-20");
    expect(rows.find((x) => x.id === recv)!.balanceMain.toString()).toBe("70");
  });
});

describe("listAccountBalances", () => {
  it("skips accounts with no lines and gives cash held balances", async () => {
    const bank = await makeBankAccount({ currency: "LYD" });
    const cash = await cashAccountId(prisma, bank.id);
    const sales = await systemAccountId(prisma, "sales");
    await systemAccountId(prisma, "stock"); // exists, never posted to
    await post("2026-01-10T10:00:00Z", [dr(cash, "100", { amount: "700", currency: "LYD", rate: "7" }), cr(sales, "100")]);

    const rows = await listAccountBalances("2026-01");
    expect(rows.map((r) => r.id).sort()).toEqual([cash, sales].sort());
    const c = rows.find((r) => r.id === cash)!;
    expect(c.balanceMain.toString()).toBe("100");
    expect(c.held?.toString()).toBe("700");
    const s = rows.find((r) => r.id === sales)!;
    expect(s.balanceMain.toString()).toBe("-100");
    expect(s.held).toBeNull();
    expect(rows[0].code < rows[1].code).toBe(true);
  });
});

describe("ledger source label for manual entries", () => {
  it("a manual line and a reversal of it carry their kind and are labelled", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const capital = await systemAccountId(prisma, "ownerCapital");
    const made = await post("2026-01-10T10:00:00Z", [dr(stock, "10"), cr(capital, "10")], { kind: "MANUAL", reason: "x" });
    await reverse(made.id, "2026-01-11T10:00:00Z");
    const l = await getLedger({ accountId: stock, range: { from: "2026-01", to: "2026-01" } }, all);
    expect(l!.rows.map((r) => r.kind)).toEqual(["MANUAL", "REVERSAL"]);
    const view = ledgerViewRows(l!, 2, null);
    const source = ledgerColumns("USD", null).find((c) => c.id === "source")!;
    const label = (i: number, locale: "en" | "ar") => source.exportValue!(view[i], { locale } as never);
    expect(label(0, "en")).toBe("Manual entry");
    expect(label(1, "en")).toBe("Manual entry reversal");
    expect(label(1, "ar")).toBe("عكس قيد يدوي");
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { makeBankAccount } from "../helpers/fixtures";
import { cashAccountId, systemAccountId } from "@/lib/ledger/accounts";
import { getTrialBalance, type TbRow } from "@/modules/books/trial-balance";
import { cr, dr, post, reverse } from "./helpers";

beforeEach(resetDb);

const row = (rows: TbRow[], id: string | null) => rows.find((r) => r.accountId === id)!;
const s = (d: { toString(): string }) => d.toString();

async function setFiscalStart(month: number) {
  await prisma.appSettings.upsert({ where: { id: "app" }, update: { fiscalYearStartMonth: month }, create: { id: "app", fiscalYearStartMonth: month } });
}

describe("getTrialBalance", () => {
  it("opening, movement and closing per account", async () => {
    const bank = await makeBankAccount({ currency: "USD" });
    const cash = await cashAccountId(prisma, bank.id);
    const sales = await systemAccountId(prisma, "sales");
    const cogs = await systemAccountId(prisma, "cogs");
    const stock = await systemAccountId(prisma, "stock");
    await post("2026-01-10T10:00:00Z", [dr(cash, "100"), cr(sales, "100")]);
    await post("2026-02-10T10:00:00Z", [dr(cogs, "40"), cr(stock, "40")]);

    const tb = await getTrialBalance({ from: "2026-02", to: "2026-02" });
    const c = row(tb.rows, cash);
    expect([s(c.openingMain), s(c.debitMain), s(c.creditMain), s(c.closingMain)]).toEqual(["100", "0", "0", "100"]);
    const st = row(tb.rows, stock);
    expect([s(st.openingMain), s(st.creditMain), s(st.closingMain)]).toEqual(["0", "40", "-40"]);
    expect(tb.balanced).toEqual({ opening: true, movement: true, closing: true });
    expect(s(tb.totals.debit)).toBe("40");
    expect(s(tb.totals.closingDr)).toBe("140");
    expect(s(tb.totals.closingCr)).toBe("140");
  });

  it("the trial balance follows period, not the UTC date", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    await post("2026-01-31T23:00:00Z", [dr(stock, "9"), cr(payables, "9")]); // 1 February in Tripoli
    const jan = await getTrialBalance({ from: "2026-01", to: "2026-01" });
    expect(jan.rows).toHaveLength(0);
    const feb = await getTrialBalance({ from: "2026-02", to: "2026-02" });
    expect(s(row(feb.rows, stock).debitMain)).toBe("9");
  });

  it("a reversal nets out but both entries show", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    const x = await post("2026-02-05T10:00:00Z", [dr(stock, "10"), cr(payables, "10")]);
    await reverse(x.id, "2026-02-06T10:00:00Z");
    const tb = await getTrialBalance({ from: "2026-02", to: "2026-02" });
    const st = row(tb.rows, stock);
    expect([s(st.debitMain), s(st.creditMain), s(st.closingMain)]).toEqual(["10", "10", "0"]);
  });

  it("income opens at zero in a new year and the prior-years line balances", async () => {
    const bank = await makeBankAccount({ currency: "USD" });
    const cash = await cashAccountId(prisma, bank.id);
    const sales = await systemAccountId(prisma, "sales");
    await post("2025-11-10T10:00:00Z", [dr(cash, "50"), cr(sales, "50")]);

    const tb = await getTrialBalance({ from: "2026-01", to: "2026-01" });
    expect(s(row(tb.rows, sales).openingMain)).toBe("0");
    expect(s(row(tb.rows, cash).openingMain)).toBe("50");
    const prior = row(tb.rows, null);
    expect(s(prior.openingMain)).toBe("-50");
    expect(prior.type).toBe("EQUITY");
    expect(tb.balanced.opening).toBe(true);

    await setFiscalStart(7);
    const fy = await getTrialBalance({ from: "2026-01", to: "2026-01" });
    expect(s(row(fy.rows, sales).openingMain)).toBe("-50");
    expect(fy.rows.find((r) => r.accountId === null)).toBeUndefined();
  });

  it("the prior-years line sits after the last equity account", async () => {
    const bank = await makeBankAccount({ currency: "USD" });
    const cash = await cashAccountId(prisma, bank.id);
    const sales = await systemAccountId(prisma, "sales");
    const capital = await systemAccountId(prisma, "ownerCapital");
    await post("2025-05-10T10:00:00Z", [dr(cash, "500"), cr(capital, "500")]);
    await post("2025-06-10T10:00:00Z", [dr(cash, "50"), cr(sales, "50")]);
    const tb = await getTrialBalance({ from: "2026-01", to: "2026-01" });
    const ids = tb.rows.map((r) => r.accountId);
    expect(ids.indexOf(null)).toBe(ids.indexOf(capital) + 1);
    expect(ids.indexOf(null)).toBeLessThan(ids.indexOf(sales));
  });

  it("accounts with no lines up to to are left out", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    await post("2026-03-05T10:00:00Z", [dr(stock, "1"), cr(payables, "1")]);
    const tb = await getTrialBalance({ from: "2026-01", to: "2026-02" });
    expect(tb.rows).toHaveLength(0);
  });

  it("a cash account carries its closing held balance", async () => {
    const bank = await makeBankAccount({ currency: "LYD" });
    const cash = await cashAccountId(prisma, bank.id);
    const sales = await systemAccountId(prisma, "sales");
    await post("2026-01-10T10:00:00Z", [dr(cash, "100", { amount: "700", currency: "LYD", rate: "7" }), cr(sales, "100")]);
    const tb = await getTrialBalance({ from: "2026-01", to: "2026-01" });
    expect(s(row(tb.rows, cash).closingHeld!)).toBe("700");
    expect(row(tb.rows, cash).currency).toBe("LYD");
    expect(row(tb.rows, sales).closingHeld).toBeNull();
  });
});

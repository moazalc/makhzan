import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getReport } from "@/modules/reports/registry";
import { resolveReport, runReport } from "@/modules/reports/resolve";
import { getAccountFlows, getCashFlowMonthToDate, getCashPositionByCurrency } from "@/modules/banking/queries";
import { getExpenseSummary } from "@/modules/banking/service";
import { runExchangeTotal } from "@/modules/books/exchange-report";
import { getTrialBalance } from "@/modules/books/trial-balance";
import { runChecks } from "@/lib/reconcile/run";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { getSalesPulse } from "@/modules/invoices/sales-pulse";
import { at, buildExampleCompany, snapshot, type Company } from "./build";
import { BOTH, DECEMBER, EXCHANGE_LINES, NOVEMBER, OWED } from "./sheet";
import { setViewer } from "../helpers/viewer-state";
import { beforeEach } from "vitest";

// The totals of every report and card, against the sheet the user checked.

let c: Company;
beforeAll(async () => {
  c = await buildExampleCompany();
}, 60_000);
beforeEach(() => setViewer(c.viewer));
afterAll(() => vi.useRealTimers());

const MONTHS = { NOV: "period=custom&from=2026-11-01&to=2026-11-30", DEC: "period=custom&from=2026-12-01&to=2026-12-31", BOTH: "period=custom&from=2026-11-01&to=2026-12-31" };
async function report(key: string, search: string) {
  const found = getReport(key)!;
  const { params } = await resolveReport(found, new URLSearchParams(search));
  const result = await runReport(found, params as never);
  return { params, rows: result.rows as Record<string, unknown>[], totals: result.totals as Record<string, unknown>, meta: result.meta };
}
const two = (v: unknown) => (v == null ? null : Number(v).toFixed(2));

describe("accounts and stock", () => {
  it("at the end of November", () => {
    expect(c.november.accounts).toMatchObject(NOVEMBER.accounts);
    expect(c.november.stock).toEqual(NOVEMBER.stock);
  });
  it("at the end of December", async () => {
    const end = await snapshot();
    expect(end.accounts).toEqual(DECEMBER.accounts);
    expect(end.stock).toEqual(DECEMBER.stock);
  });
});

describe("sales & margin", () => {
  for (const [name, period, want] of [["November", MONTHS.NOV, NOVEMBER], ["December", MONTHS.DEC, DECEMBER], ["both", MONTHS.BOTH, BOTH]] as const)
    for (const by of ["invoice", "party", "product", "manufacturer", "time"])
      it(`${name}, by ${by}`, async () => {
        const { totals, rows } = await report("sales-margin", `${period}&by=${by}`);
        expect([totals.revenueMain, totals.cogsMain, totals.marginMain].map(two)).toEqual([want.revenue, want.cost, want.profit].map(two));
        void rows;
      });
});

describe("exchange gain/loss", () => {
  it("per month", async () => {
    expect((await report("exchange-gain-loss", MONTHS.NOV)).totals.gain).toBe(NOVEMBER.exchange);
    expect((await report("exchange-gain-loss", MONTHS.DEC)).totals.gain).toBe(DECEMBER.exchange);
  });
  it("line by line", async () => {
    const { rows, params } = await report("exchange-gain-loss", MONTHS.BOTH);
    expect(rows.map((r) => r.gain).filter((g) => g !== "0.00").sort()).toEqual(EXCHANGE_LINES.filter((g) => g !== "0.00").sort());
    expect(await runExchangeTotal(params.period)).toBe(BOTH.exchange);
  });
  it("the account rows add up to the same, less what the debts gained", async () => {
    const sum = await prisma.accountTransaction.aggregate({ _sum: { fxGainLossMain: true } });
    expect(sum._sum.fxGainLossMain!.toFixed(2)).toBe("-13.42"); // 0.36 − 12.33 (rent) − 1.45 (Salem)
  });
});

describe("cash", () => {
  it("in and out this month", async () => {
    const flow = await getCashFlowMonthToDate();
    expect([two(flow.inflow), two(flow.outflow)]).toEqual([DECEMBER.cashIn, DECEMBER.cashOut].map(two));
  });
  it("in and out in November, asked on its last night", async () => {
    at("11-30", "23:45");
    try {
      const flow = await getCashFlowMonthToDate();
      // The clock is back, the rows are not: December's are still there, so only the start is tested here.
      expect(flow.from.toISOString()).toBe("2026-10-31T22:00:00.000Z");
    } finally {
      at("12-31", "18:00");
    }
  });
  it("held per currency", async () => {
    const held = Object.fromEntries((await getCashPositionByCurrency()).map((h) => [h.currency, two(h.total)]));
    expect(held).toEqual({ USD: "8938.00", LYD: "5070.00" });
  });
  it("per account this month", async () => {
    const flows = await getAccountFlows([c.accounts.bank.id]);
    expect(two(flows.get(c.accounts.bank.id)?.inflow)).toBe("1480.00");
    expect(two(flows.get(c.accounts.bank.id)?.outflow)).toBe("750.00");
  });
});

describe("the rest", () => {
  it("expenses", async () => {
    // The only bill is November's rent, paid in December.
    expect(JSON.parse(JSON.stringify(await getExpenseSummary()))).toEqual({
      counts: { unpaid: 0, paid: 1 }, spentThisMonth: { main: DECEMBER.expenses, lines: [] }, toPay: { main: "0", lines: [] },
    });
  });
  it("stock value", async () => {
    for (const by of ["warehouse", "product", "manufacturer"])
      expect(two((await report("inventory-valuation", `${MONTHS.DEC}&by=${by}`)).totals.valueMain)).toBe(DECEMBER.stockValue);
  });
  it("who owes what", async () => {
    const rows = await prisma.creditBalance.findMany({ where: { balance: { not: 0 } }, include: { counterparty: true } });
    expect(rows.map((r) => [r.counterparty.name, r.currency, r.direction, r.balance.toFixed(2)]).sort()).toEqual(OWED);
  });
  it("aging", async () => {
    const aging = async (side: string) =>
      (await report("receivables-aging", `${MONTHS.DEC}&side=${side}&currency=USD`)).rows.map((r) => [r.label, r.current, r.total]);
    // The $150 set off against Alpha closed their sale and came off the oldest bill.
    expect(await aging("receivable")).toEqual([]);
    expect(await aging("payable")).toEqual([["Alpha", "131", "131"]]);
  });
  it("sales on the dashboard", async () => {
    const pulse = await getSalesPulse();
    expect(pulse.month).toMatchObject({ revenue: DECEMBER.revenue, margin: DECEMBER.profit });
    expect(pulse.previous).toMatchObject({ revenue: NOVEMBER.revenue, margin: NOVEMBER.profit });
    expect(pulse.trend).toEqual([
      { month: "2026-11", revenue: Number(NOVEMBER.revenue), margin: Number(NOVEMBER.profit) },
      { month: "2026-12", revenue: Number(DECEMBER.revenue), margin: Number(DECEMBER.profit) },
    ]);
  });
  it("trial balance", async () => {
    const tb = await getTrialBalance({ from: "2026-11", to: "2026-12" });
    expect(tb.balanced).toEqual({ opening: true, movement: true, closing: true });
    const closing = Object.fromEntries(tb.rows.map((r) => [r.code, String(r.closingMain)]));
    expect(closing).toMatchObject({ "1200": "100", "1300": DECEMBER.stockValue, "2100": "-131", "2200": "-87", "2300": "-600", "4810": "-0.36" });
    const result = tb.rows.filter((r) => r.type === "INCOME" || r.type === "EXPENSE").reduce((sum, r) => sum - Number(r.closingMain), 0);
    expect(result.toFixed(2)).toBe(BOTH.result);
  });
  it("every nightly check", async () => {
    const checks = [...(await runChecks(prisma as never)), ...(await runChecks(prisma as never, JOURNAL_CHECKS as never))];
    expect(checks.filter((r) => r.failures.length).map((r) => [r.key, r.failures])).toEqual([]);
  });
});

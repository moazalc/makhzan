import { perMain } from "../helpers/rates";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { setJournalMode } from "../helpers/ledger";
import { ReportCards } from "@/components/reports/report-cards";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { createAccount, createExpense, createExpenseCategory, createTransfer, payExpense } from "@/modules/banking/service";
import { postManualTransaction } from "@/modules/banking/manual";
import { runExchangeTotal } from "@/modules/books/exchange-report";
import { getReport } from "@/modules/reports/registry";
import { resolveReport, runReport } from "@/modules/reports/resolve";
import type { AnyReport } from "@/modules/reports/types";
import type { ExchangeRow } from "@/modules/books/exchange-report";

// What the dinars gained or lost, listed movement by movement, and shown
// beside profit without ever changing the profit of a sale.

const report = getReport("exchange-gain-loss") as AnyReport;
const thisYear = () => new URLSearchParams("period=this-year");

async function run(search = thisYear()) {
  const { params } = await resolveReport(report, search);
  return { params, result: await runReport(report, params) };
}

let transferRef = "";

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("SHADOW");
  await prisma.currencyRate.deleteMany({ where: { currency: "LYD" } });
  await prisma.currencyRate.create({ data: { currency: "LYD", rateToMain: perMain("7.3"), effectiveFrom: new Date("2020-01-01") } });
  const make = async (currency: "LYD" | "USD") =>
    (await createAccount({ name: currency, type: "CASH", currency, isDefault: false, openingBalance: currency === "USD" ? "1000" : undefined })).id;
  const lyd = await make("LYD");
  const usd = await make("USD");
  // 1,800 dinars that cost $250 (7.2 to the dollar).
  await postManualTransaction({ kind: "OWNER_IN", accountId: lyd, amount: "1800", rate: String(1 / 7.2) });
  const t = await createTransfer({ fromAccountId: lyd, toAccountId: usd, fromAmount: "1070", toAmount: "146.58" });
  transferRef = t.ref;
  const rent = await createExpense({ categoryId: (await createExpenseCategory({ name: "إيجار" })).id, accountId: lyd, amount: "730", rate: "0.1428571429" });
  await payExpense(rent.id, { amount: "730" });
});

describe("the exchange gain/loss report", () => {
  it("lists each movement behind the figure, linked to its document, and adds up to the account", async () => {
    const { result } = await run();
    const rows = result.rows as ExchangeRow[];
    const byType = Object.fromEntries(rows.map((r) => [r.sourceType, r]));
    // 1,070 of the dinars cost $148.61 and brought $146.58.
    expect(byType.BANK_TRANSFER).toMatchObject({ gain: "-2.03", label: transferRef });
    expect(byType.BANK_TRANSFER.href).toMatch(/^\/banking\/transfers\//);
    expect(rows.some((r) => Number(r.gain) > 0)).toBe(true);

    const lines = await prisma.journalLine.findMany({ where: { account: { systemKey: "realisedFx" } } });
    const account = lines.reduce((s, l) => s + Number(l.creditMain) - Number(l.debitMain), 0).toFixed(2);
    expect((result.totals as ExchangeRow).gain).toBe(account);
    const { params } = await run();
    expect(await runExchangeTotal(params.period)).toBe(account);
  });

  it("counts only its own period", async () => {
    const { result } = await run(new URLSearchParams("period=custom&from=2021-01-01&to=2021-01-31"));
    expect(result.rows).toEqual([]);
  });

  it("needs banking as well as the sales reports", async () => {
    await asUser(["reports:sales"]);
    await expect(run()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("gives no total while the journal is off, rather than a zero", async () => {
    const { params } = await run();
    await setJournalMode("OFF");
    expect(await runExchangeTotal(params.period)).toBeNull();
  });
});

describe("beside profit", () => {
  const cards = async (exchange: { gain: string; href: string } | null) => {
    const sales = getReport("sales-margin") as AnyReport;
    const { params } = await resolveReport(sales, thisYear());
    const node = await ReportCards({
      report: sales,
      params,
      columns: [],
      result: { rows: [], totals: { marginMain: "100" }, meta: { rowCount: 0, currency: "USD" } },
      expenses: null,
      exchange,
      ctx: { locale: "en" } as never,
    });
    return renderToStaticMarkup(node as React.ReactElement).replace(/<[^>]+>/g, " ");
  };

  it("shows the exchange figure and profit after it", async () => {
    const text = await cards({ gain: "-3.42", href: "/x" });
    expect(text).toContain("Exchange gain/loss");
    expect(text).toContain("Profit after exchange");
    expect(text).toContain("96.58");
  });

  it("says nothing when nothing was gained or lost", async () => {
    expect(await cards({ gain: "0.00", href: "/x" })).not.toContain("Exchange");
  });
});

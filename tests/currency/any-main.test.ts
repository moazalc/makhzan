import { beforeAll, describe, expect, it } from "vitest";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { ensureChart } from "@/lib/ledger/accounts";
import { CHECKS } from "@/lib/reconcile/checks";
import { runChecks } from "@/lib/reconcile/run";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { saleCurrencyAllowed } from "@/modules/invoices/service/orders";
import { asSuperAdmin } from "../helpers/auth";
import { prisma, resetDb } from "../helpers/db";
import { perMain } from "../helpers/rates";
import { usdFlow } from "../helpers/reconcile-flow";

// ---------------------------------------------------------------------------
// The whole of a business whose books are not in dollars, with dollars, dinars
// and dirhams beside them: every stored value, account worth and journal
// entry must hold together as it does in dollars.
// ---------------------------------------------------------------------------

/** What one of each was worth in the books' currency. */
const RATES = {
  EUR: { USD: "0.9", LYD: perMain("5.5"), AED: perMain(4) },
  // A weak main currency: every foreign cent is worth several of its own.
  LYD: { USD: "7.3", EUR: "8.1", AED: "1.99" },
};

describe.each(["EUR", "LYD"] as const)("books in %s", (main) => {
beforeAll(async () => {
  await resetDb();
  await prisma.appSettings.create({
    data: { id: "app", mainCurrency: main, otherCurrencies: Object.keys(RATES[main]) as Currency[], journalMode: "LIVE" },
  });
  const effectiveFrom = new Date("2020-01-01");
  await prisma.currencyRate.createMany({
    data: Object.entries(RATES[main]).map(([currency, rateToMain]) => ({ currency: currency as Currency, effectiveFrom, rateToMain })),
  });
  await asSuperAdmin();
  await ensureChart(prisma);
  await usdFlow({ partyOpenings: true });
});

  it("passes every check", async () => {
    const results = await runChecks(prisma, [...CHECKS, ...JOURNAL_CHECKS]);
    expect(results.filter((r) => !r.ok)).toEqual([]);
  });

  it("measures dollars as a foreign currency", async () => {
    const expense = await prisma.expense.findFirstOrThrow({ where: { currency: "USD" } });
    expect([expense.rateToMain!.toString(), expense.amountMain!.toFixed(2)]).toEqual([RATES[main].USD, new Prisma.Decimal(RATES[main].USD).times(100).toFixed(2)]);
  });

  it("holds income and stock in the main currency", async () => {
    const lines = await prisma.journalLine.findMany({
      where: { account: { systemKey: { in: ["sales", "stock", "cogs", "rounding", "realisedFx"] } } },
    });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((l) => l.currency !== main || !l.rate.equals(1))).toEqual([]);
  });

  it("sells to named customers in it", () => {
    expect(saleCurrencyAllowed(main, null, main)).toBe(true);
    expect(saleCurrencyAllowed("USD", null, main)).toBe(false);
  });
});

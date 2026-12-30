import "server-only";
import type { Currency, RateType } from "@/lib/generated/prisma/enums";
import { command } from "@/lib/command";
import { prisma } from "@/lib/prisma";
import { getMainCurrency, rateRowOn } from "@/lib/fx";
import { businessDayStart } from "@/lib/reports/period";
import { decimalToString } from "@/lib/format";
import { getSettings } from "@/modules/settings/service";
import type { DailyRatesInput } from "./schema";
import { MoneyError, writeRate } from "./service";

// The daily rate prompt: which of today's cash and bank rates are still to be
// entered, and one command that enters them. A correction keeps the day of the
// rate it corrects, so a corrected rate still counts as entered.

export type MissingRate = {
  currency: Currency;
  type: RateType;
  /** The rate in force until this one is entered, into the main currency. */
  last: string | null;
};

/**
 * Today's missing rates, for the currencies the company holds money in: a
 * currency that is only switched on would be a question nobody can answer.
 */
export async function missingDailyRates(now: Date = new Date()): Promise<MissingRate[]> {
  const [main, { timezone }] = await Promise.all([getMainCurrency(), getSettings()]);
  const [held, today] = await Promise.all([
    prisma.bankAccount.findMany({
      where: { status: "ACTIVE", currency: { not: main } },
      select: { currency: true },
      distinct: ["currency"],
      orderBy: { currency: "asc" },
    }),
    prisma.currencyRate.findMany({
      where: {
        effectiveFrom: { gte: businessDayStart(now, timezone), lte: now },
        correctedBy: { is: null },
      },
      select: { currency: true, type: true },
    }),
  ]);
  const entered = new Set(today.map((r) => `${r.currency} ${r.type}`));
  const missing = held.flatMap(({ currency }) =>
    (["CASH", "BANK"] as const)
      .filter((type) => !entered.has(`${currency} ${type}`))
      .map((type) => ({ currency, type })),
  );
  return Promise.all(
    missing.map(async (m) => {
      const row = await rateRowOn(m.currency, now, prisma, m.type);
      return { ...m, last: row && decimalToString(row.rate) };
    }),
  );
}

const recordDailyRatesCmd = command({
  permission: "settings:manage",
  audit: { action: "exchange-rate.daily", entityType: "ExchangeRate" },
  async handler(ctx, input: DailyRatesInput) {
    if (input.length === 0) throw new MoneyError("REQUIRED");
    const rows = [];
    for (const entry of input) rows.push(await writeRate(ctx, entry));
    // writeRate audits per row; one command is one audit row, so say it once.
    ctx.audit({
      entityId: rows[0].id,
      entityRef: "Daily rates",
      after: rows.map((r) => ({
        id: r.id,
        currency: r.currency,
        type: r.type,
        rateToMain: decimalToString(r.rateToMain),
      })),
    });
    return rows;
  },
});

export function recordDailyRates(input: DailyRatesInput) {
  return recordDailyRatesCmd(input);
}

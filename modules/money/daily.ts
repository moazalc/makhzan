import "server-only";
import { command } from "@/lib/command";
import { prisma } from "@/lib/prisma";
import { rateRowOn } from "@/lib/fx";
import { businessDayStart } from "@/lib/reports/period";
import { getSettings } from "@/modules/settings/service";
import { MoneyError, writeRate } from "./service";

// The daily rate prompt: which of today's two dollar rates are still unentered,
// and one command that enters them. A correction is itself a row dated today,
// so a corrected rate counts as entered.

/** True where no uncorrected USD row of that type was effective today. */
export async function missingDailyRates(
  now: Date = new Date(),
): Promise<{ cash: boolean; bank: boolean }> {
  const { timezone } = await getSettings();
  const rows = await prisma.exchangeRate.findMany({
    where: {
      currency: "USD",
      effectiveFrom: { gte: businessDayStart(now, timezone), lte: now },
      correctedBy: { is: null },
    },
    select: { type: true },
    distinct: ["type"],
  });
  const have = new Set(rows.map((r) => r.type));
  return { cash: !have.has("CASH"), bank: !have.has("BANK") };
}

/**
 * The latest uncorrected USD rate of each type on file — yesterday's, while
 * today's is still to be entered. The prompt hands it to each RateField so a
 * figure far from it (a slipped digit) gets the deviation hint.
 */
export async function latestDailyRates(
  now: Date = new Date(),
): Promise<{ cash: string | null; bank: string | null }> {
  const [cash, bank] = await Promise.all([
    rateRowOn("USD", now, prisma, "CASH"),
    rateRowOn("USD", now, prisma, "BANK"),
  ]);
  return { cash: cash?.rate.toString() ?? null, bank: bank?.rate.toString() ?? null };
}

const recordDailyRatesCmd = command({
  permission: "settings:manage",
  audit: { action: "exchange-rate.daily", entityType: "ExchangeRate" },
  async handler(ctx, input: { cash?: string; bank?: string }) {
    if (!input.cash && !input.bank) throw new MoneyError("REQUIRED");
    const rows = [];
    if (input.cash) {
      rows.push(await writeRate(ctx, { currency: "USD", type: "CASH", rateToBase: input.cash }));
    }
    if (input.bank) {
      rows.push(await writeRate(ctx, { currency: "USD", type: "BANK", rateToBase: input.bank }));
    }
    // writeRate audits per row; one command is one audit row, so say it once.
    ctx.audit({
      entityId: rows[0].id,
      entityRef: "USD daily",
      after: rows.map((r) => ({ id: r.id, type: r.type, rateToBase: r.rateToBase.toString() })),
    });
    return rows;
  },
});

export function recordDailyRates(input: { cash?: string; bank?: string }) {
  return recordDailyRatesCmd(input);
}

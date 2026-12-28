import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { MEASURE_CURRENCY } from "@/lib/measure";
import { enforce } from "@/lib/rbac/enforce";
import { getSettings } from "@/modules/settings/service";
import type { ResolvedPeriod } from "@/lib/reports/period";

// ---------------------------------------------------------------------------
// The expense summary that sits beside gross margin.
//
// It exists because "profits" does not survive contact with a page showing
// margin alone — the next question is always "where are my expenses?" — and
// answering it on the same screen is cheaper than a second report that resolves
// its period slightly differently.
//
// What it must never become: a profit-and-loss statement. Makhzan is
// single-entry with no chart of accounts (architecture §13), so there is no
// accrual, no depreciation and no provision behind these figures — only what
// somebody typed in. The one derived line is named "gross margin less recorded
// expenses" and that naming is load-bearing: a line called "net profit" is one
// somebody eventually reconciles a tax return against.
//
// R5: manual ledger adjustments never reach here. An Expense is a document with
// something behind it; an adjustment asserts a number with nothing behind it,
// and lives in the ledger rather than in this table at all.
// ---------------------------------------------------------------------------

export type ExpenseSummaryRow = {
  id: string;
  label: string;
  amountBase: string;
  /** Σ the category's dollar values; null when none of its expenses has one. */
  amountMain: string | null;
  count: number;
};

export type ExpenseSummary = {
  rows: ExpenseSummaryRow[];
  totalBase: string;
  baseCurrency: string;
  /**
   * Σ the dollar values; an expense with no dollar value is left out, never
   * counted as zero. Null when the window HAS expenses and none of them is
   * measured — unknown, not zero. A window with no expenses at all is "0".
   */
  totalMain: string | null;
  /** Expenses in the window with no dollar value. */
  unmeasured: number;
  measureCurrency: string;
  /**
   * Gross margin net of what was actually recorded as an expense.
   *
   * Null in, null out: a margin blanked by an uncosted line (R3) cannot be
   * netted against anything, and subtracting expenses from an unknown would
   * invent a number that looks authoritative.
   */
  marginLessExpenses: (marginBase: string | null) => string | null;
  /** The same line in dollars, from the dollar margin and the dollar total; null when either is unknown. */
  marginLessExpensesMain: (marginMain: string | null) => string | null;
};

const ZERO = new Prisma.Decimal(0);

type RawRow = { id: string; name: string; name_en: string | null; total: Prisma.Decimal; total_main: Prisma.Decimal | null; unmeasured: bigint; count: bigint };

export async function runExpenseSummary(period: ResolvedPeriod): Promise<ExpenseSummary> {
  await enforce("expenses:manage");

  const settings = await getSettings();

  const rows = await prisma.$queryRaw<RawRow[]>`
    SELECT
      c."id"                AS id,
      c."name"              AS name,
      c."nameEn"            AS name_en,
      SUM(e."amountBase")   AS total,
      SUM(e."amountMain")    AS total_main,
      COUNT(*) FILTER (WHERE e."amountMain" IS NULL) AS unmeasured,
      COUNT(*)              AS count
    FROM "Expense" e
    JOIN "ExpenseCategory" c ON c."id" = e."categoryId"
    WHERE e."date" >= ${period.from}
      AND e."date" <  ${period.to}
    GROUP BY c."id", c."name", c."nameEn"
    ORDER BY SUM(e."amountMain") DESC NULLS LAST, SUM(e."amountBase") DESC
  `;

  const summary = rows.map((row) => ({
    id: row.id,
    // English name when there is one, matching how categories read elsewhere.
    label: row.name_en || row.name,
    amountBase: (row.total ?? ZERO).toDecimalPlaces(2).toString(),
    amountMain: row.total_main === null ? null : row.total_main.toDecimalPlaces(2).toString(),
    count: Number(row.count),
  }));

  const total = summary.reduce((sum, row) => sum.plus(row.amountBase), ZERO);
  const measured = summary.filter((row) => row.amountMain !== null);
  // Expenses recorded, none measured: an unknown total, never a zero one.
  const totalMain =
    summary.length > 0 && measured.length === 0
      ? null
      : measured.reduce((sum, row) => sum.plus(row.amountMain!), ZERO);
  const unmeasured = rows.reduce((n, row) => n + Number(row.unmeasured), 0);

  return {
    rows: summary,
    totalBase: total.toDecimalPlaces(2).toString(),
    baseCurrency: settings.baseCurrency,
    totalMain: totalMain === null ? null : totalMain.toDecimalPlaces(2).toString(),
    unmeasured,
    measureCurrency: MEASURE_CURRENCY,
    marginLessExpenses: (marginBase) =>
      marginBase === null
        ? null
        : new Prisma.Decimal(marginBase).minus(total).toDecimalPlaces(2).toString(),
    marginLessExpensesMain: (marginMain) =>
      marginMain === null || totalMain === null
        ? null
        : new Prisma.Decimal(marginMain).minus(totalMain).toDecimalPlaces(2).toString(),
  };
}

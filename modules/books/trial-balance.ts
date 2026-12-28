import "server-only";
import { Prisma, type Currency, type LedgerAccountType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { HELD_SQL } from "@/lib/ledger/sql";
import { fiscalYearStart, type MonthRange } from "./period";

// ---------------------------------------------------------------------------
// The trial balance (books 3a, plan Decisions 11 and 12). Per account: opening
// (period < from), movement (from..to, gross debits and credits) and closing,
// all in USD, from POSTED entries only, filtered on period, never on date.
//
// There are no closing entries, so income and expense accounts open at the
// start of the fiscal year containing `from`; everything earlier on them is one
// computed equity line, "Prior years' result", which keeps the opening totals
// balanced.
// ---------------------------------------------------------------------------

type D = Prisma.Decimal;

export type TbRow = {
  /** null = the computed prior years' line. */
  accountId: string | null;
  code: string;
  name: string;
  nameEn: string | null;
  type: LedgerAccountType;
  openingMain: D;
  debitMain: D;
  creditMain: D;
  closingMain: D;
  /** Cash accounts only: the closing balance in the account's own currency. */
  closingHeld: D | null;
  currency: Currency | null;
};

export type TbTotals = { openingDr: D; openingCr: D; debit: D; credit: D; closingDr: D; closingCr: D };

export type TrialBalance = {
  range: MonthRange;
  rows: TbRow[];
  totals: TbTotals;
  balanced: { opening: boolean; movement: boolean; closing: boolean };
};

type Raw = {
  id: string;
  code: string;
  name: string;
  nameEn: string | null;
  type: LedgerAccountType;
  currency: Currency | null;
  opening: string;
  prior: string;
  debit: string;
  credit: string;
  held: string;
};

const ZERO = new Prisma.Decimal(0);
const PROFIT_TYPES: LedgerAccountType[] = ["INCOME", "EXPENSE"];

export async function getTrialBalance(range: MonthRange): Promise<TrialBalance> {
  const settings = await prisma.appSettings.findUnique({ where: { id: "app" }, select: { fiscalYearStartMonth: true } });
  const yearStart = fiscalYearStart(range.from, settings?.fiscalYearStartMonth ?? 1);
  const net = Prisma.sql`(l."debitMain" - l."creditMain")`;

  // `opening` counts what stays on the account; `prior` is what an income or
  // expense account carried before the fiscal year, moved to the computed line.
  const raw = await prisma.$queryRaw<Raw[]>`
    SELECT a."id", a."code", a."name", a."nameEn", a."type", a."currency",
      COALESCE(SUM(CASE WHEN e."period" < ${range.from}
        AND (a."type" NOT IN ('INCOME', 'EXPENSE') OR e."period" >= ${yearStart}) THEN ${net} END), 0)::text AS opening,
      COALESCE(SUM(CASE WHEN a."type" IN ('INCOME', 'EXPENSE') AND e."period" < ${yearStart} THEN ${net} END), 0)::text AS prior,
      COALESCE(SUM(CASE WHEN e."period" >= ${range.from} THEN l."debitMain" END), 0)::text AS debit,
      COALESCE(SUM(CASE WHEN e."period" >= ${range.from} THEN l."creditMain" END), 0)::text AS credit,
      COALESCE(SUM(${Prisma.raw(HELD_SQL)}), 0)::text AS held
    FROM "JournalLine" l
    JOIN "JournalEntry" e ON e."id" = l."entryId"
    JOIN "LedgerAccount" a ON a."id" = l."accountId"
    WHERE e."status" = 'POSTED' AND e."period" <= ${range.to}
    GROUP BY a."id"
    ORDER BY a."code"`;

  let prior = ZERO;
  const rows: TbRow[] = [];
  for (const r of raw) {
    const opening = new Prisma.Decimal(r.opening);
    const debit = new Prisma.Decimal(r.debit);
    const credit = new Prisma.Decimal(r.credit);
    prior = prior.plus(r.prior);
    rows.push({
      accountId: r.id,
      code: r.code,
      name: r.name,
      nameEn: r.nameEn,
      type: r.type,
      openingMain: opening,
      debitMain: debit,
      creditMain: credit,
      closingMain: opening.plus(debit).minus(credit),
      closingHeld: r.currency ? new Prisma.Decimal(r.held) : null,
      currency: r.currency,
    });
  }

  if (!prior.isZero()) {
    const line: TbRow = {
      accountId: null,
      code: "",
      name: "نتائج السنوات السابقة",
      nameEn: "Prior years' result",
      type: "EQUITY",
      openingMain: prior,
      debitMain: ZERO,
      creditMain: ZERO,
      closingMain: prior,
      closingHeld: null,
      currency: null,
    };
    // After the last equity account; before the first income or expense one when there is none.
    const lastEquity = rows.map((r) => r.type).lastIndexOf("EQUITY");
    const firstProfit = rows.findIndex((r) => PROFIT_TYPES.includes(r.type));
    const at = lastEquity >= 0 ? lastEquity + 1 : firstProfit >= 0 ? firstProfit : rows.length;
    rows.splice(at, 0, line);
  }

  // Signed balances are split into debit and credit columns for the totals.
  const sumSide = (pick: (r: TbRow) => D, side: 1 | -1) =>
    rows.reduce((acc, r) => {
      const v = pick(r);
      return side === 1 ? (v.gt(0) ? acc.plus(v) : acc) : v.lt(0) ? acc.plus(v.abs()) : acc;
    }, ZERO);
  const totals: TbTotals = {
    openingDr: sumSide((r) => r.openingMain, 1),
    openingCr: sumSide((r) => r.openingMain, -1),
    debit: rows.reduce((a, r) => a.plus(r.debitMain), ZERO),
    credit: rows.reduce((a, r) => a.plus(r.creditMain), ZERO),
    closingDr: sumSide((r) => r.closingMain, 1),
    closingCr: sumSide((r) => r.closingMain, -1),
  };
  return {
    range,
    rows,
    totals,
    balanced: {
      opening: totals.openingDr.eq(totals.openingCr),
      movement: totals.debit.eq(totals.credit),
      closing: totals.closingDr.eq(totals.closingCr),
    },
  };
}

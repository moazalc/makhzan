import "server-only";
import { Prisma, type Currency, type JournalKind, type LedgerAccountType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { HELD_SQL } from "@/lib/ledger/sql";
import { fiscalYearStart, type MonthRange } from "./period";
import { resolveEntrySources, type SourceLink } from "./sources";

// ---------------------------------------------------------------------------
// Account balances and the per-account ledger (books 3a, plan Decisions 8 and
// 10). A balance is debit − credit in USD; a held balance is the lines' own
// amounts signed the same way. Only POSTED entries count.
//
// The running balance runs over exactly the filtered set (account, party,
// currency) from its opening, never over a searched subset, and is computed by
// one window over the whole range before the page is cut, so page two carries
// on from page one.
// ---------------------------------------------------------------------------

export type AccountSummary = {
  id: string;
  code: string;
  name: string;
  nameEn: string | null;
  type: LedgerAccountType;
  isControl: boolean;
  /** Added by a user, so it can be renamed (systemKey `user:…`). */
  isUser: boolean;
  currency: Currency | null;
  balanceMain: Prisma.Decimal;
  /** Set for accounts with a currency (cash accounts). */
  held: Prisma.Decimal | null;
};

const HELD = Prisma.raw(HELD_SQL);
const dec = (v: string | number | null | undefined) => new Prisma.Decimal(v ?? 0);

type BalanceRow = {
  id: string;
  code: string;
  name: string;
  nameEn: string | null;
  type: LedgerAccountType;
  isControl: boolean;
  isUser: boolean;
  currency: Currency | null;
  usd: string;
  held: string;
};

/** Lines on income and expense accounts before `yearStart` belong to earlier years (plan Decision 12). */
const inYear = (yearStart: string) =>
  Prisma.sql`(a."type" NOT IN ('INCOME', 'EXPENSE') OR e."period" >= ${yearStart})`;

/**
 * Every account with at least one posted line, plus every user-made account
 * (which shows at zero before its first line), by code. Income and expense
 * accounts count only the fiscal year starting at `yearStart`, as the trial
 * balance does; balance-sheet accounts count everything.
 */
export async function listAccountBalances(yearStart: string): Promise<AccountSummary[]> {
  const rows = await prisma.$queryRaw<BalanceRow[]>`
    SELECT a."id", a."code", a."name", a."nameEn", a."type", a."isControl", a."currency",
           (a."systemKey" LIKE 'user:%') AS "isUser",
           COALESCE(SUM(CASE WHEN ${inYear(yearStart)} THEN l."debitMain" - l."creditMain" END), 0)::text AS usd,
           SUM(${HELD})::text AS held
    FROM "LedgerAccount" a
    LEFT JOIN (
      "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId" AND e."status" = 'POSTED'
    ) ON l."accountId" = a."id"
    WHERE e."id" IS NOT NULL OR a."systemKey" LIKE 'user:%'
    GROUP BY a."id"
    ORDER BY a."code"`;
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    nameEn: r.nameEn,
    type: r.type,
    isControl: r.isControl,
    isUser: r.isUser,
    currency: r.currency,
    balanceMain: dec(r.usd),
    held: r.currency ? dec(r.held) : null,
  }));
}

export type LedgerFilter = { accountId: string; range: MonthRange; partyId?: string; currency?: Currency };

export type LedgerLine = {
  lineId: string;
  entryId: string;
  number: string;
  date: Date;
  kind: JournalKind;
  sourceType: string | null;
  source: SourceLink | null;
  partyName: string | null;
  amount: Prisma.Decimal;
  currency: Currency;
  debitMain: Prisma.Decimal;
  creditMain: Prisma.Decimal;
  runningMain: Prisma.Decimal;
  runningHeld: Prisma.Decimal | null;
};

export type Ledger = {
  account: AccountSummary;
  openingMain: Prisma.Decimal;
  openingHeld: Prisma.Decimal | null;
  rows: LedgerLine[];
  total: number;
};

type LineRow = {
  lineId: string;
  entryId: string;
  number: string;
  date: Date;
  kind: JournalKind;
  sourceType: string | null;
  sourceId: string | null;
  partyName: string | null;
  amount: string;
  currency: Currency;
  debitMain: string;
  creditMain: string;
  runMain: string;
  runHeld: string;
};

/**
 * `balanceFrom` is the current fiscal year's first month, for the account's
 * headline balance (income and expense accounts count only that year).
 */
export async function getLedger(
  f: LedgerFilter,
  page: { page: number; pageSize: number },
  balanceFrom?: string,
): Promise<Ledger | null> {
  const acc = await prisma.ledgerAccount.findUnique({
    where: { id: f.accountId },
    select: { id: true, code: true, name: true, nameEn: true, type: true, isControl: true, currency: true, systemKey: true },
  });
  if (!acc) return null;
  const { systemKey, ...accRow } = acc;

  const filtered = Prisma.sql`l."accountId" = ${acc.id} AND e."status" = 'POSTED'
    ${f.partyId ? Prisma.sql`AND l."counterpartyId" = ${f.partyId}` : Prisma.empty}
    ${f.currency ? Prisma.sql`AND l."currency" = ${f.currency}::"Currency"` : Prisma.empty}`;
  const showHeld = Boolean(acc.currency || f.currency);
  // Income and expense accounts open at the start of the fiscal year containing `from`, as in the trial balance.
  const settings = await prisma.appSettings.findUnique({ where: { id: "app" }, select: { fiscalYearStartMonth: true } });
  const yearStart = fiscalYearStart(f.range.from, settings?.fiscalYearStartMonth ?? 1);
  const isProfit = acc.type === "INCOME" || acc.type === "EXPENSE";
  const openingFrom = isProfit ? Prisma.sql`AND e."period" >= ${yearStart}` : Prisma.empty;
  const balanceSince = isProfit && balanceFrom ? Prisma.sql`AND e."period" >= ${balanceFrom}` : Prisma.empty;

  const [[opening], [all], [count], lines] = await Promise.all([
    prisma.$queryRaw<{ usd: string | null; held: string | null }[]>`
      SELECT SUM(l."debitMain" - l."creditMain")::text AS usd, SUM(${HELD})::text AS held
      FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId"
      WHERE ${filtered} AND e."period" < ${f.range.from} ${openingFrom}`,
    prisma.$queryRaw<{ usd: string | null; held: string | null }[]>`
      SELECT SUM(l."debitMain" - l."creditMain")::text AS usd, SUM(${HELD})::text AS held
      FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId"
      WHERE l."accountId" = ${acc.id} AND e."status" = 'POSTED' ${balanceSince}`,
    prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT(*)::int AS n
      FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId"
      WHERE ${filtered} AND e."period" BETWEEN ${f.range.from} AND ${f.range.to}`,
    prisma.$queryRaw<LineRow[]>`
      SELECT t."lineId", t."entryId", t."number", t."date", t."kind", t."sourceType", t."sourceId", t."partyName",
             t.amount, t."currency", t."debitMain", t."creditMain",
             t."runMainRaw"::text AS "runMain", t."runHeldRaw"::text AS "runHeld"
      FROM (
        SELECT l."id" AS "lineId", e."id" AS "entryId", e."number", e."date", e."kind", e."sourceType", e."sourceId",
               tp."name" AS "partyName", l."amount"::text AS amount, l."currency",
               l."debitMain"::text AS "debitMain", l."creditMain"::text AS "creditMain",
               SUM(l."debitMain" - l."creditMain") OVER w AS "runMainRaw",
               SUM(${HELD}) OVER w AS "runHeldRaw",
               ROW_NUMBER() OVER w AS rn
        FROM "JournalLine" l
        JOIN "JournalEntry" e ON e."id" = l."entryId"
        LEFT JOIN "ThirdParty" tp ON tp."id" = l."counterpartyId"
        WHERE ${filtered} AND e."period" BETWEEN ${f.range.from} AND ${f.range.to}
        WINDOW w AS (ORDER BY e."date", e."createdAt", e."number", l."id" ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
      ) t
      ORDER BY t.rn
      OFFSET ${(page.page - 1) * page.pageSize} LIMIT ${page.pageSize}`,
  ]);

  const openingMain = dec(opening?.usd);
  const openingHeld = showHeld ? dec(opening?.held) : null;
  const withSources = await resolveEntrySources(lines);

  return {
    account: { ...accRow, isUser: systemKey.startsWith("user:"), balanceMain: dec(all?.usd), held: acc.currency ? dec(all?.held) : null },
    openingMain,
    openingHeld,
    total: count?.n ?? 0,
    rows: withSources.map((r) => ({
      lineId: r.lineId,
      entryId: r.entryId,
      number: r.number,
      date: r.date,
      kind: r.kind,
      sourceType: r.sourceType,
      source: r.source,
      partyName: r.partyName,
      amount: dec(r.amount),
      currency: r.currency,
      debitMain: dec(r.debitMain),
      creditMain: dec(r.creditMain),
      runningMain: openingMain.plus(dec(r.runMain)),
      runningHeld: openingHeld ? openingHeld.plus(dec(r.runHeld)) : null,
    })),
  };
}

/** The third parties that appear on an account's posted lines, for its party filter. */
export async function ledgerParties(accountId: string): Promise<{ id: string; name: string }[]> {
  return prisma.thirdParty.findMany({
    where: { journalLines: { some: { accountId, entry: { status: "POSTED" } } } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

/**
 * One row of the ledger as the screen and the export show it: the opening
 * balance first (page one only), then the lines.
 */
export type LedgerViewRow = {
  id: string;
  opening: boolean;
  entryId: string | null;
  number: string | null;
  date: Date | null;
  kind: JournalKind | null;
  sourceType: string | null;
  source: SourceLink | null;
  partyName: string | null;
  amount: Prisma.Decimal | null;
  currency: Currency | null;
  debitMain: Prisma.Decimal | null;
  creditMain: Prisma.Decimal | null;
  runningMain: Prisma.Decimal;
  runningHeld: Prisma.Decimal | null;
  /** The currency the held running balance is in. */
  heldCurrency: Currency | null;
};

export function ledgerViewRows(ledger: Ledger, page: number, heldCurrency: Currency | null): LedgerViewRow[] {
  const lines: LedgerViewRow[] = ledger.rows.map((r) => ({
    id: r.lineId,
    opening: false,
    entryId: r.entryId,
    number: r.number,
    date: r.date,
    kind: r.kind,
    sourceType: r.sourceType,
    source: r.source,
    partyName: r.partyName,
    amount: r.amount,
    currency: r.currency,
    debitMain: r.debitMain,
    creditMain: r.creditMain,
    runningMain: r.runningMain,
    runningHeld: r.runningHeld,
    heldCurrency,
  }));
  if (page !== 1) return lines;
  const opening: LedgerViewRow = {
    id: "opening",
    opening: true,
    entryId: null,
    number: null,
    date: null,
    kind: null,
    sourceType: null,
    source: null,
    partyName: null,
    amount: null,
    currency: null,
    debitMain: null,
    creditMain: null,
    runningMain: ledger.openingMain,
    runningHeld: ledger.openingHeld,
    heldCurrency,
  };
  return [opening, ...lines];
}

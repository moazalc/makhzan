import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import type { ResolvedPeriod } from "@/lib/reports/period";
import type { ReportParams, ReportResult } from "@/modules/reports/types";
import { resolveEntrySources } from "./sources";

// ---------------------------------------------------------------------------
// Exchange gain/loss: what other currencies gained or lost between arriving and
// leaving. Read from the journal, the one place every kind of it lands: cash
// leaving a drawer, a bill paid at another rate than it was booked at, a debt
// moved between two people.
//
// The two accounts from before one rate per currency (the bank rate difference
// and the month-end revaluation) are counted with it, so history adds up.
// ---------------------------------------------------------------------------

const ACCOUNTS = ["realisedFx", "bankRateDifference", "unrealisedFx"];

export type ExchangeRow = {
  /** JournalEntry.id */
  id: string;
  date: Date | null;
  /** JournalEntry.sourceType, named by SOURCE_LABELS */
  sourceType: string;
  label: string;
  href: string | null;
  /** + a gain, − a loss, in the main currency. */
  gain: string;
};

const ZERO = new Prisma.Decimal(0);

async function entriesIn(period: ResolvedPeriod): Promise<ExchangeRow[]> {
  const entries = await prisma.journalEntry.findMany({
    where: {
      status: "POSTED",
      date: { gte: period.from, lt: period.to },
      lines: { some: { account: { systemKey: { in: ACCOUNTS } } } },
    },
    orderBy: [{ date: "desc" }, { number: "desc" }],
    select: {
      id: true,
      number: true,
      date: true,
      sourceType: true,
      sourceId: true,
      lines: {
        where: { account: { systemKey: { in: ACCOUNTS } } },
        select: { debitMain: true, creditMain: true },
      },
    },
  });
  const rows = entries
    .map((e) => ({ ...e, gain: e.lines.reduce((s, l) => s.plus(l.creditMain).minus(l.debitMain), ZERO) }))
    .filter((e) => !e.gain.isZero());
  return (await resolveEntrySources(rows)).map((e) => ({
    id: e.id,
    date: e.date,
    sourceType: e.sourceType ?? "",
    label: e.source?.href ? e.source.label : e.number,
    href: e.source?.href ?? null,
    gain: e.gain.toFixed(2),
  }));
}

const totalOf = (rows: ExchangeRow[]): ExchangeRow | null =>
  rows.length === 0
    ? null
    : {
        id: "__total__",
        date: null,
        sourceType: "",
        label: "",
        href: null,
        gain: rows.reduce((s, r) => s.plus(r.gain), ZERO).toFixed(2),
      };

/** Whether anything is being written to the journal this report reads. */
export async function booksAreOn(): Promise<boolean> {
  const settings = await prisma.appSettings.findUnique({ where: { id: "app" }, select: { journalMode: true } });
  return !!settings && settings.journalMode !== "OFF";
}

/** The period's exchange gain or loss, for the cards beside profit. Null while the journal is off. */
export async function runExchangeTotal(period: Pick<ResolvedPeriod, "from" | "to">): Promise<string | null> {
  await enforce("reports:sales");
  await enforce("banking:read");
  if (!(await booksAreOn())) return null;
  const sum = await prisma.journalLine.aggregate({
    where: {
      account: { systemKey: { in: ACCOUNTS } },
      entry: { status: "POSTED", date: { gte: period.from, lt: period.to } },
    },
    _sum: { debitMain: true, creditMain: true },
  });
  return (sum._sum.creditMain ?? ZERO).minus(sum._sum.debitMain ?? ZERO).toFixed(2);
}

export async function runExchange(params: ReportParams<Record<string, never>>): Promise<ReportResult<ExchangeRow>> {
  await enforce("reports:sales");
  await enforce("banking:read");
  const rows = await entriesIn(params.period);
  const before = params.previous ? await entriesIn(params.previous) : null;
  return {
    rows,
    totals: totalOf(rows),
    previous: before && { rows: before, totals: totalOf(before) },
    meta: { rowCount: rows.length, currency: params.measureCurrency },
  };
}

import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { perUsdRateOn } from "@/lib/fx";
import { getSettings } from "@/modules/settings/service";
import { BooksError } from "@/modules/books/accounts";
import { systemAccountId } from "./accounts";
import { firstDayDate, nextPeriod, periodEnd } from "./periods";
import { postJournal, type JournalLineInput } from "./post";
import { reverseJournal } from "./reverse";
import { HELD_SQL } from "./sql";

// ---------------------------------------------------------------------------
// Month-end revaluation (books 3c, Decisions 8-10). Every money account's
// foreign-currency balance is restated in USD at the cash rate of the month's
// last moment. The difference goes to `unrealisedFx`, and the entry is reversed
// on the 1st of the next month, so the books carry booked cost again from there.
//
// The USD sum covers every POSTED entry up to the month, earlier revaluations
// included, while this month's own reversal lands in the next month. So a
// re-close after a reopen posts only what changed.
// ---------------------------------------------------------------------------

/** The money accounts besides cash (Decision 8). */
const MONEY_KEYS = [
  "receivables",
  "customerCredit",
  "payables",
  "loansGiven",
  "loansTaken",
  "salaryAdvances",
  "salariesToPay",
  "expensesToPay",
  "landedCostsToPay",
] as const;

export type RevaluationLine = {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountNameEn: string | null;
  counterpartyId: string | null;
  employeeId: string | null;
  bankAccountId: string | null;
  currency: Currency;
  /** Σ held amount, in `currency`, signed (+ debit). */
  held: Prisma.Decimal;
  /** Σ (debitUsd − creditUsd) as booked so far. */
  usd: Prisma.Decimal;
  /** held ÷ rate, to cents: what the USD should be at month end. */
  target: Prisma.Decimal;
  /** target − usd: the revaluation line. Never zero. */
  diff: Prisma.Decimal;
  /** Units of `currency` per USD at month end. */
  rate: Prisma.Decimal;
};

type GroupRow = {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountNameEn: string | null;
  counterpartyId: string | null;
  employeeId: string | null;
  bankAccountId: string | null;
  currency: Currency;
  held: string;
  usd: string;
};

const ZERO = new Prisma.Decimal(0);

/**
 * What revaluing `period` would post. Groups whose currency has no rate at the
 * month's end are left out of `lines` and their currency is listed in
 * `missingRates`. `total` is Σ diff.
 */
export async function computeRevaluation(
  tx: Prisma.TransactionClient,
  period: string,
): Promise<{ lines: RevaluationLine[]; total: Prisma.Decimal; missingRates: Currency[] }> {
  const { timezone } = await getSettings();
  const at = periodEnd(period, timezone);

  const groups = await tx.$queryRawUnsafe<GroupRow[]>(
    `SELECT l."accountId", a."code" AS "accountCode", a."name" AS "accountName", a."nameEn" AS "accountNameEn",
            l."counterpartyId", l."employeeId", l."bankAccountId", l."currency"::text AS "currency",
            SUM(${HELD_SQL})::text AS "held",
            SUM(l."debitUsd" - l."creditUsd")::text AS "usd"
       FROM "JournalLine" l
       JOIN "JournalEntry" e ON e."id" = l."entryId"
       JOIN "LedgerAccount" a ON a."id" = l."accountId"
      WHERE e."status" = 'POSTED' AND e."period" <= $1
        AND l."currency"::text <> 'USD'
        AND (a."systemKey" LIKE 'cash:%' OR a."systemKey" = ANY($2::text[]))
      GROUP BY l."accountId", a."code", a."name", a."nameEn", l."counterpartyId", l."employeeId", l."bankAccountId", l."currency"
      ORDER BY a."code", l."currency", l."counterpartyId" NULLS FIRST, l."employeeId" NULLS FIRST, l."bankAccountId" NULLS FIRST`,
    period,
    [...MONEY_KEYS],
  );

  const rates = new Map<Currency, Prisma.Decimal | null>();
  for (const c of new Set(groups.map((g) => g.currency))) rates.set(c, await perUsdRateOn(c, at, tx));

  const lines: RevaluationLine[] = [];
  for (const g of groups) {
    const rate = rates.get(g.currency);
    if (!rate) continue;
    const held = new Prisma.Decimal(g.held);
    const usd = new Prisma.Decimal(g.usd);
    const target = held.div(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const diff = target.minus(usd);
    if (diff.isZero()) continue;
    lines.push({
      accountId: g.accountId,
      accountCode: g.accountCode,
      accountName: g.accountName,
      accountNameEn: g.accountNameEn,
      counterpartyId: g.counterpartyId,
      employeeId: g.employeeId,
      bankAccountId: g.bankAccountId,
      currency: g.currency,
      held,
      usd,
      target,
      diff,
      rate,
    });
  }

  const missingRates = [...rates].filter(([, r]) => !r).map(([c]) => c);
  const total = lines.reduce((s, l) => s.plus(l.diff), ZERO);
  return { lines, total, missingRates };
}

/**
 * Posts the month-end revaluation of `period`, dated its last moment, and its
 * reversal on the 1st of the next month. Null when nothing needs revaluing.
 * Throws BooksError("NO_RATE") when a currency held has no rate at month end.
 */
export async function postRevaluation(
  tx: Prisma.TransactionClient,
  period: string,
  createdById: string | null,
): Promise<{ entryId: string; reversalId: string } | null> {
  const { lines, total, missingRates } = await computeRevaluation(tx, period);
  if (missingRates.length > 0) throw new BooksError("NO_RATE", `No rate at the end of ${period} for ${missingRates.join(", ")}`);
  if (lines.length === 0) return null;

  const input: JournalLineInput[] = lines.map((l) => ({
    accountId: l.accountId,
    ...(l.diff.isPositive() ? { debitUsd: l.diff } : { creditUsd: l.diff.abs() }),
    amount: ZERO,
    currency: l.currency,
    rate: l.rate,
    counterpartyId: l.counterpartyId,
    employeeId: l.employeeId,
    bankAccountId: l.bankAccountId,
  }));
  if (!total.isZero()) {
    const fx = await systemAccountId(tx, "unrealisedFx");
    const amount = total.abs();
    input.push({
      accountId: fx,
      // The groups gained `total` in USD; the other side is unrealised FX.
      ...(total.isPositive() ? { creditUsd: amount } : { debitUsd: amount }),
      amount,
      currency: "USD",
      rate: "1",
    });
  }

  const { timezone } = await getSettings();
  const entry = await postJournal(tx, {
    date: periodEnd(period, timezone),
    kind: "REVALUATION",
    sourceType: "REVALUATION",
    sourceId: period,
    reason: `Month-end revaluation ${period}`,
    createdById,
    lines: input,
  });
  const reversal = await reverseJournal(tx, {
    entryId: entry.id,
    date: firstDayDate(nextPeriod(period), timezone),
    reason: `Revaluation reversal ${period}`,
    createdById,
  });
  return { entryId: entry.id, reversalId: reversal.id };
}

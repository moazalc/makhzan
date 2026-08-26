import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Currency } from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { command } from "@/lib/command";
import { getBaseCurrency } from "@/lib/fx";
import { decimalToString } from "@/lib/format";
import { CURRENCIES } from "@/lib/currencies";
import type { ExchangeRateInput } from "./schema";
import { contains, searchWhere } from "@/lib/search";

// ---------------------------------------------------------------------------
// Exchange rates (prisma/schema/money.prisma).
//
// Append-only by design: there is no update and no delete. A wrong rate is
// corrected by entering a new row, because a document that quoted yesterday's
// rate froze that number into its `*Base` columns and must keep explaining
// itself. Editing the rate row would leave the document's frozen total
// unexplainable by the table it came from.
//
// The base currency never gets a row — its rate is 1 by definition, and a row
// saying otherwise would be a contradiction the FX layer would have to resolve.
// ---------------------------------------------------------------------------

export class MoneyError extends Error {
  constructor(
    public readonly code:
      | "BASE_CURRENCY" // tried to record a rate for the base currency itself
      | "DUPLICATE_DATE", // a rate for this currency already exists on that date
  ) {
    super(code);
    this.name = "MoneyError";
  }
}

/** Serialized row — Decimal and Date don't survive the server→client boundary. */
export type ExchangeRateRow = {
  id: string;
  currency: Currency;
  effectiveFrom: string; // "YYYY-MM-DD"
  rateToBase: string;
  note: string | null;
  userId: string | null;
  userName: string | null;
  userImagePath: string | null;
  createdAt: Date;
};

/** The currency's latest rate, for the "today" panel at the top of the page. */
export type LatestRate = {
  currency: Currency;
  rate: ExchangeRateRow | null;
};

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Parse a "YYYY-MM-DD" form value into the UTC midnight a `@db.Date` stores. */
function parseDay(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function toRow(row: {
  id: string;
  currency: Currency;
  effectiveFrom: Date;
  rateToBase: Prisma.Decimal;
  note: string | null;
  createdAt: Date;
  user: { id: string; name: string; imagePath: string | null } | null;
}): ExchangeRateRow {
  return {
    id: row.id,
    currency: row.currency,
    effectiveFrom: isoDay(row.effectiveFrom),
    rateToBase: decimalToString(row.rateToBase),
    note: row.note,
    userId: row.user?.id ?? null,
    userName: row.user?.name ?? null,
    userImagePath: row.user?.imagePath ?? null,
    createdAt: row.createdAt,
  };
}

const SELECT = {
  id: true,
  currency: true,
  effectiveFrom: true,
  rateToBase: true,
  note: true,
  createdAt: true,
  user: { select: { id: true, name: true, imagePath: true } },
} as const;

/**
 * Rate history, newest first. Not a DataTable list: the whole table is a
 * handful of rows per currency and it is read as a history, not searched.
 */
export async function listExchangeRates(limit = 200): Promise<ExchangeRateRow[]> {
  await enforce("settings:read");
  const rows = await prisma.exchangeRate.findMany({
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    take: limit,
    select: SELECT,
  });
  return rows.map(toRow);
}

/**
 * The current rate for every non-base currency — including the ones that have
 * none, as an explicit null. A missing rate is the interesting case: it is what
 * makes a purchase order in that currency fail, so the page has to show the gap
 * rather than omit the row.
 */
export async function getLatestRates(): Promise<LatestRate[]> {
  await enforce("settings:read");
  const base = await getBaseCurrency();
  const foreign = CURRENCIES.map((c) => c.code).filter((code) => code !== base);

  const rows = await Promise.all(
    foreign.map(async (currency) => {
      const row = await prisma.exchangeRate.findFirst({
        where: { currency, effectiveFrom: { lte: new Date() } },
        orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
        select: SELECT,
      });
      return { currency, rate: row ? toRow(row) : null };
    }),
  );
  return rows;
}

const recordExchangeRateCmd = command({
  permission: "settings:manage",
  audit: { action: "exchange-rate.record", entityType: "ExchangeRate" },
  async handler(ctx, input: ExchangeRateInput) {
    const base = await getBaseCurrency();
    if (input.currency === base) throw new MoneyError("BASE_CURRENCY");

    const effectiveFrom = parseDay(input.effectiveFrom);
    const clash = await ctx.tx.exchangeRate.findUnique({
      where: { currency_effectiveFrom: { currency: input.currency, effectiveFrom } },
      select: { id: true },
    });
    // The @@unique would catch this anyway, but as a 500 rather than a field
    // error — and "you already set USD for today" is the most likely mistake.
    if (clash) throw new MoneyError("DUPLICATE_DATE");

    const row = await ctx.tx.exchangeRate.create({
      data: {
        currency: input.currency,
        effectiveFrom,
        rateToBase: new Prisma.Decimal(input.rateToBase),
        note: input.note ?? null,
        userId: ctx.user.id,
      },
    });

    ctx.audit({
      entityId: row.id,
      entityRef: `${row.currency} ${isoDay(row.effectiveFrom)}`,
      after: {
        currency: row.currency,
        effectiveFrom: isoDay(row.effectiveFrom),
        rateToBase: decimalToString(row.rateToBase),
      },
    });
    return row;
  },
});

export function recordExchangeRate(input: ExchangeRateInput) {
  return recordExchangeRateCmd(input);
}

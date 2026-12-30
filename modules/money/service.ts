import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type {
  Currency,
  InvoiceDirection,
  RateType,
} from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { command, type CommandCtx } from "@/lib/command";
import { getCurrencies, getMainCurrency } from "@/lib/fx";
import { mainValue, plusMain, sameRate, typedRate } from "@/lib/measure";
import { decimalToString } from "@/lib/format";
import { getSettings } from "@/modules/settings/service";
import { businessIsoDay } from "@/lib/reports/period";
import type { ExchangeRateCorrectionInput, ExchangeRateInput } from "./schema";

// ---------------------------------------------------------------------------
// Exchange rates (prisma/schema/money.prisma).
//
// A rate takes effect from a moment, and a day can hold as many as the street
// rate moves through. Rows are never edited or deleted: a document that quoted
// a rate froze that number into its own columns and must keep explaining
// itself, so the table that number came from keeps it too.
//
// Two different acts both look like "a second number today", and they mean
// opposite things for the documents made before them:
//
//   - a NEW rate: the market moved. Earlier documents were right; it applies
//     from now on.
//   - a CORRECTION: the last number was a typo. Earlier documents froze a wrong
//     number, so the correction fixes the drafts and lists what was already
//     posted, to be undone and entered again by hand.
//
// The main currency never gets a row — its rate is 1 by definition, and a row
// saying otherwise would be a contradiction the FX layer would have to resolve.
// ---------------------------------------------------------------------------

export class MoneyError extends Error {
  constructor(
    public readonly code:
      | "BASE_CURRENCY" // tried to record a rate for the main currency itself
      | "NOT_FOUND" // the rate being corrected does not exist
      | "ALREADY_CORRECTED" // that rate was corrected already: correct the correction
      | "SAME_RATE" // the correction is the number it corrects
      | "REQUIRED", // the daily prompt with nothing filled in
  ) {
    super(code);
    this.name = "MoneyError";
  }
}

/** Serialized row — Decimal and Date don't survive the server→client boundary. */
export type ExchangeRateRow = {
  id: string;
  currency: Currency;
  /** Cash or bank (مصرف). */
  type: RateType;
  effectiveFrom: Date;
  /** What one unit is worth in the main currency; screens quote it either way round. */
  rateToMain: string;
  note: string | null;
  userId: string | null;
  userName: string | null;
  userImagePath: string | null;
  createdAt: Date;
  /** The rate this row corrects, when it is a correction. */
  corrects: string | null;
  /** The rate that replaced this one, when it was corrected. */
  correctedTo: string | null;
};

/** The currency's latest rate, for the "today" panel at the top of the page. */
export type LatestRate = {
  currency: Currency;
  rate: ExchangeRateRow | null;
  /** The bank (مصرف) rate; null while none was ever entered. */
  bank: ExchangeRateRow | null;
};

/** Parse a "YYYY-MM-DD" form value into UTC midnight, the start of that day. */
function parseDay(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

const SELECT = {
  id: true,
  currency: true,
  type: true,
  effectiveFrom: true,
  rateToMain: true,
  note: true,
  createdAt: true,
  user: { select: { id: true, name: true, imagePath: true } },
  corrects: { select: { rateToMain: true } },
  correctedBy: { select: { rateToMain: true } },
} as const;

function toRow(row: Prisma.CurrencyRateGetPayload<{ select: typeof SELECT }>): ExchangeRateRow {
  return {
    id: row.id,
    currency: row.currency,
    type: row.type,
    effectiveFrom: row.effectiveFrom,
    rateToMain: decimalToString(row.rateToMain),
    note: row.note,
    userId: row.user?.id ?? null,
    userName: row.user?.name ?? null,
    userImagePath: row.user?.imagePath ?? null,
    createdAt: row.createdAt,
    corrects: row.corrects ? decimalToString(row.corrects.rateToMain) : null,
    correctedTo: row.correctedBy ? decimalToString(row.correctedBy.rateToMain) : null,
  };
}

/**
 * Rate history, newest first. Not a DataTable list: the whole table is a
 * handful of rows per currency and it is read as a history, not searched.
 */
export async function listExchangeRates(limit = 200): Promise<ExchangeRateRow[]> {
  await enforce("settings:read");
  const rows = await prisma.currencyRate.findMany({
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    take: limit,
    select: SELECT,
  });
  return rows.map(toRow);
}

/**
 * The current rate for every other currency — including the ones that have
 * none, as an explicit null. A missing rate is the interesting case: it is what
 * makes a purchase order in that currency fail, so the page has to show the gap
 * rather than omit the row.
 */
export async function getLatestRates(): Promise<LatestRate[]> {
  await enforce("settings:read");
  const main = await getMainCurrency();
  const foreign = (await getCurrencies()).filter((code) => code !== main);

  const latest = async (currency: Currency, type: RateType) => {
    const row = await prisma.currencyRate.findFirst({
      where: { currency, type, effectiveFrom: { lte: new Date() }, correctedBy: { is: null } },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
      select: SELECT,
    });
    return row && toRow(row);
  };
  return Promise.all(
    foreign.map(async (currency) => ({
      currency,
      rate: await latest(currency, "CASH"),
      bank: await latest(currency, "BANK"),
    })),
  );
}

/** One rate row, inside a caller's command. The daily prompt writes several. */
export async function writeRate(ctx: CommandCtx, input: ExchangeRateInput) {
  const main = await getMainCurrency();
  if (input.currency === main) throw new MoneyError("BASE_CURRENCY");
  // Today (or no day) takes effect NOW. A missed earlier day is entered from
  // that day's start, so it covers the whole day it was missing for.
  const now = new Date();
  const { timezone } = await getSettings();
  const effectiveFrom =
    !input.effectiveFrom || input.effectiveFrom >= businessIsoDay(now, timezone)
      ? now
      : parseDay(input.effectiveFrom);

  const row = await ctx.tx.currencyRate.create({
    data: {
      currency: input.currency,
      type: input.type ?? "CASH",
      effectiveFrom,
      rateToMain: typedRate(input),
      note: input.note ?? null,
      userId: ctx.user.id,
    },
  });

  ctx.audit({
    entityId: row.id,
    entityRef: `${row.currency} ${row.effectiveFrom.toISOString()}`,
    after: {
      currency: row.currency,
      type: row.type,
      effectiveFrom: row.effectiveFrom.toISOString(),
      rateToMain: decimalToString(row.rateToMain),
    },
  });
  return row;
}

const recordExchangeRateCmd = command({
  permission: "settings:manage",
  audit: { action: "exchange-rate.record", entityType: "ExchangeRate" },
  async handler(ctx, input: ExchangeRateInput) {
    return writeRate(ctx, input);
  },
});

export function recordExchangeRate(input: ExchangeRateInput) {
  return recordExchangeRateCmd(input);
}

// --- Corrections ------------------------------------------------------------

/**
 * What a correction does to something that used the wrong rate:
 *
 *   update   still a draft (or an order nothing has been built on): its rate
 *            and frozen figures move to the corrected number.
 *   locked   posted. Changing a payment's rate would change how much of the
 *            debt it paid, so it stays, and is undone and entered again by hand.
 *
 * A posted document in the main currency is not listed at all: its figures are
 * in that currency, so no rate decided them.
 */
export type RateUsageAction = "update" | "locked";

export type RateUsageRow = {
  kind: "order" | "invoice" | "cash";
  id: string;
  label: string;
  direction: InvoiceDirection | null;
  /** A customer or vendor; for a cash row, the account. */
  partyName: string;
  currency: Currency;
  date: Date;
  total: string | null;
  action: RateUsageAction;
};

type Db = Prisma.TransactionClient | typeof prisma;

/** The rate row, or NOT_FOUND. */
async function rateOrThrow(db: Db, id: string) {
  const row = await db.currencyRate.findUnique({
    where: { id },
    select: {
      id: true,
      currency: true,
      type: true,
      effectiveFrom: true,
      rateToMain: true,
      createdAt: true,
      correctedBy: { select: { id: true } },
    },
  });
  if (!row) throw new MoneyError("NOT_FOUND");
  return row;
}

/** Everything that used `rate`: the drafts a correction moves, and what is posted. */
async function usageOf(db: Db, rate: Awaited<ReturnType<typeof rateOrThrow>>) {
  const main = await getMainCurrency();
  const linked = { rateId: rate.id };
  // A rate typed the other way round carries ten digits, so "exactly" is within that.
  const slack = rate.rateToMain.times("0.000000001");
  const [orders, invoices, posted, cash] = await Promise.all([
    db.order.findMany({
      where: {
        receipts: { none: {} },
        ...linked,
        OR: [{ invoice: { is: null } }, { invoice: { status: "DRAFT" } }],
      },
      select: {
        id: true,
        ref: true,
        direction: true,
        currency: true,
        date: true,
        customer: { select: { name: true } },
      },
    }),
    db.invoice.findMany({
      where: { ...linked, status: "DRAFT" },
      select: {
        ...INVOICE_ROW,
        subtotal: true,
        taxTotal: true,
        refundedAmount: true,
        lateDiscount: true,
      },
    }),
    db.invoice.findMany({
      where: { ...linked, status: { not: "DRAFT" }, currency: { not: main } },
      select: INVOICE_ROW,
    }),
    // Money freezes the number, not a link to it, so it is found by the number:
    // movements entered since this rate was, at exactly it.
    db.accountTransaction.findMany({
      where: {
        createdAt: { gte: rate.createdAt },
        account: { currency: rate.currency },
        // The other named rate may have been the same number that day.
        OR: [{ rateType: rate.type }, { rateType: null }],
        rateToMain: { gte: rate.rateToMain.minus(slack), lte: rate.rateToMain.plus(slack) },
        reversalOf: { is: null },
        reversedBy: { is: null },
      },
      select: {
        id: true,
        ref: true,
        amountDelta: true,
        valueDate: true,
        account: { select: { name: true, currency: true } },
      },
      take: 500,
    }),
  ]);
  return { orders, invoices, posted, cash };
}

const INVOICE_ROW = {
  id: true,
  ref: true,
  number: true,
  direction: true,
  currency: true,
  date: true,
  total: true,
  customer: { select: { name: true } },
  walkInName: true,
} as const;

/** What used rate `id` — what the correction dialog lists before anything changes. */
export async function getRateUsage(id: string): Promise<RateUsageRow[]> {
  await enforce("settings:read");
  const { orders, invoices, posted, cash } = await usageOf(prisma, await rateOrThrow(prisma, id));
  const invoiceRow = (i: (typeof posted)[number], action: RateUsageAction): RateUsageRow => ({
    kind: "invoice",
    id: i.id,
    label: i.number ?? i.ref,
    direction: i.direction,
    partyName: i.walkInName ?? i.customer.name,
    currency: i.currency,
    date: i.date,
    total: decimalToString(i.total),
    action,
  });
  const rows: RateUsageRow[] = [
    ...orders.map((o) => ({
      kind: "order" as const,
      id: o.id,
      label: o.ref,
      direction: o.direction,
      partyName: o.customer.name,
      currency: o.currency,
      date: o.date,
      total: null,
      action: "update" as const,
    })),
    ...invoices.map((i) => invoiceRow(i, "update")),
    ...posted.map((i) => invoiceRow(i, "locked")),
    ...cash.map((c) => ({
      kind: "cash" as const,
      id: c.id,
      label: c.ref ?? "—",
      direction: null,
      partyName: c.account.name,
      currency: c.account.currency,
      date: c.valueDate,
      total: decimalToString(c.amountDelta),
      action: "locked" as const,
    })),
  ];
  return rows.sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** A draft invoice's main-currency figures at `rate`, the way the invoice service writes them. */
function measureInvoice(
  i: Record<"subtotal" | "taxTotal" | "refundedAmount" | "lateDiscount", Prisma.Decimal>,
  rate: Prisma.Decimal,
) {
  const subtotalMain = mainValue(i.subtotal, rate);
  const taxTotalMain = mainValue(i.taxTotal, rate);
  return {
    subtotalMain,
    taxTotalMain,
    totalMain: plusMain(subtotalMain, taxTotalMain),
    refundedAmountMain: mainValue(i.refundedAmount, rate),
    lateDiscountMain: mainValue(i.lateDiscount, rate),
  };
}

export type CorrectionResult = { id: string; updated: number; locked: number };

const correctExchangeRateCmd = command({
  permission: "settings:manage",
  audit: { action: "exchange-rate.correct", entityType: "ExchangeRate" },
  async handler(ctx, input: ExchangeRateCorrectionInput): Promise<CorrectionResult> {
    const wrong = await rateOrThrow(ctx.tx, input.id);
    if (wrong.correctedBy) throw new MoneyError("ALREADY_CORRECTED");
    const rate = typedRate(input);
    if (sameRate(rate, wrong.rateToMain)) throw new MoneyError("SAME_RATE");

    // Same moment as the row it replaces, so it covers exactly the time the
    // wrong number did — lookups skip the corrected row from now on.
    const row = await ctx.tx.currencyRate.create({
      data: {
        currency: wrong.currency,
        type: wrong.type,
        effectiveFrom: wrong.effectiveFrom,
        rateToMain: rate,
        note: input.note,
        userId: ctx.user.id,
        correctsId: wrong.id,
      },
    });

    const { orders, invoices, posted, cash } = await usageOf(ctx.tx, wrong);
    for (const o of orders) {
      await ctx.tx.order.update({
        where: { id: o.id },
        data: { rateToMain: rate, rateId: row.id },
      });
    }
    for (const i of invoices) {
      // A draft's worth was frozen at the wrong rate too.
      await ctx.tx.invoice.update({
        where: { id: i.id },
        data: { rateToMain: rate, rateId: row.id, ...measureInvoice(i, rate) },
      });
    }
    const updated = orders.length + invoices.length;
    const locked = posted.length + cash.length;

    ctx.audit({
      entityId: row.id,
      entityRef: `${row.currency} ${row.effectiveFrom.toISOString()}`,
      before: { rateToMain: decimalToString(wrong.rateToMain) },
      after: {
        rateToMain: decimalToString(row.rateToMain),
        reason: input.note,
        documentsUpdated: updated,
        documentsLocked: locked,
      },
    });
    return { id: row.id, updated, locked };
  },
});

/**
 * Fix a mistyped rate: a new row replacing it from the same moment, and every
 * draft that froze the wrong number moved to the right one (see RateUsageAction).
 */
export function correctExchangeRate(input: ExchangeRateCorrectionInput) {
  return correctExchangeRateCmd(input);
}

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
import { getCurrencies, getBaseCurrency, getMainCurrency, toBase } from "@/lib/fx";
import { MEASURE_CURRENCY, plusMain, toMain } from "@/lib/measure";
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
// The base currency never gets a row — its rate is 1 by definition, and a row
// saying otherwise would be a contradiction the FX layer would have to resolve.
// ---------------------------------------------------------------------------

export class MoneyError extends Error {
  constructor(
    public readonly code:
      | "BASE_CURRENCY" // tried to record a rate for the base currency itself
      | "NOT_FOUND" // the rate being corrected does not exist
      | "ALREADY_CORRECTED" // that rate was corrected already: correct the correction
      | "SAME_RATE", // the correction is the number it corrects
  ) {
    super(code);
    this.name = "MoneyError";
  }
}

/** Serialized row — Decimal and Date don't survive the server→client boundary. */
export type ExchangeRateRow = {
  id: string;
  currency: Currency;
  type: RateType;
  effectiveFrom: Date;
  rateToBase: string;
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
  rateToBase: true,
  note: true,
  createdAt: true,
  user: { select: { id: true, name: true, imagePath: true } },
  corrects: { select: { rateToBase: true } },
  correctedBy: { select: { rateToBase: true } },
} as const;

function toRow(row: Prisma.ExchangeRateGetPayload<{ select: typeof SELECT }>): ExchangeRateRow {
  return {
    id: row.id,
    currency: row.currency,
    type: row.type,
    effectiveFrom: row.effectiveFrom,
    rateToBase: decimalToString(row.rateToBase),
    note: row.note,
    userId: row.user?.id ?? null,
    userName: row.user?.name ?? null,
    userImagePath: row.user?.imagePath ?? null,
    createdAt: row.createdAt,
    corrects: row.corrects ? decimalToString(row.corrects.rateToBase) : null,
    correctedTo: row.correctedBy ? decimalToString(row.correctedBy.rateToBase) : null,
  };
}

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
  const foreign = (await getCurrencies()).filter((code) => code !== base);

  const rows = await Promise.all(
    foreign.map(async (currency) => {
      const row = await prisma.exchangeRate.findFirst({
        where: {
          currency,
          // Old bank rates stay in the history and are never "the" rate.
          type: "CASH",
          effectiveFrom: { lte: new Date() },
          correctedBy: { is: null },
        },
        orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
        select: SELECT,
      });
      return { currency, rate: row ? toRow(row) : null };
    }),
  );
  return rows;
}

async function writeRate(ctx: CommandCtx, input: ExchangeRateInput) {
  const base = await getBaseCurrency();
  if (input.currency === base) throw new MoneyError("BASE_CURRENCY");
  // Today (or no day) takes effect NOW. A missed earlier day is entered from
  // that day's start, so it covers the whole day it was missing for.
  const now = new Date();
  const { timezone } = await getSettings();
  const effectiveFrom =
    !input.effectiveFrom || input.effectiveFrom >= businessIsoDay(now, timezone)
      ? now
      : parseDay(input.effectiveFrom);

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
    entityRef: `${row.currency} ${row.effectiveFrom.toISOString()}`,
    after: {
      currency: row.currency,
      effectiveFrom: row.effectiveFrom.toISOString(),
      rateToBase: decimalToString(row.rateToBase),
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
  const row = await db.exchangeRate.findUnique({
    where: { id },
    select: {
      id: true,
      currency: true,
      type: true,
      effectiveFrom: true,
      rateToBase: true,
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
  const linked = { OR: [{ rateId: rate.id }, { usdRateId: rate.id }] };
  const [orders, invoices, posted, cash] = await Promise.all([
    db.order.findMany({
      where: {
        receipts: { none: {} },
        AND: [linked, { OR: [{ invoice: { is: null } }, { invoice: { status: "DRAFT" } }] }],
      },
      select: {
        id: true,
        ref: true,
        direction: true,
        currency: true,
        date: true,
        rateId: true,
        usdRateId: true,
        customer: { select: { name: true } },
      },
    }),
    db.invoice.findMany({
      where: { ...linked, status: "DRAFT" },
      select: {
        ...INVOICE_ROW,
        subtotal: true,
        taxTotal: true,
        rateId: true,
        usdRateId: true,
        usdRate: true,
        subtotalBase: true,
        taxTotalBase: true,
        refundedAmountBase: true,
        lateDiscountBase: true,
        totalMain: true,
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
        account: { currency: { not: main } },
        reversalOf: { is: null },
        reversedBy: { is: null },
        OR: [
          { account: { currency: rate.currency }, exchangeRate: rate.rateToBase },
          ...(rate.currency === MEASURE_CURRENCY ? [{ usdRate: rate.rateToBase }] : []),
        ],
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

/** A draft invoice's USD figures at `usdRate`, the way the invoice service writes them. */
function measureInvoice(i: {
  subtotalBase: Prisma.Decimal;
  taxTotalBase: Prisma.Decimal;
  refundedAmountBase: Prisma.Decimal;
  lateDiscountBase: Prisma.Decimal;
  usdRate: Prisma.Decimal | null;
}) {
  const subtotalMain = toMain(i.subtotalBase, i.usdRate);
  const taxTotalMain = toMain(i.taxTotalBase, i.usdRate);
  return {
    subtotalMain,
    taxTotalMain,
    totalMain: plusMain(subtotalMain, taxTotalMain),
    refundedAmountMain: toMain(i.refundedAmountBase, i.usdRate),
    lateDiscountMain: toMain(i.lateDiscountBase, i.usdRate),
  };
}

export type CorrectionResult = { id: string; updated: number; locked: number };

const correctExchangeRateCmd = command({
  permission: "settings:manage",
  audit: { action: "exchange-rate.correct", entityType: "ExchangeRate" },
  async handler(ctx, input: ExchangeRateCorrectionInput): Promise<CorrectionResult> {
    const wrong = await rateOrThrow(ctx.tx, input.id);
    if (wrong.correctedBy) throw new MoneyError("ALREADY_CORRECTED");
    const rate = new Prisma.Decimal(input.rateToBase);
    if (rate.equals(wrong.rateToBase)) throw new MoneyError("SAME_RATE");

    // Same moment as the row it replaces, so it covers exactly the time the
    // wrong number did — lookups skip the corrected row from now on.
    const row = await ctx.tx.exchangeRate.create({
      data: {
        currency: wrong.currency,
        type: wrong.type,
        effectiveFrom: wrong.effectiveFrom,
        rateToBase: rate,
        note: input.note,
        userId: ctx.user.id,
        correctsId: wrong.id,
      },
    });

    const { orders, invoices, posted, cash } = await usageOf(ctx.tx, wrong);
    for (const o of orders) {
      await ctx.tx.order.update({
        where: { id: o.id },
        data: {
          ...(o.rateId === wrong.id && { exchangeRate: rate, rateId: row.id }),
          ...(o.usdRateId === wrong.id && { usdRate: rate, usdRateId: row.id }),
        },
      });
    }
    for (const i of invoices) {
      // A draft's base figures were frozen at the wrong rate too. Same
      // arithmetic as the invoice service's `baseTotals`.
      const docRate = i.rateId === wrong.id;
      const subtotalBase = docRate ? toBase(i.subtotal, rate) : i.subtotalBase;
      const taxTotalBase = docRate ? toBase(i.taxTotal, rate) : i.taxTotalBase;
      const usdRate = i.usdRateId === wrong.id ? rate : i.usdRate;
      await ctx.tx.invoice.update({
        where: { id: i.id },
        data: {
          ...(docRate && {
            exchangeRate: rate,
            rateId: row.id,
            subtotalBase,
            taxTotalBase,
            totalBase: subtotalBase.plus(taxTotalBase),
          }),
          ...(i.usdRateId === wrong.id && { usdRate: rate, usdRateId: row.id }),
          ...(i.totalMain !== null && measureInvoice({ ...i, subtotalBase, taxTotalBase, usdRate })),
        },
      });
    }
    const updated = orders.length + invoices.length;
    const locked = posted.length + cash.length;

    ctx.audit({
      entityId: row.id,
      entityRef: `${row.currency} ${row.effectiveFrom.toISOString()}`,
      before: { rateToBase: decimalToString(wrong.rateToBase) },
      after: {
        rateToBase: decimalToString(row.rateToBase),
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

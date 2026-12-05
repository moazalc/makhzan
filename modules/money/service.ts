import "server-only";
import { repostIfPosted } from "@/lib/ledger/shadow";
import { Prisma } from "@/lib/generated/prisma/client";
import type {
  Currency,
  InvoiceDirection,
  InvoiceType,
  RateType,
} from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { command, type CommandCtx } from "@/lib/command";
import { getBaseCurrency, toBase } from "@/lib/fx";
import { counterBankRateDiffUsd, plusUsd, toUsd } from "@/lib/measure";
import { decimalToString } from "@/lib/format";
import { CURRENCIES } from "@/lib/currencies";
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
//     number, so the correction lists them (through their rateId / usdRateId
//     links) and fixes the ones that can still change.
//
// The base currency never gets a row — its rate is 1 by definition, and a row
// saying otherwise would be a contradiction the FX layer would have to resolve.
// ---------------------------------------------------------------------------

export class MoneyError extends Error {
  constructor(
    public readonly code:
      | "BASE_CURRENCY" // tried to record a rate for the base currency itself
      | "BANK_RATE_USD_ONLY" // only the dollar has a bank rate
      | "NOT_FOUND" // the rate being corrected does not exist
      | "ALREADY_CORRECTED" // that rate was corrected already: correct the correction
      | "REQUIRED" // the daily prompt was submitted with no rate at all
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
  /** The cash rate. */
  rate: ExchangeRateRow | null;
  /** The bank (مصرف) rate: always null for a currency other than USD. */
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
  const foreign = CURRENCIES.map((c) => c.code).filter((code) => code !== base);

  const rows = await Promise.all(
    foreign.map(async (currency) => {
      const latest = async (type: RateType) => {
        const row = await prisma.exchangeRate.findFirst({
          where: {
            currency,
            type,
            effectiveFrom: { lte: new Date() },
            correctedBy: { is: null },
          },
          orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
          select: SELECT,
        });
        return row ? toRow(row) : null;
      };
      return {
        currency,
        rate: await latest("CASH"),
        bank: currency === "USD" ? await latest("BANK") : null,
      };
    }),
  );
  return rows;
}

/**
 * The one place a rate row is written, so the one-rate form and the daily
 * prompt share every rule (base refused, bank is USD-only, "today" is now).
 */
export async function writeRate(ctx: CommandCtx, input: ExchangeRateInput) {
  const base = await getBaseCurrency();
  if (input.currency === base) throw new MoneyError("BASE_CURRENCY");
  const type = input.type ?? "CASH";
  if (type === "BANK" && input.currency !== "USD") {
    throw new MoneyError("BANK_RATE_USD_ONLY");
  }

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
      type,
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
      type: row.type,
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
 * What a correction does to one document that froze the wrong rate:
 *
 *   update   still a draft (or an order nothing has been built on): its rate
 *            and base figures are re-frozen at the corrected number.
 *   measure  posted, but the wrong rate was only its DOLLAR rate (an LYD sale):
 *            that is a measurement nobody owes against, so it is updated.
 *   locked   posted, and the wrong rate decided what is owed (a USD invoice):
 *            it stays as issued and is fixed the usual way, with a return.
 */
export type RateUsageAction = "update" | "measure" | "locked";

export type RateUsageRow = {
  kind: "order" | "invoice";
  id: string;
  label: string;
  direction: InvoiceDirection;
  type: InvoiceType | null;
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
      correctedBy: { select: { id: true } },
    },
  });
  if (!row) throw new MoneyError("NOT_FOUND");
  return row;
}

/** Every order and invoice that froze rate `id`, and what a correction does to each. */
async function usageOf(db: Db, id: string) {
  const [orders, invoices] = await Promise.all([
    db.order.findMany({
      where: { OR: [{ rateId: id }, { usdRateId: id }] },
      select: {
        id: true,
        ref: true,
        direction: true,
        currency: true,
        date: true,
        rateId: true,
        usdRateId: true,
        customer: { select: { name: true } },
        invoice: { select: { status: true } },
        _count: { select: { receipts: true } },
      },
      orderBy: { date: "asc" },
    }),
    db.invoice.findMany({
      where: { OR: [{ rateId: id }, { usdRateId: id }] },
      select: {
        id: true,
        ref: true,
        number: true,
        direction: true,
        type: true,
        status: true,
        currency: true,
        date: true,
        total: true,
        subtotal: true,
        taxTotal: true,
        rateId: true,
        usdRateId: true,
        exchangeRate: true,
        usdRate: true,
        subtotalBase: true,
        taxTotalBase: true,
        refundedAmountBase: true,
        lateDiscountBase: true,
        totalBase: true,
        totalUsd: true,
        priceRateType: true,
        priceRate: true,
        lines: { select: { lineSubtotal: true, lineTax: true, bankPriced: true } },
        customer: { select: { name: true } },
        walkInName: true,
      },
      orderBy: { date: "asc" },
    }),
  ]);

  const orderRows = orders.map((o) => {
    // An order is still open to change until something was built on its rate:
    // goods received at it, or an invoice issued from it.
    const open = o._count.receipts === 0 && (!o.invoice || o.invoice.status === "DRAFT");
    const action: RateUsageAction = open ? "update" : o.rateId === id ? "locked" : "measure";
    return { source: o, action };
  });
  const invoiceRows = invoices.map((i) => {
    const action: RateUsageAction =
      i.status === "DRAFT" ? "update" : i.rateId === id ? "locked" : "measure";
    return { source: i, action };
  });
  return { orderRows, invoiceRows };
}

/**
 * The documents that froze rate `id` — what the correction dialog lists before
 * anything changes.
 */
export async function getRateUsage(id: string): Promise<RateUsageRow[]> {
  await enforce("settings:read");
  await rateOrThrow(prisma, id);
  const { orderRows, invoiceRows } = await usageOf(prisma, id);
  const rows: RateUsageRow[] = [
    ...orderRows.map(({ source: o, action }) => ({
      kind: "order" as const,
      id: o.id,
      label: o.ref,
      direction: o.direction,
      type: null,
      partyName: o.customer.name,
      currency: o.currency,
      date: o.date,
      total: null,
      action,
    })),
    ...invoiceRows.map(({ source: i, action }) => ({
      kind: "invoice" as const,
      id: i.id,
      label: i.number ?? i.ref,
      direction: i.direction,
      type: i.type,
      partyName: i.walkInName ?? i.customer.name,
      currency: i.currency,
      date: i.date,
      total: decimalToString(i.total),
      action,
    })),
  ];
  return rows.sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** An invoice's USD figures at `usdRate`, the way the invoice service writes them. */
function measureInvoice(i: {
  subtotalBase: Prisma.Decimal;
  taxTotalBase: Prisma.Decimal;
  refundedAmountBase: Prisma.Decimal;
  lateDiscountBase: Prisma.Decimal;
  usdRate: Prisma.Decimal | null;
}) {
  const subtotalUsd = toUsd(i.subtotalBase, i.usdRate);
  const taxTotalUsd = toUsd(i.taxTotalBase, i.usdRate);
  return {
    subtotalUsd,
    taxTotalUsd,
    totalUsd: plusUsd(subtotalUsd, taxTotalUsd),
    refundedAmountUsd: toUsd(i.refundedAmountBase, i.usdRate),
    lateDiscountUsd: toUsd(i.lateDiscountBase, i.usdRate),
  };
}

/**
 * What hangs off an invoice's USD rate: its discounts are measured at it, and
 * each payment's USD gain or loss is booked against it. The payments' own USD
 * value stays — it is the cash row's, frozen when the money moved.
 */
async function remeasureDependents(
  tx: Prisma.TransactionClient,
  invoiceId: string,
  exchangeRate: Prisma.Decimal,
  usdRate: Prisma.Decimal | null,
) {
  const invoice = await tx.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    select: { direction: true },
  });
  const discounts = await tx.invoiceDiscount.findMany({
    where: { invoiceId, usdRate: { not: null } },
    select: { id: true, amountBase: true },
  });
  for (const d of discounts) {
    await tx.invoiceDiscount.update({
      where: { id: d.id },
      data: { usdRate, amountUsd: toUsd(d.amountBase, usdRate) },
    });
  }
  const allocations = await tx.paymentAllocation.findMany({
    where: { invoiceId, usdRate: { not: null } },
    select: { id: true, amount: true, amountUsd: true, bankRateDiffUsd: true },
  });
  for (const a of allocations) {
    const booked = toUsd(toBase(a.amount, exchangeRate), usdRate);
    const delta = a.amountUsd && booked && a.amountUsd.minus(booked);
    await tx.paymentAllocation.update({
      where: { id: a.id },
      data: {
        // Less the bank rate difference a transfer books on its own (1c): it
        // follows the cash row, not the invoice's rate, so it stays as it is.
        fxGainLossUsd:
          delta && (invoice.direction === "SALE" ? delta : delta.negated()).minus(a.bankRateDiffUsd ?? 0),
      },
    });
  }
}

/**
 * Books 2d, Decision 11: every journal entry built from figures the correction
 * just rewrote is reversed and posted again — the document, its discounts, its
 * payments and, for a credit note, its refunds.
 */
async function repostCorrected(tx: Prisma.TransactionClient, invoiceIds: string[], userId: string) {
  const opts = { reason: "Exchange rate corrected", createdById: userId };
  const cashRows = new Set<string>();
  for (const id of invoiceIds) {
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id }, select: { type: true } });
    await repostIfPosted(tx, inv.type === "CREDIT_NOTE" ? "CREDIT_NOTE" : "INVOICE", id, opts);
    for (const d of await tx.invoiceDiscount.findMany({ where: { invoiceId: id }, select: { id: true } })) {
      await repostIfPosted(tx, "INVOICE_DISCOUNT", d.id, opts);
    }
    for (const a of await tx.paymentAllocation.findMany({ where: { invoiceId: id }, select: { cashTxnId: true } })) {
      cashRows.add(a.cashTxnId);
    }
    if (inv.type === "CREDIT_NOTE") {
      const refunds = await tx.accountTransaction.findMany({ where: { sourceType: "CREDIT_NOTE_REFUND", sourceId: id }, select: { id: true } });
      for (const r of refunds) await repostIfPosted(tx, "CREDIT_NOTE_REFUND", r.id, opts);
    }
  }
  for (const id of cashRows) await repostIfPosted(tx, "PAYMENT", id, opts);
}

export type CorrectionResult = {
  id: string;
  updated: number;
  measured: number;
  locked: number;
};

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

    const { orderRows, invoiceRows } = await usageOf(ctx.tx, wrong.id);
    let updated = 0;
    let measured = 0;
    let locked = 0;

    for (const { source: o, action } of orderRows) {
      if (action === "locked") {
        locked++;
        continue;
      }
      const docRate = action === "update" && o.rateId === wrong.id;
      await ctx.tx.order.update({
        where: { id: o.id },
        data: {
          ...(docRate && { exchangeRate: rate, rateId: row.id }),
          ...(o.usdRateId === wrong.id && { usdRate: rate, usdRateId: row.id }),
        },
      });
      if (action === "update") updated++;
      else measured++;
    }

    const touched: string[] = [];
    for (const { source: i, action } of invoiceRows) {
      if (action === "locked") {
        locked++;
        continue;
      }
      touched.push(i.id);
      const docRate = action === "update" && i.rateId === wrong.id;
      // A draft's base figures were frozen at the wrong rate too. Same
      // arithmetic as the invoice service's `baseTotals`.
      const subtotalBase = toBase(i.subtotal, rate);
      const taxTotalBase = toBase(i.taxTotal, rate);
      // Its USD figures follow whichever of its two rates moved (lib/measure.ts).
      // An invoice not yet measured (`totalUsd` null) is left to the backfill,
      // which reads the rate as it then stands.
      const usdMoved = i.usdRateId === wrong.id;
      const usdRate = usdMoved ? rate : i.usdRate;
      const usdFigures = measureInvoice({
        subtotalBase: docRate ? subtotalBase : i.subtotalBase,
        taxTotalBase: docRate ? taxTotalBase : i.taxTotalBase,
        refundedAmountBase: i.refundedAmountBase,
        lateDiscountBase: i.lateDiscountBase,
        usdRate,
      });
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
          ...(i.totalUsd !== null && usdFigures),
          // A counter sale priced at the bank rate measures its bank rate
          // difference at its cash USD rate, so it follows it — the one
          // formula the sale, its credit notes and the reconcile check use
          // (Phase 1c, `counterBankRateDiffUsd` in lib/measure.ts).
          ...(i.totalUsd !== null &&
            i.priceRateType === "BANK" && {
              bankRateDiffUsd: counterBankRateDiffUsd({
                lines: i.lines,
                exchangeRate: docRate ? rate : i.exchangeRate,
                usdRate,
                priceRate: i.priceRate,
              }),
            }),
        },
      });
      // Its discounts and payments may be measured even when the invoice itself
      // is not yet (written before measurement, paid after the deploy): they
      // follow its rate regardless, or the backfill could never pass.
      if (usdMoved)
        await remeasureDependents(ctx.tx, i.id, docRate ? rate : i.exchangeRate, usdRate);
      if (action === "update") updated++;
      else measured++;
    }

    await repostCorrected(ctx.tx, touched, ctx.user.id);

    ctx.audit({
      entityId: row.id,
      entityRef: `${row.currency} ${row.effectiveFrom.toISOString()}`,
      before: { rateToBase: decimalToString(wrong.rateToBase) },
      after: {
        rateToBase: decimalToString(row.rateToBase),
        reason: input.note,
        documentsUpdated: updated,
        documentsMeasured: measured,
        documentsLocked: locked,
      },
    });
    return { id: row.id, updated, measured, locked };
  },
});

/**
 * Fix a mistyped rate: a new row replacing it from the same moment, and every
 * document that froze the wrong number moved to the right one where it still
 * can be (see RateUsageAction).
 */
export function correctExchangeRate(input: ExchangeRateCorrectionInput) {
  return correctExchangeRateCmd(input);
}

import { Prisma, type PrismaClient } from "@/lib/generated/prisma/client";
import type { Currency } from "@/lib/generated/prisma/enums";
import {
  MEASURE_CURRENCY,
  measureRate,
  plusMain,
  rateMoment,
  toMain,
  usdRateAt,
  type UsdRateRow,
} from "@/lib/measure";
import { firstUsdRate } from "@/lib/ledger/load/fill";
import { USD_CHECKS } from "@/lib/reconcile/checks";
import { runChecks } from "@/lib/reconcile/run";
import type { CheckResult } from "@/lib/reconcile/types";

// ---------------------------------------------------------------------------
// The USD measurement backfill (books Phase 1a).
//
// Rows written before the USD columns existed get the value the forward write
// would have frozen: the same rule (lib/measure.ts), at the moment the write
// read its rate — `rateMoment(date, createdAt)` — against the rate table as it
// stands today, corrected rows skipped.
//
// Safety, in order of importance:
//   - Only rows whose USD columns are still unset are touched, so a value a
//     forward write froze is never overwritten (spec, Release safety 1).
//   - Everything runs in ONE transaction, and the USD checks run inside it on
//     the uncommitted result. A failing check rolls the whole run back.
//   - A dry run is the same run, rolled back at the end, so the report it
//     prints is the result `--apply` would commit.
// ---------------------------------------------------------------------------

export type TableReport = { table: string; candidates: number; filled: number; noRate: number; /** The rows filled. */ ids: string[] };

export type MainBackfillReport = {
  applied: boolean;
  tables: TableReport[];
  /** Cross-currency expense payments whose rate could not be read back from the description. */
  expenseRatesUnparsed: { id: string; description: string | null }[];
  checks: CheckResult[];
};

type Tx = Prisma.TransactionClient;

class Rollback extends Error {
  constructor(public readonly report: MainBackfillReport) {
    super("rollback");
  }
}

/** The row's base figure measured at `usdRate`, as the forward write does. */
const measure = toMain;

/** What a payment description written by `payExpense` says it settled. */
const SETTLED = /^(\d+(?:\.\d+)?) (LYD|USD|AED) @ (\d+(?:\.\d+)?)$/;

/** Fills one table's rows, counting them as it goes. */
async function fill<T extends { id: string }>(
  table: string,
  rows: T[],
  write: (row: T) => Promise<boolean>, // false = no rate in force, left unset
): Promise<TableReport> {
  const report: TableReport = { table, candidates: rows.length, filled: 0, noRate: 0, ids: [] };
  for (const row of rows) {
    if (await write(row)) {
      report.filled++;
      report.ids.push(row.id);
    }
    else report.noRate++;
  }
  return report;
}

/**
 * Fills every unset USD column. `firstRate` also gives a row from before the
 * first dollar rate that first rate, as the journal does for the same row
 * (lib/ledger/load/fill.ts); without it such a row stays unset.
 */
export async function fillMain(tx: Tx, opts: { firstRate?: boolean } = {}): Promise<Omit<MainBackfillReport, "applied" | "checks">> {
  const rates: UsdRateRow[] = await tx.exchangeRate.findMany({
    where: { currency: MEASURE_CURRENCY, type: "CASH", correctedBy: { is: null } },
    select: { effectiveFrom: true, createdAt: true, rateToBase: true },
  });
  const earliest = opts.firstRate ? await firstUsdRate(tx) : null;
  const tableRate = (date: Date, createdAt: Date) => usdRateAt(rates, rateMoment(date, createdAt)) ?? earliest;
  /** The rate a row in `currency`, dated `date` and written at `createdAt`, measures at. */
  const rateOf = (currency: Currency, exchangeRate: Prisma.Decimal, date: Date, createdAt: Date) =>
    measureRate(currency, exchangeRate, tableRate(date, createdAt));

  // An invoice keeps the rate it froze; one from before any rate has none to measure by.
  if (earliest) {
    for (const i of await tx.invoice.findMany({
      where: { usdRate: null },
      select: { id: true, currency: true, exchangeRate: true, date: true, createdAt: true },
    })) {
      await tx.invoice.update({
        where: { id: i.id },
        data: { usdRate: rateOf(i.currency, i.exchangeRate, i.date, i.createdAt) },
      });
    }
  }

  const tables: TableReport[] = [];

  tables.push(
    await fill(
      "AccountTransaction",
      await tx.accountTransaction.findMany({
        where: { usdRate: null },
        select: {
          id: true,
          exchangeRate: true,
          amountDeltaBase: true,
          valueDate: true,
          createdAt: true,
          account: { select: { currency: true } },
        },
      }),
      async (t) => {
        const usdRate = rateOf(t.account.currency, t.exchangeRate, t.valueDate, t.createdAt);
        if (!usdRate) return false;
        await tx.accountTransaction.update({
          where: { id: t.id },
          data: { usdRate, amountDeltaMain: measure(t.amountDeltaBase, usdRate) },
        });
        return true;
      },
    ),
  );

  tables.push(
    await fill(
      "CreditEntry",
      await tx.creditEntry.findMany({
        where: { usdRate: null },
        select: { id: true, currency: true, exchangeRate: true, amountDeltaBase: true, valueDate: true, createdAt: true },
      }),
      async (e) => {
        const usdRate = rateOf(e.currency, e.exchangeRate, e.valueDate, e.createdAt);
        if (!usdRate) return false;
        await tx.creditEntry.update({
          where: { id: e.id },
          data: { usdRate, amountDeltaMain: measure(e.amountDeltaBase, usdRate) },
        });
        return true;
      },
    ),
  );

  // A payment measures at its cash row's rate (filled above) and books its USD
  // gain or loss against the invoice's own USD rate.
  tables.push(
    await fill(
      "PaymentAllocation",
      await tx.paymentAllocation.findMany({
        where: { usdRate: null },
        select: {
          id: true,
          amount: true,
          amountBase: true,
          bankRateDiffMain: true,
          cashTxn: { select: { usdRate: true } },
          invoice: { select: { direction: true, exchangeRate: true, usdRate: true } },
        },
      }),
      async (a) => {
        const usdRate = a.cashTxn.usdRate;
        if (!usdRate) return false;
        const amountMain = measure(a.amountBase, usdRate);
        const booked = toMain(a.amount.mul(a.invoice.exchangeRate).toDecimalPlaces(2), a.invoice.usdRate);
        const delta = amountMain && booked && amountMain.minus(booked);
        await tx.paymentAllocation.update({
          where: { id: a.id },
          data: {
            usdRate,
            amountMain,
            // Less the bank rate difference a transfer books on its own (1c).
            fxGainLossMain:
              delta && (a.invoice.direction === "SALE" ? delta : delta.negated()).minus(a.bankRateDiffMain ?? 0),
          },
        });
        return true;
      },
    ),
  );

  // Invoices already carry their USD rate; a null `totalMain` marks one written
  // before measurement. `paidAmountMain` is Σ its allocations' own USD values.
  tables.push(
    await fill(
      "Invoice",
      await tx.invoice.findMany({
        where: { totalMain: null },
        select: {
          id: true,
          usdRate: true,
          subtotalBase: true,
          taxTotalBase: true,
          refundedAmountBase: true,
          lateDiscountBase: true,
          allocations: { select: { amountMain: true } },
        },
      }),
      async (i) => {
        const usdRate = i.usdRate;
        if (!usdRate) return false;
        const subtotalMain = measure(i.subtotalBase, usdRate);
        const taxTotalMain = measure(i.taxTotalBase, usdRate);
        await tx.invoice.update({
          where: { id: i.id },
          data: {
            subtotalMain,
            taxTotalMain,
            totalMain: plusMain(subtotalMain, taxTotalMain),
            paidAmountMain: i.allocations.reduce<Prisma.Decimal | null>(
              (sum, a) => plusMain(sum, a.amountMain),
              new Prisma.Decimal(0),
            ),
            refundedAmountMain: measure(i.refundedAmountBase, usdRate),
            lateDiscountMain: measure(i.lateDiscountBase, usdRate),
          },
        });
        return true;
      },
    ),
  );

  tables.push(
    await fill(
      "InvoiceDiscount",
      await tx.invoiceDiscount.findMany({
        where: { usdRate: null },
        select: { id: true, amountBase: true, invoice: { select: { usdRate: true } } },
      }),
      async (d) => {
        const usdRate = d.invoice.usdRate;
        if (!usdRate) return false;
        await tx.invoiceDiscount.update({
          where: { id: d.id },
          data: { usdRate, amountMain: measure(d.amountBase, usdRate) },
        });
        return true;
      },
    ),
  );

  tables.push(
    await fill(
      "LandedCostLine",
      await tx.landedCostLine.findMany({
        where: { usdRate: null },
        select: {
          id: true,
          currency: true,
          exchangeRate: true,
          amountBase: true,
          createdAt: true,
          landedCost: { select: { date: true } },
        },
      }),
      async (l) => {
        const usdRate = rateOf(l.currency, l.exchangeRate, l.landedCost.date, l.createdAt);
        if (!usdRate) return false;
        await tx.landedCostLine.update({
          where: { id: l.id },
          data: { usdRate, amountMain: measure(l.amountBase, usdRate) },
        });
        return true;
      },
    ),
  );

  // A dollar line's payment keeps the line's rate, like its base value; any
  // other measures at its cash row's (or credit entry's) rate.
  tables.push(
    await fill(
      "LandedCostPayment",
      await tx.landedCostPayment.findMany({
        where: { usdRate: null },
        select: {
          id: true,
          lineCurrency: true,
          exchangeRate: true,
          amountBase: true,
          cashTxn: { select: { usdRate: true } },
          creditEntry: { select: { usdRate: true } },
        },
      }),
      async (p) => {
        const usdRate =
          p.lineCurrency === MEASURE_CURRENCY
            ? p.exchangeRate
            : (p.cashTxn?.usdRate ?? p.creditEntry?.usdRate ?? null);
        if (!usdRate) return false;
        await tx.landedCostPayment.update({
          where: { id: p.id },
          data: { usdRate, amountMain: measure(p.amountBase, usdRate) },
        });
        return true;
      },
    ),
  );

  // A settlement's USD difference is the sum of its legs' position effects
  // (`positionEffect`: a receivable counts as itself, a payable negated).
  tables.push(
    await fill(
      "PartySettlement",
      await tx.partySettlement.findMany({
        where: { usdRate: null },
        select: { id: true, valueDate: true, createdAt: true },
      }),
      async (s) => {
        const usdRate = tableRate(s.valueDate, s.createdAt);
        if (!usdRate) return false;
        const legs = await tx.creditEntry.findMany({
          where: { sourceType: "SETTLEMENT", sourceId: s.id },
          select: { direction: true, amountDeltaMain: true },
        });
        const fxDifferenceMain = legs.reduce<Prisma.Decimal | null>(
          (sum, e) =>
            plusMain(
              sum,
              e.amountDeltaMain &&
                (e.direction === "RECEIVABLE" ? e.amountDeltaMain : e.amountDeltaMain.negated()),
            ),
          new Prisma.Decimal(0),
        );
        await tx.partySettlement.update({ where: { id: s.id }, data: { usdRate, fxDifferenceMain } });
        return true;
      },
    ),
  );

  // The five documents measured like their own ledger rows: own rate for a
  // USD one, else the table's at their date.
  type Doc = {
    id: string;
    currency: Currency;
    exchangeRate: Prisma.Decimal;
    base: Prisma.Decimal;
    date: Date;
    createdAt: Date;
  };
  const docs = async (
    table: string,
    rows: Doc[],
    write: (id: string, usdRate: Prisma.Decimal, usd: Prisma.Decimal | null) => Promise<unknown>,
  ) =>
    fill(table, rows, async (d) => {
      const usdRate = rateOf(d.currency, d.exchangeRate, d.date, d.createdAt);
      if (!usdRate) return false;
      await write(d.id, usdRate, measure(d.base, usdRate));
      return true;
    });
  const docSelect = { id: true, currency: true, exchangeRate: true, date: true, createdAt: true } as const;

  tables.push(
    await docs(
      "Expense",
      (await tx.expense.findMany({ where: { usdRate: null }, select: { ...docSelect, amountBase: true } })).map(
        (r) => ({ ...r, base: r.amountBase }),
      ),
      (id, usdRate, amountMain) => tx.expense.update({ where: { id }, data: { usdRate, amountMain } }),
    ),
  );
  tables.push(
    await docs(
      "SalaryAdvance",
      (await tx.salaryAdvance.findMany({ where: { usdRate: null }, select: { ...docSelect, amountBase: true } })).map(
        (r) => ({ ...r, base: r.amountBase }),
      ),
      (id, usdRate, amountMain) => tx.salaryAdvance.update({ where: { id }, data: { usdRate, amountMain } }),
    ),
  );
  tables.push(
    await docs(
      "AdvanceRepayment",
      (
        await tx.advanceRepayment.findMany({ where: { usdRate: null }, select: { ...docSelect, amountBase: true } })
      ).map((r) => ({ ...r, base: r.amountBase })),
      (id, usdRate, amountMain) => tx.advanceRepayment.update({ where: { id }, data: { usdRate, amountMain } }),
    ),
  );
  // A payslip has no business date; it read its rate when it was issued.
  tables.push(
    await docs(
      "Payslip",
      (
        await tx.payslip.findMany({
          where: { usdRate: null },
          select: { id: true, currency: true, exchangeRate: true, createdAt: true, grossSalaryBase: true },
        })
      ).map((r) => ({ ...r, date: r.createdAt, base: r.grossSalaryBase })),
      (id, usdRate, grossSalaryMain) => tx.payslip.update({ where: { id }, data: { usdRate, grossSalaryMain } }),
    ),
  );
  tables.push(
    await docs(
      "SalaryPayment",
      (await tx.salaryPayment.findMany({ where: { usdRate: null }, select: { ...docSelect, amountBase: true } })).map(
        (r) => ({ ...r, base: r.amountBase }),
      ),
      (id, usdRate, amountMain) => tx.salaryPayment.update({ where: { id }, data: { usdRate, amountMain } }),
    ),
  );
  tables.push(
    await docs(
      "Loan",
      (await tx.loan.findMany({ where: { usdRate: null }, select: { ...docSelect, principalBase: true } })).map(
        (r) => ({ ...r, base: r.principalBase }),
      ),
      (id, usdRate, principalMain) => tx.loan.update({ where: { id }, data: { usdRate, principalMain } }),
    ),
  );

  // Expense payments: the amount and rate they settled at. Same currency is
  // rate 1. Across currencies the rate lived only in the description
  // `payExpense` wrote ("100 USD @ 11"), accepted only when it re-derives the
  // cash that actually moved; anything else is listed and left unset.
  const expenseRatesUnparsed: MainBackfillReport["expenseRatesUnparsed"] = [];
  const payments = await tx.accountTransaction.findMany({
    where: { sourceType: "EXPENSE", settledRate: null },
    select: {
      id: true,
      sourceId: true,
      amountDelta: true,
      description: true,
      account: { select: { currency: true } },
    },
  });
  const expenses = new Map(
    (
      await tx.expense.findMany({
        where: { id: { in: payments.flatMap((p) => (p.sourceId ? [p.sourceId] : [])) } },
        select: { id: true, currency: true },
      })
    ).map((e) => [e.id, e.currency]),
  );
  const settled: TableReport = { table: "ExpensePayment", candidates: payments.length, filled: 0, noRate: 0, ids: [] };
  for (const p of payments) {
    const currency = p.sourceId ? expenses.get(p.sourceId) : undefined;
    const cash = p.amountDelta.negated();
    let settledAmount: Prisma.Decimal | null = null;
    let settledRate: Prisma.Decimal | null = null;
    if (currency && currency === p.account.currency) {
      settledAmount = cash;
      settledRate = new Prisma.Decimal(1);
    } else {
      const match = p.description ? SETTLED.exec(p.description) : null;
      if (match && match[2] === currency) {
        const amount = new Prisma.Decimal(match[1]!);
        const rate = new Prisma.Decimal(match[3]!);
        if (amount.mul(rate).toDecimalPlaces(2).equals(cash)) {
          settledAmount = amount;
          settledRate = rate;
        }
      }
    }
    if (!settledAmount || !settledRate) {
      expenseRatesUnparsed.push({ id: p.id, description: p.description });
      continue;
    }
    await tx.accountTransaction.update({ where: { id: p.id }, data: { settledAmount, settledRate } });
    settled.filled++;
    settled.ids.push(p.id);
  }
  tables.push(settled);

  return { tables, expenseRatesUnparsed };
}

/**
 * Fill every unset USD column, then run the USD checks on the result inside the
 * same transaction. Commits only when `apply` is set AND every check passes;
 * otherwise rolls back and reports what it would have done.
 */
export async function backfillMain(db: PrismaClient, opts: { apply: boolean }): Promise<MainBackfillReport> {
  try {
    return await db.$transaction(
      async (tx) => {
        const filled = await fillMain(tx);
        const checks = await runChecks(tx, USD_CHECKS);
        const passed = checks.every((c) => c.ok);
        const report: MainBackfillReport = { applied: opts.apply && passed, ...filled, checks };
        if (!report.applied) throw new Rollback(report);
        return report;
      },
      { timeout: 600_000, maxWait: 30_000 },
    );
  } catch (error) {
    if (error instanceof Rollback) return error.report;
    throw error;
  }
}

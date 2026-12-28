import { Prisma } from "@/lib/generated/prisma/client";
import { MEASURE_CURRENCY, mainValueSql } from "@/lib/measure";

// ---------------------------------------------------------------------------
// Gives every money row written without a main-currency value the one a write
// would have frozen: the rate in force at the row's own moment, or the first rate
// ever entered for a row from before it. Part of the move onto the main currency
// (lib/backfill/main-currency.ts), which runs the checks and commits.
//
// Only empty columns are filled; a value already there is never overwritten.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

export type TableReport = { table: string; /** The rows given a value. */ ids: string[]; /** Rows still without one. */ noRate: number };

export type FillReport = {
  tables: TableReport[];
  /** Cross-currency expense payments whose rate could not be read back from the description. */
  expenseRatesUnparsed: { id: string; description: string | null }[];
};

/** What a payment description written by `payExpense` says it settled. */
const SETTLED = /^(\d+(?:\.\d+)?) ([A-Z]{3}) @ (\d+(?:\.\d+)?)$/;

/** The rate a row in `currency` dated `date` measures at: `rateMoment` and `rateAt`, in SQL. */
export const rateSql = (currency: string, date: string) => {
  const live = `FROM "CurrencyRate" r WHERE r."currency" = ${currency}
    AND NOT EXISTS (SELECT 1 FROM "CurrencyRate" c WHERE c."correctsId" = r."id")`;
  return `CASE WHEN ${currency}::text = '${MEASURE_CURRENCY}' THEN 1 ELSE COALESCE(
    (SELECT r."rateToMain" ${live} AND r."effectiveFrom" <= LEAST(t."createdAt",
       date_trunc('day', ${date}) + interval '1 day' - interval '1 millisecond')
     ORDER BY r."effectiveFrom" DESC, r."createdAt" DESC LIMIT 1),
    (SELECT r."rateToMain" ${live} ORDER BY r."effectiveFrom", r."createdAt" LIMIT 1)) END`;
};

type Own = { table: string; currency: string; date: string; joins?: string; amount?: string; main?: string };

/** Tables whose rows read the rate list themselves. */
const OWN: Own[] = [
  { table: "Order", currency: `t."currency"`, date: `t."date"` },
  { table: "Invoice", currency: `t."currency"`, date: `t."date"` },
  {
    table: "AccountTransaction", currency: `a."currency"`, date: `t."valueDate"`,
    joins: `JOIN "BankAccount" a ON a."id" = t."accountId"`, amount: "amountDelta", main: "amountDeltaMain",
  },
  { table: "CreditEntry", currency: `t."currency"`, date: `t."valueDate"`, amount: "amountDelta", main: "amountDeltaMain" },
  {
    table: "LandedCostLine", currency: `t."currency"`, date: `lc."date"`,
    joins: `JOIN "LandedCost" lc ON lc."id" = t."landedCostId"`, amount: "amount", main: "amountMain",
  },
  { table: "Expense", currency: `t."currency"`, date: `t."date"`, amount: "amount", main: "amountMain" },
  { table: "SalaryAdvance", currency: `t."currency"`, date: `t."date"`, amount: "amount", main: "amountMain" },
  { table: "AdvanceRepayment", currency: `t."currency"`, date: `t."date"`, amount: "amount", main: "amountMain" },
  // A payslip has no business date; it read its rate when it was issued.
  { table: "Payslip", currency: `t."currency"`, date: `t."createdAt"`, amount: "grossSalary", main: "grossSalaryMain" },
  { table: "SalaryPayment", currency: `t."currency"`, date: `t."date"`, amount: "amount", main: "amountMain" },
  { table: "Loan", currency: `t."currency"`, date: `t."date"`, amount: "principal", main: "principalMain" },
];

export async function fillMain(tx: Tx): Promise<FillReport> {
  const tables: TableReport[] = [];
  /** Runs one fill, and counts what it could not reach. `empty` says which rows lack a value. */
  const fill = async (table: string, empty: string, update: string, label = table) => {
    const ids = (await tx.$queryRawUnsafe<{ id: string }[]>(`${update} RETURNING t."id"`)).map((r) => r.id);
    const [left] = await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT COUNT(*)::int AS n FROM "${table}" t WHERE ${empty}`);
    tables.push({ table: label, ids, noRate: left!.n });
  };

  for (const o of OWN) {
    const empty = o.main ? `(t."rateToMain" IS NULL OR t."${o.main}" IS NULL)` : `t."rateToMain" IS NULL`;
    const main = o.main ? `, "${o.main}" = COALESCE(t."${o.main}", ${mainValueSql(`t."${o.amount}"`, "v.rate")})` : "";
    await fill(
      o.table,
      empty,
      `UPDATE "${o.table}" t SET "rateToMain" = v.rate${main}
       FROM (SELECT t."id", COALESCE(t."rateToMain", ${rateSql(o.currency, o.date)}) AS rate
             FROM "${o.table}" t ${o.joins ?? ""} WHERE ${empty}) v
       WHERE v."id" = t."id" AND v.rate IS NOT NULL`,
    );
  }

  // A payment is worth what the money that moved was worth. What it came to in the
  // account's currency was never kept, so it is read from the old dinar figures:
  // the payment's share of the movement, at the movement's own rate.
  const share = (old: string, parent: string) =>
    `ROUND(ROUND(t."${old}" * ${parent}."rateToMain" / NULLIF(${parent}."exchangeRate", 0), 8), 2)`;
  const shareRate = (parent: string) =>
    `ROUND(t."exchangeRate" * ${parent}."rateToMain" / NULLIF(${parent}."exchangeRate", 0), 15)`;
  await fill(
    "PaymentAllocation",
    `t."amountMain" IS NULL`,
    `UPDATE "PaymentAllocation" t SET
       "rateToMain" = COALESCE(t."rateToMain", v.rate),
       "amountMain" = v.main,
       "fxGainLossMain" = CASE WHEN i."direction" = 'SALE' THEN 1 ELSE -1 END
         * (v.main - ${mainValueSql(`t."amount"`, `i."rateToMain"`)}) - COALESCE(t."bankRateDiffMain", 0)
     FROM (SELECT t."id", ${shareRate("c")} AS rate, ${share("amountBase", "c")} AS main
           FROM "PaymentAllocation" t JOIN "AccountTransaction" c ON c."id" = t."cashTxnId") v, "Invoice" i
     WHERE t."amountMain" IS NULL AND v."id" = t."id" AND v.main IS NOT NULL AND i."id" = t."invoiceId"`,
  );

  // `paidAmountMain` is what its payments were worth, unknown if any of them is.
  const at = (column: string) => mainValueSql(`t."${column}"`, `t."rateToMain"`);
  await fill(
    "Invoice",
    `t."totalMain" IS NULL`,
    `UPDATE "Invoice" t SET
       "subtotalMain" = ${at("subtotal")}, "taxTotalMain" = ${at("taxTotal")},
       "totalMain" = ${at("subtotal")} + ${at("taxTotal")},
       "refundedAmountMain" = ${at("refundedAmount")}, "lateDiscountMain" = ${at("lateDiscount")},
       "paidAmountMain" = (SELECT CASE WHEN BOOL_OR(a."amountMain" IS NULL) THEN NULL ELSE COALESCE(SUM(a."amountMain"), 0) END
                           FROM "PaymentAllocation" a WHERE a."invoiceId" = t."id")
     WHERE t."totalMain" IS NULL AND t."rateToMain" IS NOT NULL`,
    "InvoiceTotals",
  );
  await fill(
    "InvoiceDiscount",
    `t."amountMain" IS NULL`,
    `UPDATE "InvoiceDiscount" t SET "amountMain" = ${mainValueSql(`t."amount"`, `i."rateToMain"`)}
     FROM "Invoice" i WHERE i."id" = t."invoiceId" AND t."amountMain" IS NULL AND i."rateToMain" IS NOT NULL`,
  );

  // A main-currency line is worth itself; any other, what paid it was worth.
  await fill(
    "LandedCostPayment",
    `t."amountMain" IS NULL`,
    `UPDATE "LandedCostPayment" t SET "rateToMain" = v.rate, "amountMain" = v.main
     FROM (SELECT t."id",
             CASE WHEN t."lineCurrency"::text = '${MEASURE_CURRENCY}' THEN 1 ELSE COALESCE(t."rateToMain", ${shareRate("c")}, ${shareRate("e")}) END AS rate,
             CASE WHEN t."lineCurrency"::text = '${MEASURE_CURRENCY}' THEN t."lineAmount" ELSE COALESCE(${share("amountBase", "c")}, ${share("amountBase", "e")}) END AS main
           FROM "LandedCostPayment" t
           LEFT JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
           LEFT JOIN "CreditEntry" e ON e."id" = t."creditEntryId") v
     WHERE t."amountMain" IS NULL AND v."id" = t."id" AND v.main IS NOT NULL`,
  );

  // A settlement's difference is what its two legs did to the position: a
  // receivable counts as itself, a payable negated.
  await fill(
    "PartySettlement",
    `t."fxDifferenceMain" IS NULL`,
    `UPDATE "PartySettlement" t SET "fxDifferenceMain" = v.main
     FROM (SELECT e."sourceId" AS id,
             CASE WHEN BOOL_OR(e."amountDeltaMain" IS NULL) THEN NULL
                  ELSE SUM(CASE WHEN e."direction" = 'RECEIVABLE' THEN e."amountDeltaMain" ELSE -e."amountDeltaMain" END) END AS main
           FROM "CreditEntry" e WHERE e."sourceType" = 'SETTLEMENT' GROUP BY 1) v
     WHERE t."fxDifferenceMain" IS NULL AND v.id = t."id" AND v.main IS NOT NULL`,
  );

  // Expense payments: the amount and rate they settled at. Same currency is
  // rate 1. Across currencies the rate lived only in the description
  // `payExpense` wrote ("100 USD @ 11"), accepted only when it re-derives the
  // cash that actually moved; anything else is listed and left unset.
  const expenseRatesUnparsed: FillReport["expenseRatesUnparsed"] = [];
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
  const settled: TableReport = { table: "ExpensePayment", ids: [], noRate: 0 };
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
    settled.ids.push(p.id);
  }
  tables.push(settled);

  return { tables, expenseRatesUnparsed };
}

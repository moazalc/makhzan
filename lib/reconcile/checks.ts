import type { Check, CheckFailure, ReconcileDb } from "./types";
import { MAIN_SQL, RATE_PLACES, mainValueSql } from "@/lib/measure";
import { costMainFailures } from "./cost-usd";

// ---------------------------------------------------------------------------
// Every ledger in Makhzan is immutable rows plus a denormalized balance written
// in the same transaction (architecture §13, §14). These checks ask whether
// each balance still equals the rows behind it. Comparisons happen in SQL as
// `numeric` and figures leave as text: a float anywhere in between could pass
// a one-cent drift or fail a correct balance.
//
// The ledger checks come first, then what each row is worth in the main currency,
// then costs.
// ---------------------------------------------------------------------------

const bankBalance: Check = {
  key: "bank-balance",
  title: "Bank balances equal their transactions",
  run: (db) => db.$queryRaw<CheckFailure[]>`
    SELECT a."id" AS "accountId", a."ref" AS "ref", a."currency"::text AS "currency",
           a."balance"::text AS "balance",
           COALESCE(s.total, 0)::text AS "sumOfTransactions",
           COALESCE(l."balanceAfter"::text, '(no rows)') AS "latestBalanceAfter"
    FROM "BankAccount" a
    LEFT JOIN (
      SELECT "accountId", SUM("amountDelta") AS total
      FROM "AccountTransaction" GROUP BY "accountId"
    ) s ON s."accountId" = a."id"
    LEFT JOIN LATERAL (
      SELECT t."balanceAfter" FROM "AccountTransaction" t
      WHERE t."accountId" = a."id"
      ORDER BY t."createdAt" DESC, t."id" DESC LIMIT 1
    ) l ON TRUE
    WHERE a."balance" <> COALESCE(s.total, 0)
       OR a."balance" <> COALESCE(l."balanceAfter", 0)
    ORDER BY a."ref"`,
};

const creditBalance: Check = {
  key: "credit-balance",
  title: "Party balances equal their credit entries",
  run: (db) => db.$queryRaw<CheckFailure[]>`
    SELECT b."id" AS "creditBalanceId", b."counterpartyId" AS "counterpartyId",
           p."name" AS "party", b."currency"::text AS "currency",
           b."direction"::text AS "direction", b."balance"::text AS "balance",
           COALESCE(s.total, 0)::text AS "sumOfEntries"
    FROM "CreditBalance" b
    JOIN "ThirdParty" p ON p."id" = b."counterpartyId"
    LEFT JOIN (
      SELECT "counterpartyId", "currency", "direction", SUM("amountDelta") AS total
      FROM "CreditEntry" GROUP BY "counterpartyId", "currency", "direction"
    ) s ON s."counterpartyId" = b."counterpartyId"
       AND s."currency" = b."currency" AND s."direction" = b."direction"
    WHERE b."balance" <> COALESCE(s.total, 0)
    ORDER BY p."name", b."currency", b."direction"`,
};

export const stockLevel: Check = {
  key: "stock-level",
  title: "Stock levels equal their movements",
  // FULL JOIN so both directions show: a level its movements don't explain, and
  // movements with no level row at all.
  run: (db) => db.$queryRaw<CheckFailure[]>`
    SELECT COALESCE(l."productId", m."productId") AS "productId",
           COALESCE(l."warehouseId", m."warehouseId") AS "warehouseId",
           COALESCE(l."quantity"::text, '(no level row)') AS "quantity",
           COALESCE(m.total, 0)::text AS "sumOfMovements"
    FROM "StockLevel" l
    FULL JOIN (
      SELECT "productId", "warehouseId", SUM("qtyDelta") AS total
      FROM "StockMovement" GROUP BY "productId", "warehouseId"
    ) m ON m."productId" = l."productId" AND m."warehouseId" = l."warehouseId"
    WHERE l."id" IS NULL OR l."quantity" <> COALESCE(m.total, 0)
    ORDER BY 1, 2`,
};

// ---------------------------------------------------------------------------
// Main-currency measurement (lib/measure.ts). Every money row freezes one rate
// and what its amount came to: `main = round(amount × rateToMain, 2)`, where the
// rate is 1 for a row in the main currency.
//
// A row in another currency is allowed a cent either way: figures frozen before
// each row kept one rate went through dinars and were rounded there too.
//
// The SQL is assembled from the constant table list below. Every identifier
// comes from that list and nothing comes from input, which is what makes
// `$queryRawUnsafe` acceptable here.
// ---------------------------------------------------------------------------

const MAIN = MAIN_SQL;
const CENT = "0.01";

type Measured = {
  table: string;
  amount: string;
  main: string;
  /** The row's currency, as SQL over alias `t` and `joins`. */
  currency: string;
  joins?: string;
  /** The date the row read its rate at, as SQL; absent = the rate came from what paid it. */
  moment?: string;
};

const MEASURED: Measured[] = [
  {
    table: "AccountTransaction",
    amount: "amountDelta",
    main: "amountDeltaMain",
    currency: `a."currency"`,
    joins: `JOIN "BankAccount" a ON a."id" = t."accountId"`,
    moment: `t."valueDate"`,
  },
  { table: "CreditEntry", amount: "amountDelta", main: "amountDeltaMain", currency: `t."currency"`, moment: `t."valueDate"` },
  {
    table: "LandedCostLine",
    amount: "amount",
    main: "amountMain",
    currency: `t."currency"`,
    joins: `JOIN "LandedCost" lc ON lc."id" = t."landedCostId"`,
    moment: `lc."date"`,
  },
  { table: "LandedCostPayment", amount: "lineAmount", main: "amountMain", currency: `t."lineCurrency"` },
  { table: "Expense", amount: "amount", main: "amountMain", currency: `t."currency"`, moment: `t."date"` },
  { table: "SalaryAdvance", amount: "amount", main: "amountMain", currency: `t."currency"`, moment: `t."date"` },
  { table: "AdvanceRepayment", amount: "amount", main: "amountMain", currency: `t."currency"`, moment: `t."date"` },
  { table: "Payslip", amount: "grossSalary", main: "grossSalaryMain", currency: `t."currency"`, moment: `t."createdAt"` },
  { table: "SalaryPayment", amount: "amount", main: "amountMain", currency: `t."currency"`, moment: `t."date"` },
  { table: "Loan", amount: "principal", main: "principalMain", currency: `t."currency"`, moment: `t."date"` },
];

/** The Invoice figures measured at the invoice's own rate. */
const INVOICE_PAIRS: [string, string][] = [
  ["subtotal", "subtotalMain"],
  ["taxTotal", "taxTotalMain"],
  ["refundedAmount", "refundedAmountMain"],
  ["lateDiscount", "lateDiscountMain"],
];

const failure = (table: string, column: string, stored: string, expected: string) =>
  `'${table}' AS "table", t."id" AS "id", '${column}' AS "column", (${stored})::text AS "stored", (${expected})::text AS "expected"`;

/** A sum of values that is unknown (null) when any of them is. */
const sumMain = (expr: string, nullable: string) =>
  `CASE WHEN COUNT(*) FILTER (WHERE ${nullable} IS NULL) > 0 THEN NULL ELSE COALESCE(SUM(${expr}), 0) END`;

/** Different: one of them unknown and not the other, or more than `by` apart. */
const differs = (stored: string, expected: string, by: string) =>
  `((${stored}) IS NULL) <> ((${expected}) IS NULL) OR ABS((${stored}) - (${expected})) > ${by}`;

/** A cent for a row in another currency, nothing for one in the main currency. */
const slack = (currency: string) => `CASE WHEN ${currency}::text = ${MAIN} THEN 0 ELSE ${CENT} END`;

const union = (parts: string[]) => `${parts.map((q) => `(${q})`).join("\nUNION ALL\n")}\nORDER BY 1, 3, 2`;

function measureSql(): string {
  const parts: string[] = [];
  const pair = (table: string, joins: string, amount: string, main: string, currency: string, measured = "TRUE") => {
    const expected = mainValueSql(`t."${amount}"`, `t."rateToMain"`);
    parts.push(
      `SELECT ${failure(table, main, `t."${main}"`, expected)} FROM "${table}" t ${joins}
       WHERE t."rateToMain" IS NOT NULL AND ${measured} AND (${differs(`t."${main}"`, expected, slack(currency))})`,
      `SELECT ${failure(table, main, `t."${main}"`, "NULL")} FROM "${table}" t ${joins}
       WHERE t."rateToMain" IS NULL AND t."${main}" IS NOT NULL AND t."${main}" <> 0`,
    );
  };
  const ownRate = (table: string, currency: string, joins = "") =>
    parts.push(
      `SELECT ${failure(table, "rateToMain", `t."rateToMain"`, "1")} FROM "${table}" t ${joins}
       WHERE ${currency}::text = ${MAIN} AND t."rateToMain" <> 1`,
    );

  for (const m of MEASURED) {
    pair(m.table, m.joins ?? "", m.amount, m.main, m.currency);
    ownRate(m.table, m.currency, m.joins);
  }

  // What paid a landed cost and the payment are worth the same, to a cent of
  // rounding, and the account's own rounding: half a cent of pounds is a third
  // of an Egyptian one.
  const landedSource = `ABS(COALESCE(c."amountDeltaMain", e."amountDeltaMain"))`;
  parts.push(
    `SELECT ${failure("LandedCostPayment", "amountMain", `t."amountMain"`, landedSource)}
     FROM "LandedCostPayment" t
     LEFT JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     LEFT JOIN "CreditEntry" e ON e."id" = t."creditEntryId"
     WHERE ABS(t."amountMain" - ${landedSource}) > ${CENT} + 0.005 * COALESCE(c."rateToMain", 0)`,
  );

  // A payment follows its amount and rate, unless the counter rounded the money
  // it took: then it is worth what the movement was.
  const paidAt = mainValueSql(`t."amount"`, `t."rateToMain"`);
  parts.push(
    `SELECT ${failure("PaymentAllocation", "amountMain", `t."amountMain"`, paidAt)}
     FROM "PaymentAllocation" t JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     WHERE t."rateToMain" IS NOT NULL AND (${differs(`t."amountMain"`, paidAt, CENT)})
       AND t."amountMain" IS DISTINCT FROM ABS(c."amountDeltaMain")`,
    `SELECT ${failure("PaymentAllocation", "amountMain", `t."amountMain"`, "NULL")} FROM "PaymentAllocation" t
     WHERE t."rateToMain" IS NULL AND t."amountMain" IS NOT NULL AND t."amountMain" <> 0`,
    // Paid in the invoice's own currency, it is at the movement's own rate.
    `SELECT ${failure("PaymentAllocation", "rateToMain", `t."rateToMain"`, `c."rateToMain"`)}
     FROM "PaymentAllocation" t
     JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     JOIN "BankAccount" a ON a."id" = c."accountId"
     JOIN "Invoice" i ON i."id" = t."invoiceId"
     WHERE a."currency" = i."currency" AND ABS(t."rateToMain" - c."rateToMain") > c."rateToMain" * 0.000000001`,
  );

  // A discount is measured at its invoice's rate.
  const discount = mainValueSql(`t."amount"`, `i."rateToMain"`);
  parts.push(
    `SELECT ${failure("InvoiceDiscount", "amountMain", `t."amountMain"`, discount)}
     FROM "InvoiceDiscount" t JOIN "Invoice" i ON i."id" = t."invoiceId"
     WHERE ${differs(`t."amountMain"`, discount, slack(`i."currency"`))}`,
  );

  // The gain or loss: what the payment was worth less what the obligation was
  // booked at, + always a gain, less the bank rate difference an old transfer
  // books on its own (null read as 0).
  const booked = mainValueSql(`t."amount"`, `i."rateToMain"`);
  const fx = `(CASE WHEN i."direction" = 'SALE' THEN 1 ELSE -1 END) * (t."amountMain" - ${booked}) - COALESCE(t."bankRateDiffMain", 0)`;
  // The bank rate difference itself, replayed rather than trusted: a transfer of a
  // main-currency debt was worth what the bank rate made it, and the debt itself.
  // Checked on its own so a gap moved together with fxGainLossMain (which the
  // check below subtracts it from) is still caught.
  const bankGap = `t."amountMain" - t."amount"`;
  parts.push(
    `SELECT ${failure("PaymentAllocation", "fxGainLossMain", `t."fxGainLossMain"`, fx)}
     FROM "PaymentAllocation" t JOIN "Invoice" i ON i."id" = t."invoiceId"
     WHERE t."amountMain" IS NOT NULL AND (${differs(`t."fxGainLossMain"`, fx, slack(`i."currency"`))})`,
    `SELECT ${failure("PaymentAllocation", "bankRateDiffMain", `t."bankRateDiffMain"`, "NULL")}
     FROM "PaymentAllocation" t
     WHERE t."bankRateDiffMain" IS NOT NULL AND t."rateType" IS DISTINCT FROM 'BANK'`,
    `SELECT ${failure("PaymentAllocation", "bankRateDiffMain", `t."bankRateDiffMain"`, bankGap)}
     FROM "PaymentAllocation" t JOIN "Invoice" i ON i."id" = t."invoiceId"
     WHERE t."rateType" = 'BANK' AND i."currency"::text = ${MAIN} AND t."amountMain" IS NOT NULL
       AND (${differs(`t."bankRateDiffMain"`, bankGap, CENT)})`,
  );

  // Invoices: measured once `totalMain` is set (a null total is one not yet
  // measured, which is main-rate-missing's to report).
  const measuredInvoice = `t."totalMain" IS NOT NULL`;
  for (const [amount, main] of INVOICE_PAIRS) pair("Invoice", "", amount, main, `t."currency"`, measuredInvoice);
  ownRate("Invoice", `t."currency"`);
  const paid = `(SELECT ${sumMain(`a."amountMain"`, `a."amountMain"`)} FROM "PaymentAllocation" a WHERE a."invoiceId" = t."id")`;
  parts.push(
    `SELECT ${failure("Invoice", "totalMain", `t."totalMain"`, `t."subtotalMain" + t."taxTotalMain"`)} FROM "Invoice" t
     WHERE ${measuredInvoice} AND t."totalMain" IS DISTINCT FROM t."subtotalMain" + t."taxTotalMain"`,
    `SELECT ${failure("Invoice", "paidAmountMain", `t."paidAmountMain"`, paid)} FROM "Invoice" t
     WHERE ${measuredInvoice} AND t."paidAmountMain" IS DISTINCT FROM ${paid}`,
  );

  // An old counter sale priced at the bank rate: `counterBankRateDiffMain`,
  // replayed from the stored lines. NULL when no line is bank-priced (SUM over no
  // rows), and on everything not priced at BANK. Two roundings, so two cents.
  const bankSum = `(SELECT SUM(l."lineSubtotal" + l."lineTax") FROM "InvoiceLine" l WHERE l."invoiceId" = t."id" AND l."bankPriced")`;
  const counterGap = `(${mainValueSql(bankSum, `t."rateToMain"`)} - ${mainValueSql(bankSum, `ROUND(1 / t."priceRate", ${RATE_PLACES})`)})`;
  parts.push(
    `SELECT ${failure("Invoice", "bankRateDiffMain", `t."bankRateDiffMain"`, counterGap)} FROM "Invoice" t
     WHERE t."priceRateType" = 'BANK' AND (${differs(`t."bankRateDiffMain"`, counterGap, "0.02")})`,
    `SELECT ${failure("Invoice", "bankRateDiffMain", `t."bankRateDiffMain"`, "NULL")} FROM "Invoice" t
     WHERE t."priceRateType" IS DISTINCT FROM 'BANK' AND t."bankRateDiffMain" IS NOT NULL`,
  );

  // A settlement's difference is the sum of its two legs' position effects.
  const legs = `(SELECT ${sumMain(
    `CASE WHEN e."direction" = 'RECEIVABLE' THEN e."amountDeltaMain" ELSE -e."amountDeltaMain" END`,
    `e."amountDeltaMain"`,
  )} FROM "CreditEntry" e WHERE e."sourceType" = 'SETTLEMENT' AND e."sourceId" = t."id")`;
  parts.push(
    `SELECT ${failure("PartySettlement", "fxDifferenceMain", `t."fxDifferenceMain"`, legs)} FROM "PartySettlement" t
     WHERE COALESCE(t."fxDifferenceMain", 0) <> COALESCE(${legs}, 0)`,
  );

  return union(parts);
}

/**
 * An uncorrected rate for `currency` was in force when a row dated `date` and
 * written at `t."createdAt"` read its rate: `rateMoment(date, createdAt)`, in SQL.
 */
const rateWasInForce = (currency: string, date: string) => `EXISTS (
  SELECT 1 FROM "CurrencyRate" r
  WHERE r."currency" = ${currency} AND r."type" = 'CASH'
    AND NOT EXISTS (SELECT 1 FROM "CurrencyRate" c WHERE c."correctsId" = r."id")
    AND r."effectiveFrom" <= LEAST(
      t."createdAt",
      date_trunc('day', ${date}) + interval '1 day' - interval '1 millisecond'))`;

function missingSql(): string {
  const row = (table: string) => `'${table}' AS "table", t."id" AS "id", t."createdAt"::text AS "createdAt"`;
  const parts: string[] = [];
  for (const m of MEASURED) {
    if (!m.moment) continue;
    parts.push(
      `SELECT ${row(m.table)} FROM "${m.table}" t ${m.joins ?? ""}
       WHERE t."rateToMain" IS NULL AND (${m.currency}::text = ${MAIN} OR ${rateWasInForce(m.currency, m.moment)})`,
    );
  }
  parts.push(
    `SELECT ${row("Invoice")} FROM "Invoice" t WHERE t."totalMain" IS NULL AND t."rateToMain" IS NOT NULL`,
    `SELECT ${row("PaymentAllocation")} FROM "PaymentAllocation" t
     JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     WHERE t."rateToMain" IS NULL AND c."rateToMain" IS NOT NULL`,
    `SELECT ${row("LandedCostPayment")} FROM "LandedCostPayment" t
     LEFT JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     LEFT JOIN "CreditEntry" e ON e."id" = t."creditEntryId"
     WHERE t."rateToMain" IS NULL AND (t."lineCurrency"::text = ${MAIN} OR COALESCE(c."rateToMain", e."rateToMain") IS NOT NULL)`,
  );
  return union(parts);
}

const MEASURE_SQL = measureSql();
const MISSING_SQL = missingSql();

const mainMeasure: Check = {
  key: "main-measure",
  title: "Main-currency values follow their amount and rate",
  run: (db: ReconcileDb) => db.$queryRawUnsafe<CheckFailure[]>(MEASURE_SQL),
};

const mainRateMissing: Check = {
  key: "main-rate-missing",
  title: "A rate recorded wherever one was in force",
  run: (db: ReconcileDb) => db.$queryRawUnsafe<CheckFailure[]>(MISSING_SQL),
};

export const MAIN_CHECKS: Check[] = [mainMeasure, mainRateMissing];

// The moving-average cost: the stock ledger replayed through lib/cost-usd.ts must
// land on every main-currency cost the live writes stored. The one check done in
// TypeScript rather than SQL; see ./cost-usd.ts.
const mainCost: Check = {
  key: "main-cost",
  title: "Costs follow a replay of the stock ledger",
  run: costMainFailures,
};

export const COST_CHECKS: Check[] = [mainCost];

/**
 * An account's book worth is what its movements brought in and took out since it
 * started. Not "an empty account is worth nothing": an undo puts back exactly
 * what its original recorded, which can leave a little on an empty account until
 * the next movement takes it up.
 */
export const bookWorth: Check = {
  key: "book-worth",
  title: "Each account's book worth follows its movements",
  run: (db) =>
    db.$queryRawUnsafe<CheckFailure[]>(`
      SELECT a."id" AS "accountId", a."ref" AS "ref", a."balance"::text AS "balance",
             a."bookWorthMain"::text AS "bookWorth", COALESCE(t.moved, 0)::text AS "moved"
      FROM "BankAccount" a
      LEFT JOIN (
        SELECT "accountId", SUM("bookWorthDeltaMain") AS moved, BOOL_AND("bookWorthDeltaMain" IS NOT NULL) AS complete
        FROM "AccountTransaction" GROUP BY "accountId"
      ) t ON t."accountId" = a."id"
      WHERE a."bookWorthMain" IS NOT NULL
        AND COALESCE(t.complete, true) AND a."bookWorthMain" <> COALESCE(t.moved, 0)
      ORDER BY a."ref"`),
};

export const CHECKS: Check[] = [bankBalance, bookWorth, creditBalance, stockLevel, ...MAIN_CHECKS, ...COST_CHECKS];


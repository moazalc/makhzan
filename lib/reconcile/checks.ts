import type { Check, CheckFailure, ReconcileDb } from "./types";
import { costUsdFailures } from "./cost-usd";

// ---------------------------------------------------------------------------
// Every ledger in Makhzan is immutable rows plus a denormalized balance written
// in the same transaction (architecture §13, §14). These checks ask whether
// each balance still equals the rows behind it. Comparisons happen in SQL as
// `numeric` and figures leave as text: a float anywhere in between could pass
// a one-cent drift or fail a correct balance.
//
// Phases 1 and 2 of the books spec add their checks to CHECKS; the USD
// measurement checks (books Phase 1a) follow the ledger ones, and the USD cost
// check (Phase 1b) follows those.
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
// USD measurement (books Phase 1a, lib/measure.ts). Every row that freezes a
// base value also freezes `usd = round(base ÷ usdRate, 2)`, where `usdRate` is
// the row's own rate when it is in USD and the table USD rate at its moment
// otherwise; a payment, discount or landed cost payment inherits its parent's.
//
// The SQL is assembled from the constant table list below. Every identifier
// comes from that list and nothing comes from input, which is what makes
// `$queryRawUnsafe` acceptable here.
// ---------------------------------------------------------------------------

type Measured = {
  table: string;
  /** [base column, its USD sibling] pairs, both on the row. */
  pairs: [string, string][];
  /** The row's currency, as SQL over alias `t` and `joins`; absent = no own rate. */
  currency?: string;
  joins?: string;
  /**
   * The date the row's rate was read at, as SQL — on tables whose rate comes
   * from the rate table rather than a parent row, for usd-rate-missing.
   */
  moment?: string;
};

const MEASURED: Measured[] = [
  {
    table: "AccountTransaction",
    pairs: [["amountDeltaBase", "amountDeltaUsd"]],
    currency: `a."currency"`,
    joins: `JOIN "BankAccount" a ON a."id" = t."accountId"`,
    moment: `t."valueDate"`,
  },
  {
    table: "CreditEntry",
    pairs: [["amountDeltaBase", "amountDeltaUsd"]],
    currency: `t."currency"`,
    moment: `t."valueDate"`,
  },
  { table: "PaymentAllocation", pairs: [["amountBase", "amountUsd"]] },
  { table: "InvoiceDiscount", pairs: [["amountBase", "amountUsd"]] },
  {
    table: "LandedCostLine",
    pairs: [["amountBase", "amountUsd"]],
    currency: `t."currency"`,
    joins: `JOIN "LandedCost" lc ON lc."id" = t."landedCostId"`,
    moment: `lc."date"`,
  },
  { table: "LandedCostPayment", pairs: [["amountBase", "amountUsd"]], currency: `t."lineCurrency"` },
  { table: "PartySettlement", pairs: [], moment: `t."valueDate"` },
  { table: "Expense", pairs: [["amountBase", "amountUsd"]], currency: `t."currency"`, moment: `t."date"` },
  { table: "SalaryAdvance", pairs: [["amountBase", "amountUsd"]], currency: `t."currency"`, moment: `t."date"` },
  { table: "AdvanceRepayment", pairs: [["amountBase", "amountUsd"]], currency: `t."currency"`, moment: `t."date"` },
  { table: "Payslip", pairs: [["grossSalaryBase", "grossSalaryUsd"]], currency: `t."currency"`, moment: `t."createdAt"` },
  { table: "SalaryPayment", pairs: [["amountBase", "amountUsd"]], currency: `t."currency"`, moment: `t."date"` },
  { table: "Loan", pairs: [["principalBase", "principalUsd"]], currency: `t."currency"`, moment: `t."date"` },
];

/** The Invoice figures measured at the invoice's own `usdRate`. */
const INVOICE_PAIRS: [string, string][] = [
  ["subtotalBase", "subtotalUsd"],
  ["taxTotalBase", "taxTotalUsd"],
  ["refundedAmountBase", "refundedAmountUsd"],
  ["lateDiscountBase", "lateDiscountUsd"],
];

const failure = (table: string, column: string, stored: string, expected: string) =>
  `'${table}' AS "table", t."id" AS "id", '${column}' AS "column", (${stored})::text AS "stored", (${expected})::text AS "expected"`;

/** A sum of USD values that is unknown (null) when any of them is. */
const sumUsd = (expr: string, nullable: string) =>
  `CASE WHEN COUNT(*) FILTER (WHERE ${nullable} IS NULL) > 0 THEN NULL ELSE COALESCE(SUM(${expr}), 0) END`;

const union = (parts: string[]) => `${parts.map((q) => `(${q})`).join("\nUNION ALL\n")}\nORDER BY 1, 3, 2`;

function measureSql(): string {
  const parts: string[] = [];
  const pair = (table: string, joins: string, base: string, usd: string, measured = "TRUE") => {
    const expected = `ROUND(t."${base}" / t."usdRate", 2)`;
    parts.push(
      `SELECT ${failure(table, usd, `t."${usd}"`, expected)} FROM "${table}" t ${joins}
       WHERE t."usdRate" IS NOT NULL AND ${measured} AND t."${usd}" IS DISTINCT FROM ${expected}`,
      `SELECT ${failure(table, usd, `t."${usd}"`, "NULL")} FROM "${table}" t ${joins}
       WHERE t."usdRate" IS NULL AND t."${usd}" IS NOT NULL AND t."${usd}" <> 0`,
    );
  };

  for (const m of MEASURED) {
    for (const [base, usd] of m.pairs) pair(m.table, m.joins ?? "", base, usd);
    // A USD row measures at its own rate, so it lands back on its own amount.
    if (m.currency) {
      parts.push(
        `SELECT ${failure(m.table, "usdRate", `t."usdRate"`, `t."exchangeRate"`)} FROM "${m.table}" t ${m.joins ?? ""}
         WHERE ${m.currency} = 'USD' AND t."usdRate" IS NOT NULL AND t."usdRate" <> t."exchangeRate"`,
      );
    }
  }

  // Inherited rates: a payment at its cash row's, a discount at its invoice's,
  // a landed cost payment the vendor fronted (not in USD) at its credit entry's.
  // One paid in cash is worth what the cash was, which the query after it checks.
  parts.push(
    `SELECT ${failure("PaymentAllocation", "usdRate", `t."usdRate"`, `c."usdRate"`)}
     FROM "PaymentAllocation" t JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     WHERE t."usdRate" IS NOT NULL AND t."usdRate" IS DISTINCT FROM c."usdRate"`,
    `SELECT ${failure("InvoiceDiscount", "usdRate", `t."usdRate"`, `i."usdRate"`)}
     FROM "InvoiceDiscount" t JOIN "Invoice" i ON i."id" = t."invoiceId"
     WHERE t."usdRate" IS NOT NULL AND t."usdRate" IS DISTINCT FROM i."usdRate"`,
    `SELECT ${failure("LandedCostPayment", "usdRate", `t."usdRate"`, `e."usdRate"`)}
     FROM "LandedCostPayment" t
     JOIN "CreditEntry" e ON e."id" = t."creditEntryId"
     WHERE t."lineCurrency" IS DISTINCT FROM 'USD' AND t."usdRate" IS NOT NULL
       AND t."usdRate" IS DISTINCT FROM e."usdRate"`,
    // Worth the same as the cash that paid it, to a cent of rounding.
    `SELECT ${failure("LandedCostPayment", "amountUsd", `t."amountUsd"`, `-c."amountDeltaUsd"`)}
     FROM "LandedCostPayment" t
     JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     WHERE t."lineCurrency" IS DISTINCT FROM 'USD' AND ABS(t."amountUsd" + c."amountDeltaUsd") > 0.01`,
  );

  // The USD gain or loss: what the payment was worth less what the obligation
  // was booked at, both in dollars, signed like fxGainLossBase — less the bank
  // rate difference a transfer books on its own (null before 1c, read as 0).
  const booked = `ROUND(ROUND(t."amount" * i."exchangeRate", 2) / i."usdRate", 2)`;
  const fx = `(CASE WHEN i."direction" = 'SALE' THEN 1 ELSE -1 END) * (t."amountUsd" - ${booked}) - COALESCE(t."bankRateDiffUsd", 0)`;
  parts.push(
    `SELECT ${failure("PaymentAllocation", "bankRateDiffUsd", `t."bankRateDiffUsd"`, "NULL")}
     FROM "PaymentAllocation" t
     WHERE t."bankRateDiffUsd" IS NOT NULL AND t."rateType" IS DISTINCT FROM 'BANK'`,
  );
  // The bank rate difference itself (Decision 8), replayed from the stored
  // allocation rather than trusted: a transfer of a USD debt into a base
  // account brought in `amountBase` dinars at the bank rate; at the cash rate
  // the same dollars were worth round(amount × usdRate, 2) — the allocation's
  // usdRate IS the cash rate, inherited from its cash row, which read the
  // same table row `paymentFx` measured against. The gap, in USD at that rate:
  //   round((amountBase − round(amount × usdRate, 2)) ÷ usdRate, 2)
  // Checked on its own so a gap moved together with fxGainLossUsd (which the
  // FX check subtracts it from) is still caught. A measured transfer with no
  // gap at all is caught too.
  const baseCurrency = `COALESCE((SELECT s."baseCurrency"::text FROM "AppSettings" s LIMIT 1), 'LYD')`;
  const bankGap = `ROUND((t."amountBase" - ROUND(t."amount" * t."usdRate", 2)) / t."usdRate", 2)`;
  parts.push(
    `SELECT ${failure("PaymentAllocation", "bankRateDiffUsd", `t."bankRateDiffUsd"`, bankGap)}
     FROM "PaymentAllocation" t
     JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     JOIN "BankAccount" b ON b."id" = c."accountId"
     WHERE t."rateType" = 'BANK' AND t."usdRate" IS NOT NULL AND t."bankRateDiffUsd" IS NOT NULL
       AND b."currency"::text = ${baseCurrency}
       AND t."bankRateDiffUsd" IS DISTINCT FROM ${bankGap}`,
    `SELECT ${failure("PaymentAllocation", "bankRateDiffUsd", `t."bankRateDiffUsd"`, bankGap)}
     FROM "PaymentAllocation" t
     WHERE t."rateType" = 'BANK' AND t."usdRate" IS NOT NULL AND t."bankRateDiffUsd" IS NULL`,
  );
  parts.push(
    `SELECT ${failure("PaymentAllocation", "fxGainLossUsd", `t."fxGainLossUsd"`, fx)}
     FROM "PaymentAllocation" t JOIN "Invoice" i ON i."id" = t."invoiceId"
     WHERE t."usdRate" IS NOT NULL AND t."fxGainLossUsd" IS DISTINCT FROM ${fx}`,
    `SELECT ${failure("PaymentAllocation", "fxGainLossUsd", `t."fxGainLossUsd"`, "NULL")}
     FROM "PaymentAllocation" t
     WHERE t."usdRate" IS NULL AND t."fxGainLossUsd" IS NOT NULL AND t."fxGainLossUsd" <> 0`,
  );

  // Invoices: measured once `totalUsd` is set (a null total is an invoice not
  // yet measured, which is usd-rate-missing's to report).
  const measuredInvoice = `t."totalUsd" IS NOT NULL`;
  for (const [base, usd] of INVOICE_PAIRS) pair("Invoice", "", base, usd, measuredInvoice);
  const paid = `(SELECT ${sumUsd(`a."amountUsd"`, `a."amountUsd"`)} FROM "PaymentAllocation" a WHERE a."invoiceId" = t."id")`;
  parts.push(
    `SELECT ${failure("Invoice", "totalUsd", `t."totalUsd"`, `t."subtotalUsd" + t."taxTotalUsd"`)} FROM "Invoice" t
     WHERE ${measuredInvoice} AND t."totalUsd" IS DISTINCT FROM t."subtotalUsd" + t."taxTotalUsd"`,
    `SELECT ${failure("Invoice", "paidAmountUsd", `t."paidAmountUsd"`, paid)} FROM "Invoice" t
     WHERE ${measuredInvoice} AND t."paidAmountUsd" IS DISTINCT FROM ${paid}`,
  );

  // A counter sale priced at the bank rate (Phase 1c, Decision 7): the part of
  // its USD value that came from the bank rate, over the lines priced from a USD
  // list price at that rate (`bankPriced`) — `counterBankRateDiffUsd` in
  // lib/measure.ts, replayed from the stored lines. NULL when no line is
  // bank-priced (SUM over no rows), and on everything not priced at BANK.
  const bankBase = `(SELECT ROUND(SUM(l."lineSubtotal") * t."exchangeRate", 2) + ROUND(SUM(l."lineTax") * t."exchangeRate", 2)
    FROM "InvoiceLine" l WHERE l."invoiceId" = t."id" AND l."bankPriced")`;
  const counterGap = `(ROUND(${bankBase} / t."usdRate", 2) - ROUND(${bankBase} / t."priceRate", 2))`;
  parts.push(
    `SELECT ${failure("Invoice", "bankRateDiffUsd", `t."bankRateDiffUsd"`, counterGap)} FROM "Invoice" t
     WHERE t."priceRateType" = 'BANK' AND t."bankRateDiffUsd" IS DISTINCT FROM ${counterGap}`,
    `SELECT ${failure("Invoice", "bankRateDiffUsd", `t."bankRateDiffUsd"`, "NULL")} FROM "Invoice" t
     WHERE t."priceRateType" IS DISTINCT FROM 'BANK' AND t."bankRateDiffUsd" IS NOT NULL`,
  );

  // A settlement's USD difference is the sum of its two legs' position effects.
  const legs = `(SELECT ${sumUsd(
    `CASE WHEN e."direction" = 'RECEIVABLE' THEN e."amountDeltaUsd" ELSE -e."amountDeltaUsd" END`,
    `e."amountDeltaUsd"`,
  )} FROM "CreditEntry" e WHERE e."sourceType" = 'SETTLEMENT' AND e."sourceId" = t."id")`;
  parts.push(
    `SELECT ${failure("PartySettlement", "fxDifferenceUsd", `t."fxDifferenceUsd"`, legs)} FROM "PartySettlement" t
     WHERE t."usdRate" IS NOT NULL AND t."fxDifferenceUsd" IS DISTINCT FROM ${legs}`,
    `SELECT ${failure("PartySettlement", "fxDifferenceUsd", `t."fxDifferenceUsd"`, "NULL")} FROM "PartySettlement" t
     WHERE t."usdRate" IS NULL AND t."fxDifferenceUsd" IS NOT NULL AND t."fxDifferenceUsd" <> 0`,
  );

  return union(parts);
}

/**
 * An uncorrected USD cash rate was in force when a row dated `date` and written at
 * `t."createdAt"` read its rate — `rateMoment(date, createdAt)`, in SQL.
 */
const rateWasInForce = (date: string) => `EXISTS (
  SELECT 1 FROM "ExchangeRate" r
  WHERE r."currency" = 'USD'
    AND r."type" = 'CASH'
    AND NOT EXISTS (SELECT 1 FROM "ExchangeRate" c WHERE c."correctsId" = r."id")
    AND r."effectiveFrom" <= LEAST(
      t."createdAt",
      date_trunc('day', ${date}) + interval '1 day' - interval '1 millisecond'))`;

function missingSql(): string {
  const row = (table: string) => `'${table}' AS "table", t."id" AS "id", t."createdAt"::text AS "createdAt"`;
  const parts: string[] = [];
  for (const m of MEASURED) {
    if (!m.moment) continue;
    // A USD row needs no table rate: it measures at its own.
    const own = m.currency ? `${m.currency} = 'USD' OR ` : "";
    parts.push(
      `SELECT ${row(m.table)} FROM "${m.table}" t ${m.joins ?? ""}
       WHERE t."usdRate" IS NULL AND (${own}${rateWasInForce(m.moment)})`,
    );
  }
  parts.push(
    `SELECT ${row("Invoice")} FROM "Invoice" t WHERE t."totalUsd" IS NULL AND t."usdRate" IS NOT NULL`,
    `SELECT ${row("PaymentAllocation")} FROM "PaymentAllocation" t
     JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     WHERE t."usdRate" IS NULL AND c."usdRate" IS NOT NULL`,
    `SELECT ${row("InvoiceDiscount")} FROM "InvoiceDiscount" t
     JOIN "Invoice" i ON i."id" = t."invoiceId"
     WHERE t."usdRate" IS NULL AND i."usdRate" IS NOT NULL`,
    `SELECT ${row("LandedCostPayment")} FROM "LandedCostPayment" t
     LEFT JOIN "AccountTransaction" c ON c."id" = t."cashTxnId"
     LEFT JOIN "CreditEntry" e ON e."id" = t."creditEntryId"
     WHERE t."usdRate" IS NULL AND (t."lineCurrency" = 'USD' OR COALESCE(c."usdRate", e."usdRate") IS NOT NULL)`,
  );
  return union(parts);
}

const USD_MEASURE_SQL = measureSql();
const USD_MISSING_SQL = missingSql();

const usdMeasure: Check = {
  key: "usd-measure",
  title: "USD values follow their base and rate",
  run: (db: ReconcileDb) => db.$queryRawUnsafe<CheckFailure[]>(USD_MEASURE_SQL),
};

const usdRateMissing: Check = {
  key: "usd-rate-missing",
  title: "USD rate recorded wherever one was in force",
  run: (db: ReconcileDb) => db.$queryRawUnsafe<CheckFailure[]>(USD_MISSING_SQL),
};

export const USD_CHECKS: Check[] = [usdMeasure, usdRateMissing];

// The USD moving-average cost (books Phase 1b): the stock ledger replayed
// through lib/cost-usd.ts must land on every USD cost the live writes stored.
// The one check done in TypeScript rather than SQL — see ./cost-usd.ts.
const usdCost: Check = {
  key: "usd-cost",
  title: "USD costs follow a replay of the stock ledger",
  run: costUsdFailures,
};

export const COST_CHECKS: Check[] = [usdCost];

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

export const CHECKS: Check[] = [bankBalance, bookWorth, creditBalance, stockLevel, ...USD_CHECKS, ...COST_CHECKS];


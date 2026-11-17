import type { Check, CheckFailure } from "./types";

// ---------------------------------------------------------------------------
// Every ledger in Makhzan is immutable rows plus a denormalized balance written
// in the same transaction (architecture §13, §14). These checks ask whether
// each balance still equals the rows behind it. Comparisons happen in SQL as
// `numeric` and figures leave as text: a float anywhere in between could pass
// a one-cent drift or fail a correct balance.
//
// Phases 1 and 2 of the books spec add their checks to CHECKS.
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

const stockLevel: Check = {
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

export const CHECKS: Check[] = [bankBalance, creditBalance, stockLevel];

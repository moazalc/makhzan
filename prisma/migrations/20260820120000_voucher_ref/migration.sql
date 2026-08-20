-- Voucher numbering for the cash ledger (سند قبض / سند صرف).
--
-- `ref` is nullable in the schema only because these rows already exist; the
-- backfill below gives every one of them a number, and `postTransaction` numbers
-- every new row. Nothing should be null after this migration runs.

ALTER TABLE "AccountTransaction" ADD COLUMN "ref" TEXT;

-- Backfill. Two series (RV- receipts, PV- payments) split by the sign of the
-- movement, scoped and numbered per calendar year, ordered oldest-first inside
-- each year so the numbers run with the ledger rather than against it.
--
-- Calendar year, not fiscal: `fiscalYearStartMonth` lives in the settings row
-- and defaults to 1, and a migration that read it would produce a different
-- numbering on two databases that hold the same transactions. The counters this
-- seeds are per-prefix maxima, so a non-default fiscal year still continues
-- correctly from here.
WITH numbered AS (
  SELECT
    "id",
    CASE WHEN "amountDelta" < 0 THEN 'PV' ELSE 'RV' END AS prefix,
    EXTRACT(YEAR FROM "valueDate")::int AS yr,
    ROW_NUMBER() OVER (
      PARTITION BY
        CASE WHEN "amountDelta" < 0 THEN 'PV' ELSE 'RV' END,
        EXTRACT(YEAR FROM "valueDate")::int
      ORDER BY "valueDate", "createdAt", "id"
    ) AS seq
  FROM "AccountTransaction"
)
UPDATE "AccountTransaction" AS t
SET "ref" = numbered.prefix || '-' || numbered.yr || '-' || LPAD(numbered.seq::text, 4, '0')
FROM numbered
WHERE t."id" = numbered."id";

CREATE UNIQUE INDEX "AccountTransaction_ref_key" ON "AccountTransaction"("ref");

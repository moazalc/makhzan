-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "creditOpened" DECIMAL(16,2) NOT NULL DEFAULT 0;

-- Backfill validated returns. A return posts one ADJUSTMENT on its own side
-- (RECEIVABLE for a sale, PAYABLE for a purchase); whatever the party no longer
-- owed crossed to the OPPOSITE side as a positive row. That crossed amount is
-- what the return opened as credit.
UPDATE "Invoice" i
SET "creditOpened" = s.amt
FROM (
  SELECT e."sourceId", SUM(e."amountDelta") AS amt
  FROM "CreditEntry" e
  JOIN "Invoice" n ON n.id = e."sourceId"
  WHERE e."sourceType" = 'CREDIT_NOTE'
    AND e."amountDelta" > 0
    AND e.direction::text = CASE n.direction WHEN 'SALE' THEN 'PAYABLE' ELSE 'RECEIVABLE' END
  GROUP BY e."sourceId"
) s
WHERE i.id = s."sourceId";

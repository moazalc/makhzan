-- Why a stock count was corrected by hand.
--
-- `StockMovement.reason` has always existed and has always been optional, so an
-- adjustment could be written with no explanation at all — and, being free
-- text, even a filled-in one could not be counted. This adds the countable half
-- beside it: a fixed vocabulary that turns a pile of corrections into a report
-- ("what did we lose to damage this quarter"), while `reason` stays as the
-- sentence that explains one particular row.
--
-- Required on an adjustment by the validation layer (adjustStockSchema), not by
-- the database: every PURCHASE_IN, SALE_OUT and TRANSFER_* row has no reason
-- code to give, and the adjustments written before today cannot honestly be
-- given one. NULL means "not an adjustment, or older than this column".
--
-- No backfill for that reason. The ledger is append-only; inventing a reason
-- for a historical row would be asserting something nobody recorded.

CREATE TYPE "StockAdjustReason" AS ENUM (
  'DAMAGE',
  'LOSS',
  'THEFT',
  'RECOUNT',
  'EXPIRY',
  'CORRECTION',
  'OPENING'
);

ALTER TABLE "StockMovement" ADD COLUMN "reasonCode" "StockAdjustReason";

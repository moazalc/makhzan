-- One main currency, stage 4: the "Usd" columns hold the company's main currency,
-- whichever it is, so they are named for that. No value changes.
ALTER TABLE "AccountTransaction" RENAME COLUMN "amountDeltaUsd" TO "amountDeltaMain";
ALTER TABLE "CreditEntry" RENAME COLUMN "amountDeltaUsd" TO "amountDeltaMain";
ALTER TABLE "PartySettlement" RENAME COLUMN "fxDifferenceUsd" TO "fxDifferenceMain";
ALTER TABLE "Expense" RENAME COLUMN "amountUsd" TO "amountMain";
ALTER TABLE "SalaryAdvance" RENAME COLUMN "amountUsd" TO "amountMain";
ALTER TABLE "AdvanceRepayment" RENAME COLUMN "amountUsd" TO "amountMain";
ALTER TABLE "Payslip" RENAME COLUMN "grossSalaryUsd" TO "grossSalaryMain";
ALTER TABLE "SalaryPayment" RENAME COLUMN "amountUsd" TO "amountMain";
ALTER TABLE "Loan" RENAME COLUMN "principalUsd" TO "principalMain";
ALTER TABLE "Invoice" RENAME COLUMN "subtotalUsd" TO "subtotalMain";
ALTER TABLE "Invoice" RENAME COLUMN "taxTotalUsd" TO "taxTotalMain";
ALTER TABLE "Invoice" RENAME COLUMN "totalUsd" TO "totalMain";
ALTER TABLE "Invoice" RENAME COLUMN "paidAmountUsd" TO "paidAmountMain";
ALTER TABLE "Invoice" RENAME COLUMN "refundedAmountUsd" TO "refundedAmountMain";
ALTER TABLE "Invoice" RENAME COLUMN "bankRateDiffUsd" TO "bankRateDiffMain";
ALTER TABLE "Invoice" RENAME COLUMN "lateDiscountUsd" TO "lateDiscountMain";
ALTER TABLE "InvoiceLine" RENAME COLUMN "expectedUnitCostUsd" TO "expectedUnitCostMain";
ALTER TABLE "DeliveryLine" RENAME COLUMN "unitCostUsd" TO "unitCostMain";
ALTER TABLE "Receipt" RENAME COLUMN "landedRateUsd" TO "landedRateMain";
ALTER TABLE "ReceiptLine" RENAME COLUMN "unitCostUsd" TO "unitCostMain";
ALTER TABLE "InvoiceDiscount" RENAME COLUMN "amountUsd" TO "amountMain";
ALTER TABLE "PaymentAllocation" RENAME COLUMN "amountUsd" TO "amountMain";
ALTER TABLE "PaymentAllocation" RENAME COLUMN "fxGainLossUsd" TO "fxGainLossMain";
ALTER TABLE "PaymentAllocation" RENAME COLUMN "bankRateDiffUsd" TO "bankRateDiffMain";
ALTER TABLE "LandedCostAdjustment" RENAME COLUMN "deltaUsd" TO "deltaMain";
ALTER TABLE "LandedCostAdjustment" RENAME COLUMN "transitUsd" TO "transitMain";
ALTER TABLE "LandedCostAdjustment" RENAME COLUMN "remainderUsd" TO "remainderMain";
ALTER TABLE "LandedCostAdjustmentLine" RENAME COLUMN "shareUsd" TO "shareMain";
ALTER TABLE "LandedCostAdjustmentLine" RENAME COLUMN "stockUsd" TO "stockMain";
ALTER TABLE "LandedCostAdjustmentLine" RENAME COLUMN "cogsUsd" TO "cogsMain";
ALTER TABLE "LandedCostAdjustmentLine" RENAME COLUMN "avgBeforeUsd" TO "avgBeforeMain";
ALTER TABLE "LandedCostAdjustmentLine" RENAME COLUMN "avgAfterUsd" TO "avgAfterMain";
ALTER TABLE "LandedCostLine" RENAME COLUMN "amountUsd" TO "amountMain";
ALTER TABLE "LandedCostPayment" RENAME COLUMN "amountUsd" TO "amountMain";
ALTER TABLE "JournalLine" RENAME COLUMN "debitUsd" TO "debitMain";
ALTER TABLE "JournalLine" RENAME COLUMN "creditUsd" TO "creditMain";
ALTER TABLE "Product" RENAME COLUMN "costPriceUsd" TO "costPriceMain";
ALTER TABLE "ProductCostChange" RENAME COLUMN "costUsd" TO "costMain";
ALTER TABLE "StockMovement" RENAME COLUMN "unitCostUsd" TO "unitCostMain";

-- Check constraints follow a renamed column; a function's body does not.
CREATE OR REPLACE FUNCTION journal_balance() RETURNS trigger AS $$
DECLARE
  eid text;
  est "JournalStatus";
  lc integer;
  n integer;
  d numeric;
  c numeric;
BEGIN
  IF TG_TABLE_NAME = 'JournalLine' THEN
    eid := NEW."entryId";
  ELSE
    eid := NEW.id;
  END IF;

  SELECT status, "lineCount" INTO est, lc FROM "JournalEntry" WHERE id = eid;
  IF est IS NULL OR est <> 'POSTED' THEN
    RETURN NULL;
  END IF;

  SELECT count(*), COALESCE(sum("debitMain"), 0), COALESCE(sum("creditMain"), 0)
    INTO n, d, c FROM "JournalLine" WHERE "entryId" = eid;
  IF n < 2 OR d <> c OR n <> lc THEN
    RAISE EXCEPTION 'JOURNAL_UNBALANCED %', eid;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Saved report views name columns in their query string.
UPDATE "SavedReportView" SET "query" = replace("query", 'Usd', 'Main') WHERE "query" LIKE '%Usd%';

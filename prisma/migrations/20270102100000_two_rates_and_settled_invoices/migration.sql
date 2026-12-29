-- Two named rates per currency. Every rate on file so far is the cash one.
ALTER TABLE "CurrencyRate" ADD COLUMN "type" "RateType" NOT NULL DEFAULT 'CASH';
DROP INDEX "CurrencyRate_currency_effectiveFrom_idx";
CREATE INDEX "CurrencyRate_currency_type_effectiveFrom_idx" ON "CurrencyRate"("currency", "type", "effectiveFrom");

-- Which of the two a movement used.
ALTER TABLE "AccountTransaction" ADD COLUMN "rateType" "RateType";

-- A purchase is saved in the main currency; what it was looked at in is kept beside it.
ALTER TABLE "Order" ADD COLUMN "shownCurrency" "Currency", ADD COLUMN "shownRate" DECIMAL(18,6);
ALTER TABLE "Invoice" ADD COLUMN "shownCurrency" "Currency", ADD COLUMN "shownRate" DECIMAL(18,6);

-- A settlement closes the invoices it covers.
ALTER TABLE "PaymentAllocation" ALTER COLUMN "cashTxnId" DROP NOT NULL,
  ADD COLUMN "settlementId" TEXT;
CREATE INDEX "PaymentAllocation_settlementId_idx" ON "PaymentAllocation"("settlementId");
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_settlementId_fkey"
  FOREIGN KEY ("settlementId") REFERENCES "PartySettlement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_one_source"
  CHECK (num_nonnulls("cashTxnId", "settlementId") = 1);

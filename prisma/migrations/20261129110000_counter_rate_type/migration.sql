-- Phase 1c: a counter sale stays an LYD document, but remembers which USD rate
-- its prices were converted at (cash, or bank for a transfer), that rate, and
-- the part of its USD total that came from the bank rate. All null on every
-- invoice before 1c, which reads as cash with no bank rate difference.
ALTER TABLE "Invoice" ADD COLUMN "priceRateType" "RateType",
ADD COLUMN "priceRate" DECIMAL(18,6),
ADD COLUMN "bankRateDiffUsd" DECIMAL(18,2);

-- Which counter-sale lines were priced from a USD list price at the bank rate:
-- only their share of the total carries the bank rate difference. LYD-listed
-- parts and hand-typed prices cost the same dinars by cash or transfer.
ALTER TABLE "InvoiceLine" ADD COLUMN "bankPriced" BOOLEAN NOT NULL DEFAULT false;

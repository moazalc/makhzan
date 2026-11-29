-- Phase 1c: a counter sale stays an LYD document, but remembers which USD rate
-- its prices were converted at (cash, or bank for a transfer), that rate, and
-- the part of its USD total that came from the bank rate. All null on every
-- invoice before 1c, which reads as cash with no bank rate difference.
ALTER TABLE "Invoice" ADD COLUMN "priceRateType" "RateType",
ADD COLUMN "priceRate" DECIMAL(18,6),
ADD COLUMN "bankRateDiffUsd" DECIMAL(18,2);

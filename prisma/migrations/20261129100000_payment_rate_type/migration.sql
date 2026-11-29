-- Phase 1c: how a USD debt paid in dinars was paid (cash or transfer), and the
-- part of its USD gain that came from the bank rate. Both null on every
-- payment before 1c, which reads as cash with no bank rate difference.
ALTER TABLE "PaymentAllocation" ADD COLUMN "rateType" "RateType",
ADD COLUMN "bankRateDiffUsd" DECIMAL(18,2);

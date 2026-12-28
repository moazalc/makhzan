-- Rounding the cash at the counter (700.30 taken as 700) is an after-the-total
-- entry like a late discount, + off the total and − onto it. Marked, so it is
-- called rounding and cannot be undone on its own.
ALTER TABLE "InvoiceDiscount" ADD COLUMN "rounding" BOOLEAN NOT NULL DEFAULT false;

-- Rates take effect from a moment, a day can hold several, and a typo is fixed
-- by a correction row. Orders and invoices remember which rate entry they used
-- and what a US dollar was worth at their moment.

-- DropIndex
DROP INDEX "ExchangeRate_currency_effectiveFrom_key";

-- AlterTable
ALTER TABLE "ExchangeRate" ADD COLUMN     "correctsId" TEXT,
ALTER COLUMN "effectiveFrom" SET DATA TYPE TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "rateId" TEXT,
ADD COLUMN     "usdRate" DECIMAL(18,6),
ADD COLUMN     "usdRateId" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "rateId" TEXT,
ADD COLUMN     "usdRate" DECIMAL(18,6),
ADD COLUMN     "usdRateId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ExchangeRate_correctsId_key" ON "ExchangeRate"("correctsId");

-- CreateIndex
CREATE INDEX "Invoice_rateId_idx" ON "Invoice"("rateId");

-- CreateIndex
CREATE INDEX "Invoice_usdRateId_idx" ON "Invoice"("usdRateId");

-- CreateIndex
CREATE INDEX "Order_rateId_idx" ON "Order"("rateId");

-- CreateIndex
CREATE INDEX "Order_usdRateId_idx" ON "Order"("usdRateId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_rateId_fkey" FOREIGN KEY ("rateId") REFERENCES "ExchangeRate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_usdRateId_fkey" FOREIGN KEY ("usdRateId") REFERENCES "ExchangeRate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_rateId_fkey" FOREIGN KEY ("rateId") REFERENCES "ExchangeRate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_usdRateId_fkey" FOREIGN KEY ("usdRateId") REFERENCES "ExchangeRate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExchangeRate" ADD CONSTRAINT "ExchangeRate_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "ExchangeRate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill the dollar rate on existing documents. A USD document's own rate IS
-- its dollar rate. Anything else takes the USD rate in force at the end of its
-- day: nobody recorded the moment, so this is the best available answer.
-- Documents stay unlinked (rateId / usdRateId null): which row they used was
-- never recorded, and a guessed link would put them in a correction's list.
UPDATE "Order" SET "usdRate" = "exchangeRate" WHERE "currency" = 'USD';
UPDATE "Order" o SET "usdRate" = (
  SELECT r."rateToBase" FROM "ExchangeRate" r
  WHERE r."currency" = 'USD' AND r."effectiveFrom" < date_trunc('day', o."date") + interval '1 day'
  ORDER BY r."effectiveFrom" DESC, r."createdAt" DESC LIMIT 1
) WHERE o."currency" <> 'USD';

UPDATE "Invoice" SET "usdRate" = "exchangeRate" WHERE "currency" = 'USD';
UPDATE "Invoice" i SET "usdRate" = (
  SELECT r."rateToBase" FROM "ExchangeRate" r
  WHERE r."currency" = 'USD' AND r."effectiveFrom" < date_trunc('day', i."date") + interval '1 day'
  ORDER BY r."effectiveFrom" DESC, r."createdAt" DESC LIMIT 1
) WHERE i."currency" <> 'USD';

-- An invoice raised from an order carries the order's rates, and a return
-- carries its invoice's — the same inheritance the service applies.
UPDATE "Invoice" i SET "usdRate" = o."usdRate"
FROM "Order" o WHERE i."orderId" = o."id";
UPDATE "Invoice" n SET "usdRate" = i."usdRate"
FROM "Invoice" i WHERE n."creditsInvoiceId" = i."id";

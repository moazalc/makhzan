-- Two dinar rates for the dollar: CASH (كاش) and BANK (مصرف), both typed in by
-- hand. Every rate stored before this migration is a cash rate, so existing
-- rows take the CASH default. Measurement reads CASH rates only.

-- CreateEnum
CREATE TYPE "RateType" AS ENUM ('CASH', 'BANK');

-- AlterTable
ALTER TABLE "ExchangeRate" ADD COLUMN     "type" "RateType" NOT NULL DEFAULT 'CASH';

-- DropIndex
DROP INDEX "ExchangeRate_currency_effectiveFrom_idx";

-- CreateIndex
CREATE INDEX "ExchangeRate_currency_type_effectiveFrom_idx" ON "ExchangeRate"("currency", "type", "effectiveFrom");

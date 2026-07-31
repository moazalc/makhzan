/*
  Warnings:

  - You are about to drop the column `baseCurrency` on the `Organization` table. All the data in the column will be lost.
  - The `currency` column on the `Product` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - The `currency` column on the `ThirdParty` table would be dropped and recreated. This will lead to data loss if there is data in the column.

*/
-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "baseCurrency" "Currency" NOT NULL DEFAULT 'LYD';

-- AlterTable
ALTER TABLE "Organization" DROP COLUMN "baseCurrency";

-- AlterTable
ALTER TABLE "Product" DROP COLUMN "currency",
ADD COLUMN     "currency" "Currency" NOT NULL DEFAULT 'LYD';

-- AlterTable
ALTER TABLE "ThirdParty" DROP COLUMN "currency",
ADD COLUMN     "currency" "Currency";

-- CreateTable
CREATE TABLE "ExchangeRate" (
    "id" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "rateToBase" DECIMAL(18,6) NOT NULL,
    "note" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExchangeRate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExchangeRate_currency_effectiveFrom_idx" ON "ExchangeRate"("currency", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "ExchangeRate_currency_effectiveFrom_key" ON "ExchangeRate"("currency", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "ExchangeRate" ADD CONSTRAINT "ExchangeRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

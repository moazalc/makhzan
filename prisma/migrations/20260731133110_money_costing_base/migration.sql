/*
  Warnings:

  - You are about to drop the column `currency` on the `LandedCost` table. All the data in the column will be lost.
  - You are about to drop the column `amountConverted` on the `LandedCostLine` table. All the data in the column will be lost.
  - You are about to drop the column `costPrice` on the `Product` table. All the data in the column will be lost.
  - Added the required column `amountBase` to the `LandedCostLine` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1,
ADD COLUMN     "paidAmountBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "refundedAmountBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "subtotalBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxTotalBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "totalBase" DECIMAL(16,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "LandedCost" DROP COLUMN "currency";

-- AlterTable
ALTER TABLE "LandedCostLine" DROP COLUMN "amountConverted",
ADD COLUMN     "amountBase" DECIMAL(16,2) NOT NULL;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Product" DROP COLUMN "costPrice",
ADD COLUMN     "costPriceBase" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "Receipt" ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

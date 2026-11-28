-- CreateEnum
CREATE TYPE "CostChangeSource" AS ENUM ('FORM', 'IMPORT', 'BACKFILL');

-- AlterTable
ALTER TABLE "DeliveryLine" ADD COLUMN     "unitCostUsd" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "InvoiceLine" ADD COLUMN     "expectedUnitCostUsd" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "costPriceUsd" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "Receipt" ADD COLUMN     "landedRateUsd" DECIMAL(18,6),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "ReceiptLine" ADD COLUMN     "unitCostUsd" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "unitCostUsd" DECIMAL(18,6);

-- CreateTable
CREATE TABLE "ProductCostChange" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "costBase" DECIMAL(14,2),
    "usdRate" DECIMAL(18,6),
    "costUsd" DECIMAL(18,6),
    "source" "CostChangeSource" NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductCostChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductCostChange_productId_createdAt_idx" ON "ProductCostChange"("productId", "createdAt");

-- AddForeignKey
ALTER TABLE "ProductCostChange" ADD CONSTRAINT "ProductCostChange_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

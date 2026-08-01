-- AlterTable
ALTER TABLE "LandedCostLine" ADD COLUMN     "paidAmount" DECIMAL(16,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "LandedCostPayment" ADD COLUMN     "creditEntryId" TEXT,
ADD COLUMN     "landedCostLineId" TEXT,
ADD COLUMN     "lineAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "lineCurrency" "Currency",
ALTER COLUMN "cashTxnId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "LandedCostPayment_landedCostLineId_idx" ON "LandedCostPayment"("landedCostLineId");

-- CreateIndex
CREATE INDEX "LandedCostPayment_creditEntryId_idx" ON "LandedCostPayment"("creditEntryId");

-- AddForeignKey
ALTER TABLE "LandedCostPayment" ADD CONSTRAINT "LandedCostPayment_landedCostLineId_fkey" FOREIGN KEY ("landedCostLineId") REFERENCES "LandedCostLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandedCostPayment" ADD CONSTRAINT "LandedCostPayment_creditEntryId_fkey" FOREIGN KEY ("creditEntryId") REFERENCES "CreditEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

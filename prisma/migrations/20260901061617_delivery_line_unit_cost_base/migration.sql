-- AlterTable
ALTER TABLE "DeliveryLine" ADD COLUMN     "unitCostBase" DECIMAL(18,6);

-- CreateIndex
CREATE INDEX "DeliveryLine_invoiceLineId_idx" ON "DeliveryLine"("invoiceLineId");

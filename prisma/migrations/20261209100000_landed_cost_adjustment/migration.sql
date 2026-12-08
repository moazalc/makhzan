-- Books 3d: landed-cost changes made after goods were received, split between
-- stock on hand and cost of goods sold. Rows are immutable.
CREATE TYPE "LandedCostAdjustmentKind" AS ENUM ('CREATE', 'EDIT', 'DELETE');

CREATE TABLE "LandedCostAdjustment" (
  "id" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "landedCostId" TEXT,
  "kind" "LandedCostAdjustmentKind" NOT NULL,
  "deltaUsd" DECIMAL(16,2) NOT NULL,
  "transitUsd" DECIMAL(16,2) NOT NULL,
  "remainderUsd" DECIMAL(16,2) NOT NULL,
  "date" TIMESTAMP(3) NOT NULL,
  "userId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LandedCostAdjustment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LandedCostAdjustment_invoiceId_idx" ON "LandedCostAdjustment"("invoiceId");
CREATE INDEX "LandedCostAdjustment_landedCostId_idx" ON "LandedCostAdjustment"("landedCostId");
ALTER TABLE "LandedCostAdjustment" ADD CONSTRAINT "LandedCostAdjustment_invoiceId_fkey"
  FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LandedCostAdjustment" ADD CONSTRAINT "LandedCostAdjustment_landedCostId_fkey"
  FOREIGN KEY ("landedCostId") REFERENCES "LandedCost"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "LandedCostAdjustmentLine" (
  "id" TEXT NOT NULL,
  "adjustmentId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "receivedQty" DECIMAL(14,3) NOT NULL,
  "onHandQty" DECIMAL(14,3) NOT NULL,
  "productOnHand" DECIMAL(14,3) NOT NULL,
  "shareUsd" DECIMAL(16,2) NOT NULL,
  "stockUsd" DECIMAL(16,2) NOT NULL,
  "cogsUsd" DECIMAL(16,2) NOT NULL,
  "avgBeforeUsd" DECIMAL(18,6),
  "avgAfterUsd" DECIMAL(18,6),
  CONSTRAINT "LandedCostAdjustmentLine_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LandedCostAdjustmentLine_adjustmentId_idx" ON "LandedCostAdjustmentLine"("adjustmentId");
CREATE INDEX "LandedCostAdjustmentLine_productId_idx" ON "LandedCostAdjustmentLine"("productId");
ALTER TABLE "LandedCostAdjustmentLine" ADD CONSTRAINT "LandedCostAdjustmentLine_adjustmentId_fkey"
  FOREIGN KEY ("adjustmentId") REFERENCES "LandedCostAdjustment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LandedCostAdjustmentLine" ADD CONSTRAINT "LandedCostAdjustmentLine_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

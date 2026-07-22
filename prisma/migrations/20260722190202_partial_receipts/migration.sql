-- DropIndex
DROP INDEX "Receipt_orderId_key";

-- CreateIndex
CREATE INDEX "Receipt_orderId_idx" ON "Receipt"("orderId");

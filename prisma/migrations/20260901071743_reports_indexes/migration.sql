-- CreateIndex
CREATE INDEX "Invoice_direction_status_date_idx" ON "Invoice"("direction", "status", "date");

-- CreateIndex
CREATE INDEX "StockMovement_type_createdAt_idx" ON "StockMovement"("type", "createdAt");

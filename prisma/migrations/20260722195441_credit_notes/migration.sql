-- CreateEnum
CREATE TYPE "InvoiceType" AS ENUM ('INVOICE', 'CREDIT_NOTE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "StockMovementType" ADD VALUE 'SALE_RETURN_IN';
ALTER TYPE "StockMovementType" ADD VALUE 'PURCHASE_RETURN_OUT';

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "creditsInvoiceId" TEXT,
ADD COLUMN     "returnToStock" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "type" "InvoiceType" NOT NULL DEFAULT 'INVOICE';

-- AlterTable
ALTER TABLE "InvoiceLine" ADD COLUMN     "creditsLineId" TEXT,
ADD COLUMN     "warehouseId" TEXT;

-- CreateIndex
CREATE INDEX "Invoice_creditsInvoiceId_idx" ON "Invoice"("creditsInvoiceId");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_creditsInvoiceId_fkey" FOREIGN KEY ("creditsInvoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

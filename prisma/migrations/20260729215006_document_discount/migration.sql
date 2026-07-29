-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "discountPct" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "discountPct" DECIMAL(5,2) NOT NULL DEFAULT 0;

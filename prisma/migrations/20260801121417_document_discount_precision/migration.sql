-- AlterTable
ALTER TABLE "Invoice" ALTER COLUMN "discountPct" SET DATA TYPE DECIMAL(9,6);

-- AlterTable
ALTER TABLE "Order" ALTER COLUMN "discountPct" SET DATA TYPE DECIMAL(9,6);

-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "defaultBulkMarginPct" DECIMAL(6,3) NOT NULL DEFAULT 0,
ADD COLUMN     "defaultRetailMarginPct" DECIMAL(6,3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "bulkMarginPct" DECIMAL(6,3),
ADD COLUMN     "priceLocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "retailMarginPct" DECIMAL(6,3);

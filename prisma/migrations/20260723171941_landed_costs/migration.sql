-- CreateEnum
CREATE TYPE "LandedCostStatus" AS ENUM ('UNPAID', 'PARTIAL', 'PAID');

-- AlterEnum
ALTER TYPE "AccountTxnType" ADD VALUE 'LANDED_COST';

-- AlterTable
ALTER TABLE "Receipt" ADD COLUMN     "landedRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "LandedCost" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "containerNo" TEXT,
    "note" TEXT,
    "status" "LandedCostStatus" NOT NULL DEFAULT 'UNPAID',
    "currency" "Currency" NOT NULL,
    "total" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "paidAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LandedCost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LandedCostLine" (
    "id" TEXT NOT NULL,
    "landedCostId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "amountConverted" DECIMAL(16,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LandedCostLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LandedCostPayment" (
    "id" TEXT NOT NULL,
    "landedCostId" TEXT NOT NULL,
    "cashTxnId" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LandedCostPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LandedCost_ref_key" ON "LandedCost"("ref");

-- CreateIndex
CREATE INDEX "LandedCost_invoiceId_idx" ON "LandedCost"("invoiceId");

-- CreateIndex
CREATE INDEX "LandedCost_status_idx" ON "LandedCost"("status");

-- CreateIndex
CREATE INDEX "LandedCostLine_landedCostId_idx" ON "LandedCostLine"("landedCostId");

-- CreateIndex
CREATE INDEX "LandedCostLine_categoryId_idx" ON "LandedCostLine"("categoryId");

-- CreateIndex
CREATE INDEX "LandedCostPayment_landedCostId_idx" ON "LandedCostPayment"("landedCostId");

-- CreateIndex
CREATE INDEX "LandedCostPayment_cashTxnId_idx" ON "LandedCostPayment"("cashTxnId");

-- AddForeignKey
ALTER TABLE "LandedCost" ADD CONSTRAINT "LandedCost_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandedCostLine" ADD CONSTRAINT "LandedCostLine_landedCostId_fkey" FOREIGN KEY ("landedCostId") REFERENCES "LandedCost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandedCostLine" ADD CONSTRAINT "LandedCostLine_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ExpenseCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandedCostPayment" ADD CONSTRAINT "LandedCostPayment_landedCostId_fkey" FOREIGN KEY ("landedCostId") REFERENCES "LandedCost"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandedCostPayment" ADD CONSTRAINT "LandedCostPayment_cashTxnId_fkey" FOREIGN KEY ("cashTxnId") REFERENCES "AccountTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

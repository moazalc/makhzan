-- AlterEnum
ALTER TYPE "AccountTxnType" ADD VALUE 'REFUND_OUT';

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "refundedAmount" DECIMAL(16,2) NOT NULL DEFAULT 0;

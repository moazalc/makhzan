-- AlterTable
ALTER TABLE "AccountTransaction" ADD COLUMN     "amountDeltaUsd" DECIMAL(16,2),
ADD COLUMN     "settledAmount" DECIMAL(16,2),
ADD COLUMN     "settledRate" DECIMAL(18,6),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "AdvanceRepayment" ADD COLUMN     "amountUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "CreditEntry" ADD COLUMN     "amountDeltaUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "amountUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "lateDiscountUsd" DECIMAL(16,2) DEFAULT 0,
ADD COLUMN     "paidAmountUsd" DECIMAL(16,2) DEFAULT 0,
ADD COLUMN     "refundedAmountUsd" DECIMAL(16,2) DEFAULT 0,
ADD COLUMN     "subtotalUsd" DECIMAL(16,2),
ADD COLUMN     "taxTotalUsd" DECIMAL(16,2),
ADD COLUMN     "totalUsd" DECIMAL(16,2);

-- AlterTable
ALTER TABLE "InvoiceDiscount" ADD COLUMN     "amountUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "LandedCostLine" ADD COLUMN     "amountUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "LandedCostPayment" ADD COLUMN     "amountUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "Loan" ADD COLUMN     "principalUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "PartySettlement" ADD COLUMN     "fxDifferenceUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "PaymentAllocation" ADD COLUMN     "amountUsd" DECIMAL(16,2),
ADD COLUMN     "fxGainLossUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "Payslip" ADD COLUMN     "grossSalaryUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "SalaryAdvance" ADD COLUMN     "amountUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

-- AlterTable
ALTER TABLE "SalaryPayment" ADD COLUMN     "amountUsd" DECIMAL(16,2),
ADD COLUMN     "usdRate" DECIMAL(18,6);

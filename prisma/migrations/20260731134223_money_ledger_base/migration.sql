-- AlterTable
ALTER TABLE "AccountTransaction" ADD COLUMN     "amountDeltaBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "AdvanceRepayment" ADD COLUMN     "amountBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "CreditEntry" ADD COLUMN     "amountDeltaBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "amountBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "LandedCostPayment" ADD COLUMN     "amountBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Loan" ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1,
ADD COLUMN     "principalBase" DECIMAL(16,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PaymentAllocation" ADD COLUMN     "amountBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1,
ADD COLUMN     "fxGainLossBase" DECIMAL(16,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Payslip" ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1,
ADD COLUMN     "grossSalaryBase" DECIMAL(16,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SalaryAdvance" ADD COLUMN     "amountBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "SalaryPayment" ADD COLUMN     "amountBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;

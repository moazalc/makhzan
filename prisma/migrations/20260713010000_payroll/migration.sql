-- Payroll: Employee (optionally linked to a User), salary advances (سلفة) with a
-- cash-repayment channel, and period Payslips paid down over SalaryPayments that
-- carry an advance deduction. Replaces the old flat free-text SalaryPayment.

-- CreateEnum
CREATE TYPE "EmployeeStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "PayslipStatus" AS ENUM ('UNPAID', 'PARTIAL', 'PAID');

-- AlterEnum
ALTER TYPE "AccountTxnType" ADD VALUE 'ADVANCE_OUT';
ALTER TYPE "AccountTxnType" ADD VALUE 'ADVANCE_IN';

-- Drop legacy free-text salary rows (payeeName/period). They are superseded by
-- the Employee + Payslip model; their immutable SALARY cash ledger rows remain,
-- so account balances are untouched.
DELETE FROM "SalaryPayment";

-- AlterTable: reshape SalaryPayment onto payslips.
ALTER TABLE "SalaryPayment" DROP COLUMN "payeeName",
DROP COLUMN "period",
ADD COLUMN     "advanceDeduction" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "payslipId" TEXT NOT NULL,
ALTER COLUMN "accountId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "Employee" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "userId" TEXT,
    "baseSalary" DECIMAL(16,2) NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'LYD',
    "advanceOutstanding" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" "EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryAdvance" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "accountId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalaryAdvance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdvanceRepayment" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "accountId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdvanceRepayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payslip" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "grossSalary" DECIMAL(16,2) NOT NULL,
    "paidAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "advanceDeducted" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "status" "PayslipStatus" NOT NULL DEFAULT 'UNPAID',
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payslip_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Employee_ref_key" ON "Employee"("ref");
CREATE UNIQUE INDEX "Employee_userId_key" ON "Employee"("userId");
CREATE INDEX "Employee_status_idx" ON "Employee"("status");
CREATE UNIQUE INDEX "SalaryAdvance_ref_key" ON "SalaryAdvance"("ref");
CREATE INDEX "SalaryAdvance_employeeId_idx" ON "SalaryAdvance"("employeeId");
CREATE INDEX "SalaryAdvance_date_idx" ON "SalaryAdvance"("date");
CREATE UNIQUE INDEX "AdvanceRepayment_ref_key" ON "AdvanceRepayment"("ref");
CREATE INDEX "AdvanceRepayment_employeeId_idx" ON "AdvanceRepayment"("employeeId");
CREATE INDEX "AdvanceRepayment_date_idx" ON "AdvanceRepayment"("date");
CREATE UNIQUE INDEX "Payslip_ref_key" ON "Payslip"("ref");
CREATE INDEX "Payslip_status_idx" ON "Payslip"("status");
CREATE UNIQUE INDEX "Payslip_employeeId_period_key" ON "Payslip"("employeeId", "period");
CREATE INDEX "SalaryPayment_payslipId_idx" ON "SalaryPayment"("payslipId");

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SalaryAdvance" ADD CONSTRAINT "SalaryAdvance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalaryAdvance" ADD CONSTRAINT "SalaryAdvance_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AdvanceRepayment" ADD CONSTRAINT "AdvanceRepayment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AdvanceRepayment" ADD CONSTRAINT "AdvanceRepayment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "Payslip"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

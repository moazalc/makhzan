-- Banking rework: shared Currency enum, bank-account threshold fields, and the
-- Misc. Expenses redesign (payment status, no vendor, no on-credit path).

-- 1. Enums -------------------------------------------------------------------
CREATE TYPE "Currency" AS ENUM ('LYD', 'USD', 'AED');
CREATE TYPE "ExpenseStatus" AS ENUM ('UNPAID', 'PARTIAL', 'PAID');

-- 2. Convert every money column's currency String -> Currency enum ------------
ALTER TABLE "BankAccount"
  ALTER COLUMN "currency" DROP DEFAULT,
  ALTER COLUMN "currency" TYPE "Currency" USING ("currency"::"Currency"),
  ALTER COLUMN "currency" SET DEFAULT 'LYD';

ALTER TABLE "SalaryPayment"
  ALTER COLUMN "currency" TYPE "Currency" USING ("currency"::"Currency");

ALTER TABLE "Loan"
  ALTER COLUMN "currency" TYPE "Currency" USING ("currency"::"Currency");

ALTER TABLE "CreditBalance"
  ALTER COLUMN "currency" TYPE "Currency" USING ("currency"::"Currency");

ALTER TABLE "CreditEntry"
  ALTER COLUMN "currency" TYPE "Currency" USING ("currency"::"Currency");

-- 3. BankAccount threshold + opening-balance fields --------------------------
ALTER TABLE "BankAccount"
  ADD COLUMN "openingBalance" DECIMAL(16,2) NOT NULL DEFAULT 0,
  ADD COLUMN "minAllowed" DECIMAL(16,2),
  ADD COLUMN "minThreshold" DECIMAL(16,2);

-- Backfill openingBalance from the account's OPENING ledger row, if any.
UPDATE "BankAccount" ba
SET "openingBalance" = t."amountDelta"
FROM "AccountTransaction" t
WHERE t."accountId" = ba."id" AND t."type" = 'OPENING';

-- Only one account may be the default (belt-and-suspenders over the service).
CREATE UNIQUE INDEX "BankAccount_isDefault_key"
  ON "BankAccount" ("isDefault") WHERE "isDefault" = true;

-- 4. Expense redesign --------------------------------------------------------
ALTER TABLE "Expense" ALTER COLUMN "currency" TYPE "Currency" USING ("currency"::"Currency");

ALTER TABLE "Expense"
  ADD COLUMN "paidAmount" DECIMAL(16,2) NOT NULL DEFAULT 0,
  ADD COLUMN "status" "ExpenseStatus" NOT NULL DEFAULT 'UNPAID';

-- Backfill: legacy cash expenses (had an account, not on credit) were already
-- paid in full; legacy on-credit expenses stay UNPAID with no cash recorded.
UPDATE "Expense"
SET "paidAmount" = "amount", "status" = 'PAID'
WHERE "onCredit" = false AND "accountId" IS NOT NULL;

-- Drop the vendor link and the on-credit flag (credit now lives on invoices).
DROP INDEX IF EXISTS "Expense_vendorId_idx";
ALTER TABLE "Expense" DROP CONSTRAINT IF EXISTS "Expense_vendorId_fkey";
ALTER TABLE "Expense" DROP COLUMN "vendorId";
ALTER TABLE "Expense" DROP COLUMN "onCredit";

CREATE INDEX "Expense_status_idx" ON "Expense" ("status");

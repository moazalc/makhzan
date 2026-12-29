-- First-run setup (main currency design, stage 5). A company with anything in it
-- is already set up; an empty one meets the setup screen at the next login.
ALTER TABLE "AppSettings" ADD COLUMN "setupCompletedAt" TIMESTAMP(3);

INSERT INTO "AppSettings" ("id", "setupCompletedAt", "updatedAt")
SELECT 'app', now(), now()
WHERE EXISTS (SELECT 1 FROM "Product")
   OR EXISTS (SELECT 1 FROM "BankAccount")
   OR EXISTS (SELECT 1 FROM "Order")
   OR EXISTS (SELECT 1 FROM "Invoice")
   OR EXISTS (SELECT 1 FROM "Expense")
   OR EXISTS (SELECT 1 FROM "CreditEntry")
   OR EXISTS (SELECT 1 FROM "Payslip")
   OR EXISTS (SELECT 1 FROM "Loan")
ON CONFLICT ("id") DO UPDATE SET "setupCompletedAt" = EXCLUDED."setupCompletedAt";

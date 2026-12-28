-- The currencies a company takes beside its main one. None chosen hides every
-- currency box. An existing company keeps the ones it has used.
ALTER TABLE "AppSettings" ADD COLUMN "otherCurrencies" "Currency"[] DEFAULT ARRAY['LYD']::"Currency"[];
UPDATE "AppSettings" SET "otherCurrencies" = ARRAY['LYD', 'AED']::"Currency"[]
WHERE EXISTS (SELECT 1 FROM "BankAccount" WHERE "currency" = 'AED')
   OR EXISTS (SELECT 1 FROM "CreditEntry" WHERE "currency" = 'AED')
   OR EXISTS (SELECT 1 FROM "Order" WHERE "currency" = 'AED')
   OR EXISTS (SELECT 1 FROM "Invoice" WHERE "currency" = 'AED')
   OR EXISTS (SELECT 1 FROM "LandedCostLine" WHERE "currency" = 'AED')
   OR EXISTS (SELECT 1 FROM "Expense" WHERE "currency" = 'AED')
   OR EXISTS (SELECT 1 FROM "Employee" WHERE "currency" = 'AED')
   OR EXISTS (SELECT 1 FROM "Product" WHERE "currency" = 'AED');

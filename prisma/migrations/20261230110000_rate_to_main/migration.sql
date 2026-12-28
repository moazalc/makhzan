-- One main currency, stage 4: every row keeps ONE rate, what a unit of its
-- currency was worth in the main currency, instead of a dinar rate and the
-- dollar's dinar rate. No main-currency value changes here.

-- 1. The new rate list, made from the dinar cash rates. "1 USD = 7 LYD" becomes a
-- dinar rate of 1/7. Any other currency goes through the dollar rate in force at
-- its own moment, or the first one ever entered. Ids are kept, so documents keep
-- their links. Bank rates are not carried over.
CREATE TABLE "CurrencyRate" (
    "id" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "rateToMain" DECIMAL(30,15) NOT NULL,
    "note" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correctsId" TEXT,
    CONSTRAINT "CurrencyRate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CurrencyRate_correctsId_key" ON "CurrencyRate"("correctsId");
CREATE INDEX "CurrencyRate_currency_effectiveFrom_idx" ON "CurrencyRate"("currency", "effectiveFrom");

INSERT INTO "CurrencyRate" ("id", "currency", "effectiveFrom", "rateToMain", "note", "userId", "createdAt", "correctsId")
SELECT r."id",
       CASE WHEN r."currency" = 'USD' THEN 'LYD'::"Currency" ELSE r."currency" END,
       r."effectiveFrom",
       CASE WHEN r."currency" = 'USD' THEN ROUND(1 / r."rateToBase", 15) ELSE ROUND(r."rateToBase" / usd."rate", 15) END,
       r."note", r."userId", r."createdAt", r."correctsId"
FROM "ExchangeRate" r
LEFT JOIN LATERAL (
  SELECT u."rateToBase" AS "rate"
  FROM "ExchangeRate" u
  WHERE u."currency" = 'USD' AND u."type" = 'CASH'
    AND NOT EXISTS (SELECT 1 FROM "ExchangeRate" c WHERE c."correctsId" = u."id")
  ORDER BY (u."effectiveFrom" <= r."effectiveFrom") DESC,
           CASE WHEN u."effectiveFrom" <= r."effectiveFrom" THEN u."effectiveFrom" END DESC,
           CASE WHEN u."effectiveFrom" <= r."effectiveFrom" THEN u."createdAt" END DESC,
           u."effectiveFrom" ASC, u."createdAt" ASC
  LIMIT 1
) usd ON true
WHERE r."type" = 'CASH' AND r."rateToBase" > 0 AND (r."currency" = 'USD' OR usd."rate" IS NOT NULL);

UPDATE "CurrencyRate" r SET "correctsId" = NULL
WHERE "correctsId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "CurrencyRate" c WHERE c."id" = r."correctsId");

ALTER TABLE "CurrencyRate" ADD CONSTRAINT "CurrencyRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CurrencyRate" ADD CONSTRAINT "CurrencyRate_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "CurrencyRate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The old list is history now: nothing links to it.
ALTER TABLE "ExchangeRate" DROP CONSTRAINT "ExchangeRate_userId_fkey";
ALTER TABLE "ExchangeRate" DROP CONSTRAINT "ExchangeRate_correctsId_fkey";

-- 2. Each row's own rate. Left empty where no dollar rate was on file: the move
-- script fills those from the first rate ever entered, and lists them.
ALTER TABLE "AccountTransaction" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "CreditEntry" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "Expense" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "SalaryAdvance" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "AdvanceRepayment" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "Payslip" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "SalaryPayment" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "Loan" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "Order" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "Invoice" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "Receipt" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "PaymentAllocation" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "LandedCostLine" ADD COLUMN "rateToMain" DECIMAL(30,15);
ALTER TABLE "LandedCostPayment" ADD COLUMN "rateToMain" DECIMAL(30,15);
UPDATE "AccountTransaction" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "CreditEntry" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "Expense" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "SalaryAdvance" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "AdvanceRepayment" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "Payslip" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "SalaryPayment" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "Loan" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "Order" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "Invoice" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "Receipt" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "PaymentAllocation" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "LandedCostLine" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;
UPDATE "LandedCostPayment" SET "rateToMain" = ROUND("exchangeRate" / "usdRate", 15) WHERE "usdRate" > 0;

-- A dollar row is worth itself, rate on file or not.
UPDATE "AccountTransaction" t SET "rateToMain" = 1 FROM "BankAccount" a WHERE t."accountId" = a."id" AND t."rateToMain" IS NULL AND a."currency" = 'USD';
UPDATE "CreditEntry" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "Expense" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "SalaryAdvance" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "AdvanceRepayment" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "Payslip" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "SalaryPayment" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "Loan" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "Order" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "Invoice" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "Receipt" t SET "rateToMain" = 1 FROM "Order" o WHERE t."orderId" = o."id" AND t."rateToMain" IS NULL AND o."currency" = 'USD';
UPDATE "PaymentAllocation" t SET "rateToMain" = 1 FROM "Invoice" i WHERE t."invoiceId" = i."id" AND t."rateToMain" IS NULL AND i."currency" = 'USD';
UPDATE "LandedCostLine" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."currency" = 'USD';
UPDATE "LandedCostPayment" t SET "rateToMain" = 1 WHERE t."rateToMain" IS NULL AND t."lineCurrency" = 'USD';

-- 3. Documents point at the new list: a dinar document at the row that said what
-- the dollar was worth, a dollar one at nothing.
ALTER TABLE "Order" DROP CONSTRAINT "Order_rateId_fkey";
ALTER TABLE "Order" DROP CONSTRAINT "Order_usdRateId_fkey";
DROP INDEX "Order_usdRateId_idx";
UPDATE "Order" SET "rateId" = CASE "currency" WHEN 'USD' THEN NULL WHEN 'LYD' THEN "usdRateId" ELSE "rateId" END;
UPDATE "Order" d SET "rateId" = NULL WHERE "rateId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "CurrencyRate" r WHERE r."id" = d."rateId");
ALTER TABLE "Order" ADD CONSTRAINT "Order_rateId_fkey" FOREIGN KEY ("rateId") REFERENCES "CurrencyRate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_rateId_fkey";
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_usdRateId_fkey";
DROP INDEX "Invoice_usdRateId_idx";
UPDATE "Invoice" SET "rateId" = CASE "currency" WHEN 'USD' THEN NULL WHEN 'LYD' THEN "usdRateId" ELSE "rateId" END;
UPDATE "Invoice" d SET "rateId" = NULL WHERE "rateId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "CurrencyRate" r WHERE r."id" = d."rateId");
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_rateId_fkey" FOREIGN KEY ("rateId") REFERENCES "CurrencyRate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. The dinar figures stay for the move script but are never written again.
ALTER TABLE "AccountTransaction" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "AccountTransaction" ALTER COLUMN "amountDeltaBase" DROP DEFAULT, ALTER COLUMN "amountDeltaBase" DROP NOT NULL;
ALTER TABLE "CreditEntry" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "CreditEntry" ALTER COLUMN "amountDeltaBase" DROP DEFAULT, ALTER COLUMN "amountDeltaBase" DROP NOT NULL;
ALTER TABLE "PartySettlement" ALTER COLUMN "fxDifferenceBase" DROP DEFAULT, ALTER COLUMN "fxDifferenceBase" DROP NOT NULL;
ALTER TABLE "Expense" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "Expense" ALTER COLUMN "amountBase" DROP DEFAULT, ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "SalaryAdvance" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "SalaryAdvance" ALTER COLUMN "amountBase" DROP DEFAULT, ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "AdvanceRepayment" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "AdvanceRepayment" ALTER COLUMN "amountBase" DROP DEFAULT, ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "Payslip" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "Payslip" ALTER COLUMN "grossSalaryBase" DROP DEFAULT, ALTER COLUMN "grossSalaryBase" DROP NOT NULL;
ALTER TABLE "SalaryPayment" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "SalaryPayment" ALTER COLUMN "amountBase" DROP DEFAULT, ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "Loan" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "Loan" ALTER COLUMN "principalBase" DROP DEFAULT, ALTER COLUMN "principalBase" DROP NOT NULL;
ALTER TABLE "Order" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "Invoice" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "Invoice" ALTER COLUMN "subtotalBase" DROP DEFAULT, ALTER COLUMN "subtotalBase" DROP NOT NULL;
ALTER TABLE "Invoice" ALTER COLUMN "taxTotalBase" DROP DEFAULT, ALTER COLUMN "taxTotalBase" DROP NOT NULL;
ALTER TABLE "Invoice" ALTER COLUMN "totalBase" DROP DEFAULT, ALTER COLUMN "totalBase" DROP NOT NULL;
ALTER TABLE "Invoice" ALTER COLUMN "paidAmountBase" DROP DEFAULT, ALTER COLUMN "paidAmountBase" DROP NOT NULL;
ALTER TABLE "Invoice" ALTER COLUMN "refundedAmountBase" DROP DEFAULT, ALTER COLUMN "refundedAmountBase" DROP NOT NULL;
ALTER TABLE "Invoice" ALTER COLUMN "lateDiscountBase" DROP DEFAULT, ALTER COLUMN "lateDiscountBase" DROP NOT NULL;
ALTER TABLE "InvoiceLine" ALTER COLUMN "expectedUnitCostBase" DROP DEFAULT, ALTER COLUMN "expectedUnitCostBase" DROP NOT NULL;
ALTER TABLE "DeliveryLine" ALTER COLUMN "unitCostBase" DROP DEFAULT, ALTER COLUMN "unitCostBase" DROP NOT NULL;
ALTER TABLE "Receipt" ALTER COLUMN "landedRate" DROP DEFAULT, ALTER COLUMN "landedRate" DROP NOT NULL;
ALTER TABLE "Receipt" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "InvoiceDiscount" ALTER COLUMN "amountBase" DROP DEFAULT, ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "PaymentAllocation" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "PaymentAllocation" ALTER COLUMN "amountBase" DROP DEFAULT, ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "PaymentAllocation" ALTER COLUMN "fxGainLossBase" DROP DEFAULT, ALTER COLUMN "fxGainLossBase" DROP NOT NULL;
ALTER TABLE "LandedCost" ALTER COLUMN "total" DROP DEFAULT, ALTER COLUMN "total" DROP NOT NULL;
ALTER TABLE "LandedCost" ALTER COLUMN "paidAmount" DROP DEFAULT, ALTER COLUMN "paidAmount" DROP NOT NULL;
ALTER TABLE "LandedCostLine" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "LandedCostLine" ALTER COLUMN "amountBase" DROP DEFAULT, ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "LandedCostPayment" ALTER COLUMN "amount" DROP DEFAULT, ALTER COLUMN "amount" DROP NOT NULL;
ALTER TABLE "LandedCostPayment" ALTER COLUMN "exchangeRate" DROP DEFAULT, ALTER COLUMN "exchangeRate" DROP NOT NULL;
ALTER TABLE "LandedCostPayment" ALTER COLUMN "amountBase" DROP DEFAULT, ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "Product" ALTER COLUMN "costPriceBase" DROP DEFAULT, ALTER COLUMN "costPriceBase" DROP NOT NULL;
ALTER TABLE "ProductCostChange" ALTER COLUMN "costBase" DROP DEFAULT, ALTER COLUMN "costBase" DROP NOT NULL;
ALTER TABLE "StockMovement" ALTER COLUMN "unitCost" DROP DEFAULT, ALTER COLUMN "unitCost" DROP NOT NULL;
ALTER TABLE "ReceiptLine" ALTER COLUMN "unitCost" DROP DEFAULT, ALTER COLUMN "unitCost" DROP NOT NULL;

-- 5. Room for a rate quoted either way round.
ALTER TABLE "JournalLine" ALTER COLUMN "rate" TYPE DECIMAL(30,15);

-- AlterTable
ALTER TABLE "InvoiceLine" ADD COLUMN     "expectedUnitCostBase" DECIMAL(18,6);

-- Backfill: validated sale invoices get the product's CURRENT cost as their
-- expected cost. An approximation for old documents (the cost at the time they
-- were issued was never recorded), and only consulted for goods not yet
-- delivered — delivered goods keep the actual cost frozen on the delivery line.
UPDATE "InvoiceLine" il
SET "expectedUnitCostBase" = p."costPriceBase"
FROM "Invoice" i, "Product" p
WHERE il."invoiceId" = i."id"
  AND p."id" = il."productId"
  AND i."direction" = 'SALE'
  AND i."type" = 'INVOICE'
  AND i."status" IN ('VALIDATED', 'PARTIALLY_PAID', 'PAID');

-- AlterEnum
ALTER TYPE "CreditEntryType" ADD VALUE 'DISCOUNT';

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "lateDiscount" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "lateDiscountBase" DECIMAL(16,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "InvoiceDiscount" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "amountBase" DECIMAL(16,2) NOT NULL,
    "pct" DECIMAL(9,6),
    "date" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "userId" TEXT,
    "creditEntryId" TEXT NOT NULL,
    "reversalEntryId" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceDiscount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceDiscount_creditEntryId_key" ON "InvoiceDiscount"("creditEntryId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceDiscount_reversalEntryId_key" ON "InvoiceDiscount"("reversalEntryId");

-- CreateIndex
CREATE INDEX "InvoiceDiscount_invoiceId_idx" ON "InvoiceDiscount"("invoiceId");

-- AddForeignKey
ALTER TABLE "InvoiceDiscount" ADD CONSTRAINT "InvoiceDiscount_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The new grant, and the system Administrator role holding it — what
-- prisma/seed-rbac.ts would do, so a deploy needs no seed run for it.
INSERT INTO "Permission" ("id", "key", "description")
VALUES ('perm_invoices_discount', 'invoices:discount', 'Give and undo late discounts on issued invoices')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r, "Permission" p
WHERE r."name" = 'Administrator' AND p."key" = 'invoices:discount'
ON CONFLICT DO NOTHING;

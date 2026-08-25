-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AccountTxnType" ADD VALUE 'MANUAL_IN';
ALTER TYPE "AccountTxnType" ADD VALUE 'MANUAL_OUT';

-- AlterEnum
ALTER TYPE "CreditEntryType" ADD VALUE 'OPENING';

-- AlterTable
ALTER TABLE "AccountTransaction" ADD COLUMN     "reversalOfId" TEXT;

-- AlterTable
ALTER TABLE "CreditEntry" ADD COLUMN     "reversalOfId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "AccountTransaction_reversalOfId_key" ON "AccountTransaction"("reversalOfId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditEntry_reversalOfId_key" ON "CreditEntry"("reversalOfId");

-- AddForeignKey
ALTER TABLE "AccountTransaction" ADD CONSTRAINT "AccountTransaction_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "AccountTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "CreditEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;


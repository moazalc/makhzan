-- Link a transfer to the reversal that undoes it (self-relation). The reversal
-- posts mirrored legs; this keeps the pair discoverable and the unique index
-- blocks reversing the same transfer twice. Ledger rows remain append-only.

-- AlterTable
ALTER TABLE "AccountTransfer" ADD COLUMN     "reversalOfId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "AccountTransfer_reversalOfId_key" ON "AccountTransfer"("reversalOfId");

-- AddForeignKey
ALTER TABLE "AccountTransfer" ADD CONSTRAINT "AccountTransfer_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "AccountTransfer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

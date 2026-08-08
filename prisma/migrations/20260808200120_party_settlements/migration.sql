-- AlterEnum
ALTER TYPE "CreditEntryType" ADD VALUE 'PARTY_SETTLEMENT';

-- CreateTable
CREATE TABLE "PartySettlement" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "fromPartyId" TEXT NOT NULL,
    "fromCurrency" "Currency" NOT NULL,
    "fromDirection" "CreditDirection" NOT NULL,
    "fromAmount" DECIMAL(16,2) NOT NULL,
    "toPartyId" TEXT NOT NULL,
    "toCurrency" "Currency" NOT NULL,
    "toDirection" "CreditDirection" NOT NULL,
    "toAmount" DECIMAL(16,2) NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "fxDifferenceBase" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "valueDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartySettlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartySettlement_ref_key" ON "PartySettlement"("ref");

-- CreateIndex
CREATE INDEX "PartySettlement_fromPartyId_idx" ON "PartySettlement"("fromPartyId");

-- CreateIndex
CREATE INDEX "PartySettlement_toPartyId_idx" ON "PartySettlement"("toPartyId");

-- CreateIndex
CREATE INDEX "PartySettlement_valueDate_idx" ON "PartySettlement"("valueDate");

-- AddForeignKey
ALTER TABLE "PartySettlement" ADD CONSTRAINT "PartySettlement_fromPartyId_fkey" FOREIGN KEY ("fromPartyId") REFERENCES "ThirdParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartySettlement" ADD CONSTRAINT "PartySettlement_toPartyId_fkey" FOREIGN KEY ("toPartyId") REFERENCES "ThirdParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Books 2d: journal mode, shadow failures, nightly check runs, crossed-pair link.
CREATE TYPE "JournalMode" AS ENUM ('OFF', 'SHADOW', 'LIVE');
ALTER TABLE "AppSettings" ADD COLUMN "journalMode" "JournalMode" NOT NULL DEFAULT 'OFF';

CREATE TABLE "JournalFailure" (
  "id" TEXT NOT NULL,
  "sourceType" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "resolvedById" TEXT,
  CONSTRAINT "JournalFailure_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "JournalFailure_sourceType_sourceId_idx" ON "JournalFailure"("sourceType", "sourceId");
CREATE INDEX "JournalFailure_resolvedAt_idx" ON "JournalFailure"("resolvedAt");

CREATE TABLE "JournalCheckRun" (
  "id" TEXT NOT NULL,
  "ranAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ok" BOOLEAN NOT NULL,
  "failureCount" INTEGER NOT NULL,
  "summary" JSONB NOT NULL,
  CONSTRAINT "JournalCheckRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "JournalCheckRun_ranAt_idx" ON "JournalCheckRun"("ranAt");

ALTER TABLE "CreditEntry" ADD COLUMN "pairedWithId" TEXT;
CREATE UNIQUE INDEX "CreditEntry_pairedWithId_key" ON "CreditEntry"("pairedWithId");
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_pairedWithId_fkey"
  FOREIGN KEY ("pairedWithId") REFERENCES "CreditEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

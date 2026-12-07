-- CreateEnum
CREATE TYPE "LedgerAccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "JournalKind" AS ENUM ('AUTO', 'MANUAL', 'REVERSAL', 'REVALUATION', 'OPENING');

-- CreateEnum
CREATE TYPE "JournalStatus" AS ENUM ('POSTED', 'PENDING_APPROVAL', 'REJECTED');

-- CreateTable
CREATE TABLE "LedgerAccount" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "type" "LedgerAccountType" NOT NULL,
    "systemKey" TEXT NOT NULL,
    "isControl" BOOLEAN NOT NULL DEFAULT false,
    "currency" "Currency",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LedgerAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "period" TEXT NOT NULL,
    "sourceType" TEXT,
    "sourceId" TEXT,
    "kind" "JournalKind" NOT NULL,
    "status" "JournalStatus" NOT NULL DEFAULT 'POSTED',
    "reason" TEXT,
    "lineCount" INTEGER NOT NULL,
    "reversesId" TEXT,
    "createdById" TEXT,
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "debitUsd" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "creditUsd" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(16,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "counterpartyId" TEXT,
    "productId" TEXT,
    "warehouseId" TEXT,
    "bankAccountId" TEXT,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountingPeriod" (
    "period" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountingPeriod_pkey" PRIMARY KEY ("period")
);

-- CreateIndex
CREATE UNIQUE INDEX "LedgerAccount_code_key" ON "LedgerAccount"("code");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerAccount_systemKey_key" ON "LedgerAccount"("systemKey");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_number_key" ON "JournalEntry"("number");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_reversesId_key" ON "JournalEntry"("reversesId");

-- CreateIndex
CREATE INDEX "JournalEntry_sourceType_sourceId_idx" ON "JournalEntry"("sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "JournalEntry_date_idx" ON "JournalEntry"("date");

-- CreateIndex
CREATE INDEX "JournalEntry_period_idx" ON "JournalEntry"("period");

-- CreateIndex
CREATE INDEX "JournalLine_accountId_idx" ON "JournalLine"("accountId");

-- CreateIndex
CREATE INDEX "JournalLine_entryId_idx" ON "JournalLine"("entryId");

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "ThirdParty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountingPeriod" ADD CONSTRAINT "AccountingPeriod_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Database rules. The journal's invariants live here, not in the service
-- layer, so no code path (a script, a future module, a hand-written query)
-- can break them.
-- ---------------------------------------------------------------------------

-- A line is a debit or a credit, never both, never negative.
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_nonnegative_check"
  CHECK ("debitUsd" >= 0 AND "creditUsd" >= 0);
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_one_side_check"
  CHECK (("debitUsd" > 0) <> ("creditUsd" > 0));

-- Balance: a POSTED entry has at least two lines, debits = credits, and exactly
-- "lineCount" lines (so nothing can be appended to it later). Checked
-- at COMMIT (deferred) so the entry and its lines can be inserted in any order
-- inside one transaction.
CREATE FUNCTION journal_balance() RETURNS trigger AS $$
DECLARE
  eid text;
  est "JournalStatus";
  lc integer;
  n integer;
  d numeric;
  c numeric;
BEGIN
  IF TG_TABLE_NAME = 'JournalLine' THEN
    eid := NEW."entryId";
  ELSE
    eid := NEW.id;
  END IF;

  SELECT status, "lineCount" INTO est, lc FROM "JournalEntry" WHERE id = eid;
  IF est IS NULL OR est <> 'POSTED' THEN
    RETURN NULL;
  END IF;

  SELECT count(*), COALESCE(sum("debitUsd"), 0), COALESCE(sum("creditUsd"), 0)
    INTO n, d, c FROM "JournalLine" WHERE "entryId" = eid;
  IF n < 2 OR d <> c OR n <> lc THEN
    RAISE EXCEPTION 'JOURNAL_UNBALANCED %', eid;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER journal_entry_balance
  AFTER INSERT OR UPDATE ON "JournalEntry"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_balance();
CREATE CONSTRAINT TRIGGER journal_line_balance
  AFTER INSERT ON "JournalLine"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_balance();

-- Immutability: nothing about a POSTED entry or its lines changes. Corrections
-- are new (reversal) entries. DELETE alone is let through while
-- makhzan.ledger_purge = 'on', which only the test reset sets (inside its own
-- transaction); UPDATE is never let through. A PENDING_APPROVAL entry can be
-- edited and moved to POSTED or REJECTED, since OLD.status is not POSTED.
CREATE FUNCTION journal_immutable() RETURNS trigger AS $$
DECLARE
  est "JournalStatus";
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('makhzan.ledger_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;

  IF TG_TABLE_NAME = 'JournalLine' THEN
    SELECT status INTO est FROM "JournalEntry" WHERE id = OLD."entryId";
  ELSE
    est := OLD.status;
  END IF;

  IF est = 'POSTED' THEN
    RAISE EXCEPTION 'JOURNAL_IMMUTABLE';
  END IF;

  -- A line must not be moved into a POSTED entry either.
  -- (Nested IFs: plpgsql does not short-circuit, and NEW."entryId" does not
  -- exist when this runs for JournalEntry.)
  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'JournalLine' THEN
      IF NEW."entryId" <> OLD."entryId" THEN
        SELECT status INTO est FROM "JournalEntry" WHERE id = NEW."entryId";
        IF est = 'POSTED' THEN
          RAISE EXCEPTION 'JOURNAL_IMMUTABLE';
        END IF;
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entry_immutable
  BEFORE UPDATE OR DELETE ON "JournalEntry"
  FOR EACH ROW EXECUTE FUNCTION journal_immutable();
CREATE TRIGGER journal_line_immutable
  BEFORE UPDATE OR DELETE ON "JournalLine"
  FOR EACH ROW EXECUTE FUNCTION journal_immutable();

-- Period: a POSTED entry's period must be its date in the business timezone,
-- and that period must not be closed. "date" is a plain timestamp(3) holding
-- UTC, so it is read as UTC first and only then shifted to the business zone.
CREATE FUNCTION journal_period() RETURNS trigger AS $$
DECLARE
  tz text;
  expected text;
BEGIN
  IF NEW.status <> 'POSTED' THEN
    RETURN NEW;
  END IF;

  SELECT timezone INTO tz FROM "AppSettings" WHERE id = 'app';
  tz := COALESCE(tz, 'Africa/Tripoli');
  expected := to_char((NEW.date AT TIME ZONE 'UTC') AT TIME ZONE tz, 'YYYY-MM');

  IF NEW.period <> expected THEN
    RAISE EXCEPTION 'JOURNAL_PERIOD_MISMATCH % <> %', NEW.period, expected;
  END IF;

  IF EXISTS (SELECT 1 FROM "AccountingPeriod" WHERE period = NEW.period AND "closedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'JOURNAL_PERIOD_CLOSED %', NEW.period;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entry_period
  BEFORE INSERT OR UPDATE ON "JournalEntry"
  FOR EACH ROW EXECUTE FUNCTION journal_period();

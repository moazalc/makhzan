-- Promote CreditEntry.cashTxnId from a loose string to a real FK on
-- AccountTransaction, powering the per-account الآجل settlements tab.
CREATE INDEX "CreditEntry_cashTxnId_idx" ON "CreditEntry" ("cashTxnId");

ALTER TABLE "CreditEntry"
  ADD CONSTRAINT "CreditEntry_cashTxnId_fkey"
  FOREIGN KEY ("cashTxnId") REFERENCES "AccountTransaction" ("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

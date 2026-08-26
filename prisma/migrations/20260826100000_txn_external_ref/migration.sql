-- Somebody else's reference for a cash movement, transcribed by hand.
--
-- The bank's transfer reference, a cheque number, the number printed on a
-- receipt the client is holding. It sits BESIDE `ref` rather than in it: `ref`
-- is our own voucher number, sequence-allocated and unique, and a hand-typed
-- value in that column would leave the counter unaware of it — the series would
-- later hand the same number out and an unrelated INSERT would die on the
-- unique constraint.
--
-- No backfill: nothing in the ledger has ever carried one, and NULL is the
-- honest answer for a row nobody transcribed a reference onto.

ALTER TABLE "AccountTransaction" ADD COLUMN "externalRef" TEXT;

-- NOT unique, on purpose. Two banks may legitimately issue the same reference,
-- and a client re-entering a corrected row would otherwise be blocked from
-- recording the reference that makes the pair findable.
CREATE INDEX "AccountTransaction_externalRef_idx" ON "AccountTransaction"("externalRef");

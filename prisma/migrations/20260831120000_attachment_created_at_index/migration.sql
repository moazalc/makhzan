-- An ordering index for the Documents list (/documents).
--
-- Until now every read of this table was "one record's files", answered by the
-- (entityType, entityId, createdAt) index. The Documents list asks the other
-- question: EVERY file in the app, newest first, narrowed to the set of entity
-- types the viewer is permitted to read.
--
-- The existing index leads on entityType, so it can narrow that set but cannot
-- also supply the order across it — the planner would match every row of every
-- permitted type and then sort the lot to return twenty. This index is the
-- ordering, so page 1 stays a bounded read of the newest rows however large the
-- table gets.
--
-- CONCURRENTLY is deliberately NOT used: it cannot run inside the transaction
-- Prisma wraps a migration in, and this table is small enough at every install
-- that the brief write lock is invisible.

CREATE INDEX "Attachment_createdAt_idx" ON "Attachment"("createdAt");

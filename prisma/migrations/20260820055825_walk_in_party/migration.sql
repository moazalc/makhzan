-- AlterTable
ALTER TABLE "ThirdParty" ADD COLUMN     "isWalkIn" BOOLEAN NOT NULL DEFAULT false;

-- The counter's customer is a SINGLETON. Written by hand because Prisma's
-- schema language has no partial index: indexing the constant `true` over only
-- the rows where "isWalkIn" holds means a second such row cannot be inserted,
-- while the thousands of ordinary parties are not indexed at all.
CREATE UNIQUE INDEX "ThirdParty_one_walk_in" ON "ThirdParty" ((TRUE)) WHERE "isWalkIn";

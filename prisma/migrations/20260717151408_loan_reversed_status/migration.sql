-- Add a REVERSED status for voided loans (a mistaken loan undone by
-- compensating cash + credit entries; distinct from a legitimately SETTLED one).

-- AlterEnum
ALTER TYPE "LoanStatus" ADD VALUE 'REVERSED';

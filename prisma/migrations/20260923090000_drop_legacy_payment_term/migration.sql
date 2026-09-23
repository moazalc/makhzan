-- "defaultPaymentTermDays" was editable in Preferences but never read: due
-- dates come from "defaultPaymentTermsDays" (added in 20260922104256). Carry an
-- admin's edit of the old field over when the new one is still untouched, then
-- drop it. The new field is capped at 365 days.
UPDATE "AppSettings"
SET "defaultPaymentTermsDays" = LEAST("defaultPaymentTermDays", 365)
WHERE "defaultPaymentTermsDays" = 30 AND "defaultPaymentTermDays" <> 30;

-- AlterTable
ALTER TABLE "AppSettings" DROP COLUMN "defaultPaymentTermDays";

-- The avatar's path under the storage root. Nullable, no backfill, no default:
-- an account without a picture is the normal state, not a missing value.
ALTER TABLE "user" ADD COLUMN "imagePath" TEXT;

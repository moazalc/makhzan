-- CreateEnum
CREATE TYPE "CatalogProfile" AS ENUM ('AUTOMOTIVE', 'GENERAL');

-- AlterTable: every existing install keeps the car-parts wording.
ALTER TABLE "AppSettings" ADD COLUMN "catalogProfile" "CatalogProfile" NOT NULL DEFAULT 'AUTOMOTIVE';

-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "useCompanyBranding" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "nameAr" TEXT;

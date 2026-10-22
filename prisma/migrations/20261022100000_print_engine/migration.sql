-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "documentFooterAr" TEXT,
ADD COLUMN     "documentFooterEn" TEXT;

-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "printOptions" JSONB;

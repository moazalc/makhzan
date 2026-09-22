-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "defaultPaymentTermsDays" INTEGER NOT NULL DEFAULT 30;

-- AlterTable
ALTER TABLE "ThirdParty" ADD COLUMN     "paymentTermsDays" INTEGER;

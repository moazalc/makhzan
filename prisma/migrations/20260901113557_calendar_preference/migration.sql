-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "defaultCalendar" TEXT NOT NULL DEFAULT 'gregorian',
ADD COLUMN     "documentCalendar" TEXT NOT NULL DEFAULT 'gregorian';

-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "calendar" TEXT;

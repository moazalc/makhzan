-- CreateEnum
CREATE TYPE "StatementLayout" AS ENUM ('COMBINED', 'SPLIT');

-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "statementLayout" "StatementLayout" NOT NULL DEFAULT 'COMBINED';

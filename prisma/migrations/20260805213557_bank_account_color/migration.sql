-- CreateEnum
CREATE TYPE "BankAccountColor" AS ENUM ('RED', 'ORANGE', 'YELLOW', 'GREEN', 'BLUE', 'PURPLE', 'BROWN', 'GRAY');

-- AlterTable
ALTER TABLE "BankAccount" ADD COLUMN     "color" "BankAccountColor";

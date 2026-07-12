/*
  Warnings:

  - Added the required column `outstanding` to the `Loan` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Loan" ADD COLUMN     "outstanding" DECIMAL(16,2) NOT NULL;

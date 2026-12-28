-- Any main currency (main currency design, stage 4): the company's choice, and
-- the other currencies it may take. Every existing company keeps its books in
-- dollars, which is the column's default.
ALTER TYPE "Currency" ADD VALUE 'EUR';
ALTER TYPE "Currency" ADD VALUE 'GBP';
ALTER TYPE "Currency" ADD VALUE 'SAR';
ALTER TYPE "Currency" ADD VALUE 'QAR';
ALTER TYPE "Currency" ADD VALUE 'EGP';
ALTER TYPE "Currency" ADD VALUE 'TRY';
ALTER TYPE "Currency" ADD VALUE 'CNY';

ALTER TABLE "AppSettings" ADD COLUMN "mainCurrency" "Currency" NOT NULL DEFAULT 'USD';

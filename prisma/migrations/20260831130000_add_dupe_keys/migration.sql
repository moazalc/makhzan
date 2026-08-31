-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "dupeKeys" TEXT[];

-- AlterTable
ALTER TABLE "ThirdParty" ADD COLUMN     "dupeKeys" TEXT[];

-- CreateIndex
CREATE INDEX "Product_dupeKeys_idx" ON "Product" USING GIN ("dupeKeys");

-- CreateIndex
CREATE INDEX "ThirdParty_dupeKeys_idx" ON "ThirdParty" USING GIN ("dupeKeys");

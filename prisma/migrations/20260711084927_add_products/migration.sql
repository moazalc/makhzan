-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ProductNature" AS ENUM ('OIL', 'GAS', 'RAW_MATERIAL', 'MANUFACTURED');

-- CreateEnum
CREATE TYPE "ProductUnit" AS ENUM ('PIECE', 'SET', 'KG', 'BTL');

-- CreateEnum
CREATE TYPE "LengthUnit" AS ENUM ('MM', 'CM', 'M', 'FOOT', 'INCH');

-- CreateEnum
CREATE TYPE "VolumeUnit" AS ENUM ('MM3', 'CM3', 'M3', 'L');

-- CreateEnum
CREATE TYPE "WeightUnit" AS ENUM ('GRAM', 'KG', 'TON');

-- CreateEnum
CREATE TYPE "AreaUnit" AS ENUM ('MM2', 'CM2', 'M2');

-- CreateEnum
CREATE TYPE "MountPosition" AS ENUM ('FRONT', 'REAR');

-- CreateEnum
CREATE TYPE "MountSide" AS ENUM ('RIGHT', 'LEFT');

-- CreateEnum
CREATE TYPE "BoxType" AS ENUM ('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z');

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "labelEn" TEXT,
    "description" TEXT,
    "alternativeNumber" TEXT,
    "oemNumber" TEXT,
    "barcode" TEXT,
    "status" "ProductStatus" NOT NULL DEFAULT 'ACTIVE',
    "forSale" BOOLEAN NOT NULL DEFAULT true,
    "forPurchase" BOOLEAN NOT NULL DEFAULT false,
    "nature" "ProductNature",
    "manufacturerId" TEXT,
    "country" TEXT,
    "sellPrice" DECIMAL(14,2),
    "retailPrice" DECIMAL(14,2),
    "costPrice" DECIMAL(14,2),
    "taxRate" DECIMAL(5,2),
    "unit" "ProductUnit" NOT NULL DEFAULT 'PIECE',
    "minStock" DECIMAL(14,2),
    "maxStock" DECIMAL(14,2),
    "size" DECIMAL(14,3),
    "sizeUnit" "LengthUnit",
    "volume" DECIMAL(14,3),
    "volumeUnit" "VolumeUnit",
    "weight" DECIMAL(14,3),
    "weightUnit" "WeightUnit",
    "area" DECIMAL(14,3),
    "areaUnit" "AreaUnit",
    "carName" TEXT,
    "position" "MountPosition",
    "side" "MountSide",
    "boxType" "BoxType",
    "notePublic" TEXT,
    "notePrivate" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "parentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductCategoryOnProduct" (
    "productId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,

    CONSTRAINT "ProductCategoryOnProduct_pkey" PRIMARY KEY ("productId","categoryId")
);

-- CreateTable
CREATE TABLE "Manufacturer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "country" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Manufacturer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Product_ref_key" ON "Product"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "Product_barcode_key" ON "Product"("barcode");

-- CreateIndex
CREATE INDEX "Product_label_idx" ON "Product"("label");

-- CreateIndex
CREATE INDEX "Product_status_idx" ON "Product"("status");

-- CreateIndex
CREATE INDEX "Product_alternativeNumber_idx" ON "Product"("alternativeNumber");

-- CreateIndex
CREATE INDEX "Product_oemNumber_idx" ON "Product"("oemNumber");

-- CreateIndex
CREATE INDEX "Product_carName_idx" ON "Product"("carName");

-- CreateIndex
CREATE INDEX "Product_manufacturerId_idx" ON "Product"("manufacturerId");

-- CreateIndex
CREATE INDEX "ProductCategory_parentId_idx" ON "ProductCategory"("parentId");

-- CreateIndex
CREATE INDEX "ProductCategoryOnProduct_categoryId_idx" ON "ProductCategoryOnProduct"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "Manufacturer_name_key" ON "Manufacturer"("name");

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_manufacturerId_fkey" FOREIGN KEY ("manufacturerId") REFERENCES "Manufacturer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCategory" ADD CONSTRAINT "ProductCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ProductCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCategoryOnProduct" ADD CONSTRAINT "ProductCategoryOnProduct_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCategoryOnProduct" ADD CONSTRAINT "ProductCategoryOnProduct_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ProductCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

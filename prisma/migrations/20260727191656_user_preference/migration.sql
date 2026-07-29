-- CreateTable
CREATE TABLE "UserPreference" (
    "userId" TEXT NOT NULL,
    "locale" TEXT,
    "theme" TEXT,
    "pageSize" INTEGER,
    "defaultWarehouseId" TEXT,
    "defaultBankAccountId" TEXT,
    "emailDigest" TEXT NOT NULL DEFAULT 'immediate',
    "notifyChannels" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPreference_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

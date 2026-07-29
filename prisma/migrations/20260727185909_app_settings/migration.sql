-- CreateTable
CREATE TABLE "AppSettings" (
    "id" TEXT NOT NULL DEFAULT 'app',
    "fiscalYearStartMonth" INTEGER NOT NULL DEFAULT 1,
    "defaultTaxRate" DECIMAL(6,3) NOT NULL DEFAULT 0,
    "defaultPaymentTermDays" INTEGER NOT NULL DEFAULT 30,
    "invoiceFooterAr" TEXT,
    "invoiceFooterEn" TEXT,
    "showTaxColumn" BOOLEAN NOT NULL DEFAULT true,
    "documentPaperSize" TEXT NOT NULL DEFAULT 'A4',
    "allowNegativeStock" BOOLEAN NOT NULL DEFAULT false,
    "allowOverdraft" BOOLEAN NOT NULL DEFAULT false,
    "lowStockAlertEnabled" BOOLEAN NOT NULL DEFAULT true,
    "overdueInvoiceAlertDays" INTEGER NOT NULL DEFAULT 1,
    "loanDueAlertDays" INTEGER NOT NULL DEFAULT 3,
    "defaultLocale" TEXT NOT NULL DEFAULT 'ar',
    "defaultTheme" TEXT NOT NULL DEFAULT 'light',
    "mailEnabled" BOOLEAN NOT NULL DEFAULT false,
    "mailFromName" TEXT,
    "mailFromEmail" TEXT,
    "auditRetentionMonths" INTEGER NOT NULL DEFAULT 24,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppSettings_pkey" PRIMARY KEY ("id")
);

import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb, seedPermissions } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec, makeProduct, makeWarehouse } from "../helpers/fixtures";
import { applyMovement, StockError } from "@/modules/warehouses/service";
import {
  BankError,
  createAccount,
  postTransaction,
} from "@/modules/banking/service";
import {
  DEFAULT_SETTINGS,
  getSettings,
  updateSettings,
} from "@/modules/settings/service";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// AppSettings as POLICY (spec §4.2). Before Phase 2 "you cannot go negative"
// and "you cannot overdraw" were literals in service code. The point of these
// tests is not that the flags are stored — it's that flipping one actually
// changes what the guard does, in both directions. A settings screen whose
// switches are decorative is worse than no settings screen.
// ---------------------------------------------------------------------------

/** The form-shaped input updateSettings takes: everything is a form string. */
const input = (over: Partial<Parameters<typeof updateSettings>[0]> = {}) => ({
  fiscalYearStartMonth: 1,
  timezone: "Africa/Tripoli",
  weekStartDay: 0,
  statementLayout: "COMBINED" as const,
  defaultTaxRate: "0",
  defaultBulkMarginPct: "0",
  defaultRetailMarginPct: "0",
  invoiceFooterAr: undefined,
  invoiceFooterEn: undefined,
  showTaxColumn: true,
  documentPaperSize: "A4" as const,
  allowNegativeStock: false,
  allowOverdraft: false,
  lowStockAlertEnabled: true,
  overdueInvoiceAlertDays: 1,
  defaultPaymentTermsDays: 30,
  loanDueAlertDays: 3,
  useCompanyBranding: false,
  defaultLocale: "ar" as const,
  defaultTheme: "light" as const,
  defaultCalendar: "gregorian" as const,
  documentCalendar: "gregorian" as const,
  auditRetentionMonths: 24,
  ...over,
});

const account = {
  name: "صندوق",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
};

describe("application settings", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  describe("getSettings", () => {
    // The app must not crash — or silently change behaviour — because the seed
    // hasn't run. resetDb leaves no AppSettings row, so this is the real path.
    it("returns the declared defaults when the row doesn't exist", async () => {
      expect(await prisma.appSettings.findUnique({ where: { id: "app" } })).toBeNull();
      expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
    });

    it("carries no permission check — a viewer with nothing can still read policy", async () => {
      await seedPermissions();
      await asUser([]);
      await expect(getSettings()).resolves.toMatchObject({
        allowNegativeStock: false,
      });
    });
  });

  describe("updateSettings", () => {
    it("upserts the singleton and writes one settings.update audit row", async () => {
      await updateSettings(input({ allowNegativeStock: true, defaultPaymentTermsDays: 45 }));

      const row = await prisma.appSettings.findUniqueOrThrow({ where: { id: "app" } });
      expect(row.allowNegativeStock).toBe(true);
      expect(row.defaultPaymentTermsDays).toBe(45);

      const audit = await prisma.auditLog.findMany({ where: { action: "settings.update" } });
      expect(audit).toHaveLength(1);
      expect(audit[0].result).toBe("OK");
      expect(audit[0].entityId).toBe("app");
    });

    it("requires settings:manage", async () => {
      await seedPermissions();
      await asUser(["settings:read"]);
      await expect(updateSettings(input())).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  // --- the two flags that actually drive a guard ----------------------------

  describe("allowNegativeStock", () => {
    async function moveBy(quantity: number) {
      const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
      await prisma.$transaction((tx) =>
        applyMovement(tx, {
          productId: product.id,
          warehouseId: warehouse.id,
          type: "INITIAL",
          qtyDelta: dec(5),
        }),
      );
      return prisma.$transaction((tx) =>
        applyMovement(tx, {
          productId: product.id,
          warehouseId: warehouse.id,
          type: "ADJUSTMENT",
          qtyDelta: dec(quantity),
        }),
      );
    }

    it("off (the default): a movement below zero is rejected", async () => {
      await expect(moveBy(-8)).rejects.toBeInstanceOf(StockError);
    });

    it("on: the same movement is recorded, and the shortfall shows as a negative balance", async () => {
      await updateSettings(input({ allowNegativeStock: true }));

      const movement = await moveBy(-8);
      expect(movement.qtyAfter.equals(dec(-3))).toBe(true);

      const level = await prisma.stockLevel.findUniqueOrThrow({
        where: {
          productId_warehouseId: {
            productId: movement.productId,
            warehouseId: movement.warehouseId,
          },
        },
      });
      expect(level.quantity.equals(dec(-3))).toBe(true);
    });
  });

  describe("allowOverdraft", () => {
    async function withdraw(amount: number) {
      const created = await createAccount({ ...account, openingBalance: "100" });
      await prisma.$transaction((tx) =>
        postTransaction(tx, {
          accountId: created.id,
          type: "ADJUSTMENT",
          amountDelta: dec(-amount),
        }),
      );
      return created.id;
    }

    it("off (the default): a payment below the floor is rejected", async () => {
      await expect(withdraw(250)).rejects.toBeInstanceOf(BankError);
    });

    it("on: the same payment posts and the balance goes negative", async () => {
      await updateSettings(input({ allowOverdraft: true }));

      const id = await withdraw(250);
      const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id } });
      expect(row.balance.equals(dec(-150))).toBe(true);
    });
  });
});

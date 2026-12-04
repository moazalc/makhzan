import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";

// ---------------------------------------------------------------------------
// Minimal row builders for arranging test state.
//
// These write with Prisma directly, on purpose: they are the "given" of a test,
// not the thing under test. Going through the service layer to arrange state
// would mean every test also depends on the permissions and validation of
// unrelated modules, and a failure in setup would look like a failure of the
// invariant. The service layer is exercised in the "when".
// ---------------------------------------------------------------------------

let counter = 0;
const seq = () => String(++counter).padStart(4, "0");

export const dec = (value: string | number) => new Prisma.Decimal(value);

export function makeProduct(overrides: Partial<Prisma.ProductCreateInput> = {}) {
  const n = seq();
  return prisma.product.create({
    data: {
      ref: `P${n}`,
      label: `منتج ${n}`,
      labelEn: `Product ${n}`,
      currency: "LYD",
      ...overrides,
    },
  });
}

export function makeBankAccount(overrides: Partial<Prisma.BankAccountCreateInput> = {}) {
  const n = seq();
  return prisma.bankAccount.create({
    data: {
      ref: `A${n}`,
      name: `حساب ${n}`,
      nameEn: `Account ${n}`,
      currency: "LYD",
      ...overrides,
    },
  });
}

export function makeExpenseCategory(overrides: Partial<Prisma.ExpenseCategoryCreateInput> = {}) {
  const n = seq();
  return prisma.expenseCategory.create({
    data: {
      name: `فئة ${n}`,
      nameEn: `Category ${n}`,
      ...overrides,
    },
  });
}

export function makeWarehouse(overrides: Partial<Prisma.WarehouseCreateInput> = {}) {
  const n = seq();
  return prisma.warehouse.create({
    data: {
      ref: `W${n}`,
      name: `مخزن ${n}`,
      nameEn: `Warehouse ${n}`,
      ...overrides,
    },
  });
}

export function makeThirdParty(overrides: Partial<Prisma.ThirdPartyCreateInput> = {}) {
  const n = seq();
  return prisma.thirdParty.create({
    data: {
      code: `C${n}`,
      name: `جهة ${n}`,
      kind: "COMPANY",
      isCustomer: true,
      isVendor: true,
      ...overrides,
    },
  });
}

export function makeEmployee(overrides: Partial<Prisma.EmployeeCreateInput> = {}) {
  const n = seq();
  return prisma.employee.create({
    data: { ref: `EM${n}`, name: `موظف ${n}`, baseSalary: dec(2000), ...overrides },
  });
}

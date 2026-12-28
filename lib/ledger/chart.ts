// The chart of accounts: the fixed (system) accounts. Accounts that follow a
// source row — one cash account per bank account, one expense account per
// expense category — are generated in accounts.ts inside the ranges below.
//
// Pure data, no database. Codes are strings in the table but compared as
// numbers wherever a range is involved.

export const SYSTEM_ACCOUNTS = {
  receivables: { code: "1200", type: "ASSET", isControl: true, name: "ذمم العملاء", nameEn: "Receivables" },
  stock: { code: "1300", type: "ASSET", isControl: true, name: "المخزون", nameEn: "Stock" },
  goodsInTransit: { code: "1310", type: "ASSET", isControl: true, name: "بضاعة في الطريق", nameEn: "Goods in transit" },
  salaryAdvances: { code: "1400", type: "ASSET", isControl: true, name: "سلف الموظفين", nameEn: "Salary advances" },
  loansGiven: { code: "1410", type: "ASSET", isControl: true, name: "قروض ممنوحة", nameEn: "Loans given" },
  payables: { code: "2100", type: "LIABILITY", isControl: true, name: "ذمم الموردين", nameEn: "Payables" },
  landedCostsToPay: { code: "2110", type: "LIABILITY", isControl: true, name: "تكاليف شحن مستحقة", nameEn: "Landed costs to pay" },
  expensesToPay: { code: "2120", type: "LIABILITY", isControl: true, name: "مصروفات مستحقة", nameEn: "Expenses to pay" },
  salariesToPay: { code: "2130", type: "LIABILITY", isControl: true, name: "رواتب مستحقة", nameEn: "Salaries to pay" },
  customerCredit: { code: "2200", type: "LIABILITY", isControl: true, name: "أرصدة العملاء الدائنة", nameEn: "Customer credit" },
  tax: { code: "2400", type: "LIABILITY", isControl: false, name: "الضرائب", nameEn: "Tax" },
  loansTaken: { code: "2300", type: "LIABILITY", isControl: true, name: "قروض مستلمة", nameEn: "Loans taken" },
  ownerCapital: { code: "3100", type: "EQUITY", isControl: false, name: "رأس مال المالك", nameEn: "Owner's capital" },
  ownerDrawings: { code: "3200", type: "EQUITY", isControl: false, name: "مسحوبات المالك", nameEn: "Owner's drawings" },
  openingBalances: { code: "3900", type: "EQUITY", isControl: false, name: "أرصدة افتتاحية", nameEn: "Opening balances" },
  sales: { code: "4100", type: "INCOME", isControl: false, name: "المبيعات", nameEn: "Sales" },
  salesReturns: { code: "4200", type: "INCOME", isControl: false, name: "مردودات المبيعات", nameEn: "Sales returns" },
  salesDiscounts: { code: "4300", type: "INCOME", isControl: false, name: "خصومات المبيعات", nameEn: "Sales discounts" },
  bankRateDifference: { code: "4800", type: "INCOME", isControl: false, name: "فرق سعر المصرف (قديم)", nameEn: "Bank rate difference (old)" },
  realisedFx: { code: "4810", type: "INCOME", isControl: false, name: "فرق صرف العملات", nameEn: "Exchange gain/loss" },
  unrealisedFx: { code: "4820", type: "INCOME", isControl: false, name: "فرق صرف غير محقق (قديم)", nameEn: "Unrealised exchange gain/loss (old)" },
  rounding: { code: "4990", type: "INCOME", isControl: false, name: "فروق التقريب", nameEn: "Rounding" },
  cogs: { code: "5100", type: "EXPENSE", isControl: false, name: "تكلفة البضاعة المباعة", nameEn: "Cost of goods sold" },
  stockDifferences: { code: "5200", type: "EXPENSE", isControl: false, name: "فروقات المخزون", nameEn: "Stock differences" },
  cashDifferences: { code: "5210", type: "EXPENSE", isControl: false, name: "فروقات الصندوق", nameEn: "Cash differences" },
  debtAdjustments: { code: "5220", type: "EXPENSE", isControl: false, name: "تسويات الديون", nameEn: "Debt adjustments" },
  salaries: { code: "6000", type: "EXPENSE", isControl: false, name: "الرواتب", nameEn: "Salaries" },
} as const;

export type SystemAccountKey = keyof typeof SYSTEM_ACCOUNTS;

export const SYSTEM_ACCOUNT_KEYS = Object.keys(SYSTEM_ACCOUNTS) as SystemAccountKey[];

/** Generated cash accounts, one per bank account: 1101..1199. */
export const CASH_CODE_RANGE = [1101, 1199] as const;
/** Generated expense accounts, one per expense category: 6101..6999. */
export const EXPENSE_CODE_RANGE = [6101, 6999] as const;

/**
 * Accounts users add themselves, one range per type. None overlaps a system
 * code or a generated cash or expense code; the account's systemKey is
 * `user:{code}`. A new system account must pick a code outside these ranges.
 */
export const USER_CODE_RANGES = {
  ASSET: [1500, 1999],
  LIABILITY: [2500, 2999],
  EQUITY: [3300, 3899],
  INCOME: [4400, 4799],
  EXPENSE: [7000, 7999],
} as const satisfies Record<"ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE", readonly [number, number]>;

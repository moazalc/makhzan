import "server-only";
import {
  listAccounts,
  getAccount,
  isAccountCurrencyLocked,
  listAccountOptions,
  listForeignWorth,
  listCounterpartyOptions,
  listTransactions,
  listAccountCounterparties,
  listSourceTransactions,
  listPartyCashMovements,
  listTransfers,
  getTransfer,
  listExpenseCategories,
  listExpenses,
  getExpense,
  listEmployees,
  getEmployee,
  listEmployeeOptions,
  listUnlinkedUserOptions,
  listAdvances,
  listPayslips,
  getPayslip,
  getEmployeeAdvanceTotal,
  listLoans,
  getLoan,
  listCreditBalances,
  listAccountCreditSettlements,
  type ListAccountsParams,
  type ExpenseView,
  accountFlowsThisMonth,
  getExpenseSummary,
  type ListEmployeesParams,
  getCashFlowThisMonth,
  listAccountsBelowThreshold,
  sumCashByCurrency,
  sumCreditByCurrency,
  getVoucherForPrint,
  getPayslipForPrint,
} from "./service";
import {
  listPartySettlements,
  getPartySettlement,
  getSettlementEntries,
  type ListSettlementsParams,
} from "./settlements";
import type { ListParams } from "@/lib/list-params";
import type {
  CreditDirection,
  Currency,
} from "@/lib/generated/prisma/client";

// Read functions for Server Components — thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export function getAccounts(params: ListAccountsParams) {
  return listAccounts(params);
}

/** Each account's money in and out this month, and when it last moved. */
export function getAccountFlows(accountIds: string[]) {
  return accountFlowsThisMonth(accountIds);
}

export function getAccountById(id: string) {
  return getAccount(id);
}

export function getAccountCurrencyLocked(id: string) {
  return isAccountCurrencyLocked(id);
}

export function getAccountOptions() {
  return listAccountOptions();
}

export function getForeignWorth() {
  return listForeignWorth();
}

export function getCounterpartyOptions() {
  return listCounterpartyOptions();
}

export function getTransactions(params: Parameters<typeof listTransactions>[0]) {
  return listTransactions(params);
}

export function getAccountCounterparties(accountId: string) {
  return listAccountCounterparties(accountId);
}

export function getTransfers(
  params: ListParams & { dateFrom?: Date; dateTo?: Date },
) {
  return listTransfers(params);
}

export function getTransferById(id: string) {
  return getTransfer(id);
}

export function getSourceTransactions(sourceType: string, sourceId: string) {
  return listSourceTransactions(sourceType, sourceId);
}

export function getExpenseCategories() {
  return listExpenseCategories();
}

export function getExpenses(
  params: ListParams & {
    categoryId?: string;
    status?: ("UNPAID" | "PARTIAL" | "PAID")[];
    dateFrom?: Date;
    dateTo?: Date;
    view?: ExpenseView;
  },
) {
  return listExpenses(params);
}

/** Chip counts, spent this month, still to pay — the expense list's headline. */
export function getExpenseTotals() {
  return getExpenseSummary();
}

export function getExpenseById(id: string) {
  return getExpense(id);
}

export function getEmployees(params: ListEmployeesParams) {
  return listEmployees(params);
}

export function getEmployeeById(id: string) {
  return getEmployee(id);
}

export function getEmployeeOptions() {
  return listEmployeeOptions();
}

export function getUnlinkedUserOptions(currentUserId?: string | null) {
  return listUnlinkedUserOptions(currentUserId);
}

export function getAdvances(params: ListParams & { employeeId?: string }) {
  return listAdvances(params);
}

export function getPayslips(
  params: ListParams & { employeeId?: string; status?: "UNPAID" | "PARTIAL" | "PAID" },
) {
  return listPayslips(params);
}

export function getPayslipById(id: string) {
  return getPayslip(id);
}

export function getAdvanceTotal(employeeId: string) {
  return getEmployeeAdvanceTotal(employeeId);
}

export function getLoans(
  params: ListParams & {
    direction?: CreditDirection;
    status?: ("OPEN" | "SETTLED" | "REVERSED")[];
    dateFrom?: Date;
    dateTo?: Date;
  },
) {
  return listLoans(params);
}

export function getLoanById(id: string) {
  return getLoan(id);
}

export function getCreditBalances(
  params: ListParams & {
    counterpartyId?: string;
    direction?: CreditDirection[];
    currency?: Currency[];
    outstanding?: boolean;
  },
) {
  return listCreditBalances(params);
}

export function getAccountCreditSettlements(
  params: ListParams & { accountId: string },
) {
  return listAccountCreditSettlements(params);
}

// Dashboard aggregates.
export function getCashPositionByCurrency() {
  return sumCashByCurrency();
}

export function getCreditPositionByCurrency() {
  return sumCreditByCurrency();
}

/** Dashboard: tills that have fallen to or below their alert threshold. */
export function getAccountsBelowThreshold(take?: number) {
  return listAccountsBelowThreshold(take);
}

/** Dashboard: month-to-date cash in/out, in base currency (a FLOW, not a position). */
export function getCashFlowMonthToDate() {
  return getCashFlowThisMonth();
}

// Settlements between third parties (حوالة / مقاصة).
export function getPartySettlements(params: ListSettlementsParams) {
  return listPartySettlements(params);
}

export function getPartySettlementById(id: string) {
  return getPartySettlement(id);
}

/** The two آجل rows a settlement wrote, for its detail page. */
export function getPartySettlementEntries(settlementId: string) {
  return getSettlementEntries(settlementId);
}

/** One ledger row as a printable cash voucher (سند قبض / سند صرف). */
export function getPrintableVoucher(id: string) {
  return getVoucherForPrint(id);
}

/** The payslip an employee is handed (قسيمة راتب). */
export function getPrintablePayslip(id: string) {
  return getPayslipForPrint(id);
}

/** Party page: this party's latest cash movements (timeline, last payment). */
export function getPartyCashMovements(partyId: string, take?: number) {
  return listPartyCashMovements(partyId, take);
}

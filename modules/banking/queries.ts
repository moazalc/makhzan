import "server-only";
import {
  listAccounts,
  getAccount,
  listAccountOptions,
  listCounterpartyOptions,
  listTransactions,
  listTransfers,
  listExpenseCategories,
  listExpenses,
  listSalaries,
  listLoans,
  getLoan,
  listCreditBalances,
  type ListAccountsParams,
} from "./service";
import type { ListParams } from "@/lib/list-params";
import type { AccountTxnType, CreditDirection } from "@/lib/generated/prisma/client";

// Read functions for Server Components — thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export function getAccounts(params: ListAccountsParams) {
  return listAccounts(params);
}

export function getAccountById(id: string) {
  return getAccount(id);
}

export function getAccountOptions() {
  return listAccountOptions();
}

export function getCounterpartyOptions() {
  return listCounterpartyOptions();
}

export function getTransactions(
  params: ListParams & { accountId?: string; type?: AccountTxnType },
) {
  return listTransactions(params);
}

export function getTransfers(params: ListParams) {
  return listTransfers(params);
}

export function getExpenseCategories() {
  return listExpenseCategories();
}

export function getExpenses(params: ListParams & { categoryId?: string }) {
  return listExpenses(params);
}

export function getSalaries(params: ListParams) {
  return listSalaries(params);
}

export function getLoans(
  params: ListParams & { direction?: CreditDirection; status?: "OPEN" | "SETTLED" },
) {
  return listLoans(params);
}

export function getLoanById(id: string) {
  return getLoan(id);
}

export function getCreditBalances(
  params: ListParams & { counterpartyId?: string; direction?: CreditDirection },
) {
  return listCreditBalances(params);
}

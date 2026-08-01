import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import {
  getExpenseById,
  getExpenseCategories,
  getAccountOptions,
  getDailyRates,
  getSourceTransactions,
} from "@/modules/banking/queries";
import { ExpenseDialog } from "@/modules/banking/components/expense-dialog";
import { PayExpenseDialog } from "@/modules/banking/components/pay-expense-dialog";
import { ExpenseDeleteButton } from "@/modules/banking/components/expense-delete-button";
import { LedgerHistory } from "@/modules/banking/components/ledger-history";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { payableTone } from "@/modules/invoices/status-tone";
import { guardPage } from "@/lib/rbac/guard";

export default async function ExpenseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("expenses:manage");
  const { id } = await params;
  const { error } = await searchParams;
  const expense = await getExpenseById(id);
  if (!expense) notFound();

  const user = await getCurrentUser();
  const canManage = can(user, "expenses:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.banking.expense;

  const remaining = expense.amount.minus(expense.paidAmount);
  const isUnpaid = expense.status === "UNPAID";
  const isSettled = expense.status === "PAID";

  // Edit and pay both offer every active account — a payment may settle the
  // expense from a different-currency account via a manual rate (see payExpense).
  const [categories, allAccounts, dailyRates] = canManage
    ? await Promise.all([getExpenseCategories(), getAccountOptions(), getDailyRates()])
    : [[], [], {}];

  const ledger = await getSourceTransactions("EXPENSE", expense.id);

  const errorMsg = error
    ? (dict.banking.errors as Record<string, string>)[error as string] ?? (error as string)
    : undefined;

  return (
    <div className="space-y-6">
      <Link
        href="/banking/expenses"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {dict.banking.actions.back}
      </Link>

      {errorMsg && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMsg}
        </p>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {locale === "ar" ? expense.category.name : expense.category.nameEn ?? expense.category.name}
            </h1>
            <StatusBadge {...payableTone(expense.status)} label={t.status[expense.status]} />
          </div>
          <p className="font-mono text-xs text-muted-foreground">{expense.ref}</p>
        </div>

        {canManage && (
          <div className="flex items-center gap-2">
            {isUnpaid && (
              <ExpenseDialog
                categories={categories}
                accounts={allAccounts}
                expense={{
                  id: expense.id,
                  categoryId: expense.categoryId,
                  accountId: expense.accountId ?? "",
                  amount: expense.amount.toString(),
                  date: expense.date.toISOString().slice(0, 10),
                  note: expense.note ?? "",
                }}
              />
            )}
            {!isSettled && (
              <PayExpenseDialog
                expenseId={expense.id}
                accountId={expense.accountId}
                expenseCurrency={expense.currency}
                remaining={remaining.toString()}
                accounts={allAccounts}
                dailyRates={dailyRates}
              />
            )}
            {isUnpaid && <ExpenseDeleteButton expenseId={expense.id} />}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        <Stat label={t.amount} value={formatMoney(expense.amount, expense.currency, locale)} />
        <Stat label={t.paidLabel} value={formatMoney(expense.paidAmount, expense.currency, locale)} />
        <Stat label={t.remainingLabel} value={formatMoney(remaining, expense.currency, locale)} />
        {expense.account && <Stat label={t.account} value={expense.account.name} />}
      </div>

      {expense.note && <p className="text-sm text-muted-foreground">{expense.note}</p>}

      <LedgerHistory rows={ledger} locale={locale} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

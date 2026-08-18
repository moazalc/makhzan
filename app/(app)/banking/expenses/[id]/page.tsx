import { notFound } from "next/navigation";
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
import { ErrorBanner } from "@/components/ui/error-banner";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { payableTone } from "@/modules/invoices/status-tone";
import { guardPage } from "@/lib/rbac/guard";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";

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

  // Categories carry both names; the Arabic one is the record's primary label.
  const categoryName =
    locale === "ar"
      ? expense.category.name
      : (expense.category.nameEn ?? expense.category.name);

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
    <Page>
      <ErrorBanner>{errorMsg}</ErrorBanner>

      <PageHeader
        title={categoryName}
        breadcrumbs={[{ label: categoryName }]}
        badge={
          <StatusBadge {...payableTone(expense.status)} label={t.status[expense.status]} />
        }
        meta={<PageRef>{expense.ref}</PageRef>}
        actions={
          canManage ? (
            <>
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
            </>
          ) : undefined
        }
      />

      {/* One expense, one currency — amount/paid/remaining are commensurable. */}
      <SummaryStrip>
        <SummaryItem
          label={t.amount}
          value={formatMoney(expense.amount, expense.currency, locale)}
        />
        <SummaryItem
          label={t.paidLabel}
          value={formatMoney(expense.paidAmount, expense.currency, locale)}
          tone="success"
        />
        <SummaryItem
          label={t.remainingLabel}
          value={formatMoney(remaining, expense.currency, locale)}
          tone={isSettled ? "muted" : "warning"}
        />
        {expense.account && (
          <SummaryItem label={t.account} value={expense.account.name} tone="muted" />
        )}
      </SummaryStrip>

      {expense.note && <p className="text-sm text-muted-foreground">{expense.note}</p>}

      {/* The receipt. An expenses module without one is the gap every
          accountant complains about. Renders itself away without
          `expenses:manage`. */}
      <AttachmentsCard
        entityType="Expense"
        entityId={expense.id}
        revalidate={`/banking/expenses/${expense.id}`}
      />

      <LedgerHistory rows={ledger} locale={locale} />
    </Page>
  );
}

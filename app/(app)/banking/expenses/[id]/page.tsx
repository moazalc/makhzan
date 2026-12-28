import { worthAtDocument } from "@/lib/main-money";
import { getCellContext } from "@/components/data-table/context";
import { MoneyPair } from "@/components/ui/money-pair";
import { notFound } from "next/navigation";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getExpenseById,
  getExpenseCategories,
  getAccountOptions,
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
import {
  Page,
  PageHeader,
  PageRef,
  PageTab,
  PageTabs,
} from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { payableTone } from "@/modules/invoices/status-tone";
import { guardPage } from "@/lib/rbac/guard";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";
import { getAttachmentsTab } from "@/modules/attachments/tab";

export default async function ExpenseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("expenses:manage");
  const { id } = await params;
  const sp = await searchParams;
  const { error } = sp;
  const expense = await getExpenseById(id);
  if (!expense) notFound();

  const user = await getCurrentUser();
  const canManage = can(user, "expenses:manage");

  const ctx = await getCellContext();
  const { locale } = ctx;

  const dict = await getDictionary(locale);
  const t = dict.banking.expense;

  // Categories carry both names; the Arabic one is the record's primary label.
  const categoryName =
    locale === "ar"
      ? expense.category.name
      : (expense.category.nameEn ?? expense.category.name);

  const remaining = expense.amount.minus(expense.paidAmount);
  // At the rates of the day it was recorded, so the three figures add up.
  const pair = (v: typeof remaining) => (
    <MoneyPair amount={v} currency={expense.currency} main={worthAtDocument(v, expense)} ctx={ctx} />
  );
  const isUnpaid = expense.status === "UNPAID";
  const isSettled = expense.status === "PAID";

  // Edit and pay both offer every active account — a payment may settle the
  // expense from a different-currency account via a manual rate (see payExpense).
  const [categories, allAccounts] = canManage
    ? await Promise.all([getExpenseCategories(), getAccountOptions()])
    : [[], []];

  const docs = await getAttachmentsTab("Expense", expense.id);
  const tab = sp.tab === "documents" && docs.show ? "documents" : "details";

  // Only fetched for the tab that shows it, the same way the third-party
  // statement gates its own query.
  const ledger =
    tab === "details" ? await getSourceTransactions("EXPENSE", expense.id) : [];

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
                  rate: expense.usdRate
                    ? expense.exchangeRate.div(expense.usdRate).toSignificantDigits(10).toString()
                    : "",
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
          value={pair(expense.amount)}
        />
        <SummaryItem
          label={t.paidLabel}
          value={pair(expense.paidAmount)}
          tone="success"
        />
        <SummaryItem
          label={t.remainingLabel}
          value={pair(remaining)}
          tone={isSettled ? "muted" : "warning"}
        />
        {expense.account && (
          <SummaryItem label={t.account} value={expense.account.name} tone="muted" />
        )}
      </SummaryStrip>

      {docs.show && (
        <PageTabs>
          <PageTab
            href={`/banking/expenses/${expense.id}`}
            active={tab === "details"}
          >
            {dict.common.tabs.details}
          </PageTab>
          <PageTab
            href={`/banking/expenses/${expense.id}?tab=documents`}
            active={tab === "documents"}
            count={docs.count}
          >
            {dict.common.tabs.documents}
          </PageTab>
        </PageTabs>
      )}

      {/* The note and the ledger are the same class of thing — body content
          answering "what moved" under the strip's "how much" — so they share
          the default tab rather than the ledger getting one of its own. Pull it
          out and the details tab would hold nothing but an often-empty note. */}
      {tab === "details" && (
        <>
          {expense.note && (
            <p className="text-sm text-muted-foreground">{expense.note}</p>
          )}
          <LedgerHistory rows={ledger} ctx={ctx} />
        </>
      )}

      {/* The receipt. An expenses module without one is the gap every
          accountant complains about. Renders itself away without
          `expenses:manage`. */}
      {tab === "documents" && (
        <AttachmentsCard
          entityType="Expense"
          entityId={expense.id}
          revalidate={`/banking/expenses/${expense.id}`}
          chrome="bare"
        />
      )}
    </Page>
  );
}

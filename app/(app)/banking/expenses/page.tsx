import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { ViewChips, viewHref } from "@/components/data-table/view-chips";
import { formatMoney } from "@/lib/format";
import {
  getExpenseTotals,
  getExpenses,
  getExpenseCategories,
  getAccountOptions,
} from "@/modules/banking/queries";
import { EXPENSE_SORTABLE, EXPENSE_VIEWS, type ExpenseView } from "@/modules/banking/service";
import { expenseColumns } from "@/modules/banking/expense-columns";
import { expenseFilters } from "@/modules/banking/filters";
import { ExpenseDialog } from "@/modules/banking/components/expense-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { guardPage } from "@/lib/rbac/guard";

// ---------------------------------------------------------------------------
// Misc. expenses (2026-09-22 redesign): what has gone out this month and what
// is still to pay, per currency, above the list; chips for the unpaid ones.
// ---------------------------------------------------------------------------

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("expenses:manage");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: EXPENSE_SORTABLE,
    defaultSort: { field: "date", dir: "desc" },
  });

  const rawView = typeof raw.view === "string" ? raw.view : null;
  const view = EXPENSE_VIEWS.includes(rawView as ExpenseView) ? (rawView as ExpenseView) : null;

  const user = await getCurrentUser();
  const canManage = can(user, "expenses:manage");

  // Categories drive both the filter chip options and the create dialog, so
  // they're loaded for every reader (not just managers).
  const categories = await getExpenseCategories();
  const filterDefs = expenseFilters(categories);
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);

  const [{ rows, total }, accounts, totals] = await Promise.all([
    getExpenses({
      ...params,
      categoryId: filters.categoryId.values[0],
      status: selectedValues<"UNPAID" | "PARTIAL" | "PAID">(filters.status),
      dateFrom: from,
      dateTo: to,
      view: view ?? undefined,
    }),
    canManage ? getAccountOptions() : Promise.resolve([]),
    getExpenseTotals(),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.expense;
  const path = "/banking/expenses";
  const chips = [
    { key: "all", label: t.views.all, href: viewHref(path, raw, null), active: view === null },
    ...EXPENSE_VIEWS.map((v) => ({
      key: v,
      label: t.views[v],
      href: viewHref(path, raw, v),
      active: view === v,
      count: totals.counts[v],
      alert: v === "unpaid",
    })),
  ];

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={
          canManage ? (
            <ExpenseDialog categories={categories} accounts={accounts} />
          ) : undefined
        }
      />

      <SummaryStrip>
        {totals.spentThisMonth.length === 0 ? (
          <SummaryItem label={t.spentThisMonth} value="—" tone="muted" />
        ) : (
          totals.spentThisMonth.map((r) => (
            <SummaryItem
              key={`spent-${r.currency}`}
              label={t.spentThisMonth}
              value={formatMoney(r.total, r.currency, locale)}
            />
          ))
        )}
        {totals.toPay.length === 0 ? (
          <SummaryItem label={t.toPay} value={t.nothingToPay} tone="success" />
        ) : (
          totals.toPay.map((r) => (
            <SummaryItem
              key={`pay-${r.currency}`}
              label={t.toPay}
              value={formatMoney(r.total, r.currency, locale)}
              tone="warning"
            />
          ))
        )}
      </SummaryStrip>
      <ViewChips chips={chips} />
      <DataTable
        columns={expenseColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/banking/expenses/${row.id}`}
        filters={filterDefs}
        export={{ resource: "expenses" }}
      />
    </Page>
  );
}

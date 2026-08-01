import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import {
  getExpenses,
  getExpenseCategories,
  getAccountOptions,
} from "@/modules/banking/queries";
import { EXPENSE_SORTABLE } from "@/modules/banking/service";
import { expenseColumns } from "@/modules/banking/expense-columns";
import { expenseFilters } from "@/modules/banking/filters";
import { ExpenseDialog } from "@/modules/banking/components/expense-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { guardPage } from "@/lib/rbac/guard";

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

  const user = await getCurrentUser();
  const canManage = can(user, "expenses:manage");

  // Categories drive both the filter chip options and the create dialog, so
  // they're loaded for every reader (not just managers).
  const categories = await getExpenseCategories();
  const filterDefs = expenseFilters(categories);
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);

  const [{ rows, total }, accounts] = await Promise.all([
    getExpenses({
      ...params,
      categoryId: filters.categoryId.values[0],
      status: selectedValues<"UNPAID" | "PARTIAL" | "PAID">(filters.status),
      dateFrom: from,
      dateTo: to,
    }),
    canManage ? getAccountOptions() : Promise.resolve([]),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.expense;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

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
        toolbar={
          canManage ? (
            <ExpenseDialog categories={categories} accounts={accounts} />
          ) : undefined
        }
      />
    </div>
  );
}

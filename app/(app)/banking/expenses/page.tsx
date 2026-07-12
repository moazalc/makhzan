import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { DataTable } from "@/components/data-table/data-table";
import {
  getExpenses,
  getExpenseCategories,
  getCounterpartyOptions,
  getAccountOptions,
} from "@/modules/banking/queries";
import { EXPENSE_SORTABLE } from "@/modules/banking/service";
import { expenseColumns } from "@/modules/banking/expense-columns";
import { ExpenseDialog } from "@/modules/banking/components/expense-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: EXPENSE_SORTABLE,
    defaultSort: { field: "date", dir: "desc" },
  });

  const user = await getCurrentUser();
  const canManage = can(user, "expenses:manage");

  const [{ rows, total }, categories, vendors, accounts] = await Promise.all([
    getExpenses(params),
    canManage ? getExpenseCategories() : Promise.resolve([]),
    canManage ? getCounterpartyOptions() : Promise.resolve([]),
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
        toolbar={
          canManage ? (
            <ExpenseDialog categories={categories} vendors={vendors} accounts={accounts} />
          ) : undefined
        }
      />
    </div>
  );
}

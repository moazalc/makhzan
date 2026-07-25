import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { DataTable } from "@/components/data-table/data-table";
import { getExpenseCategories } from "@/modules/banking/queries";
import { categoryColumns } from "@/modules/banking/category-columns";
import { CategoryDialog } from "@/modules/banking/components/category-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { guardPage } from "@/lib/rbac/guard";

export default async function ExpenseCategoriesPage() {
  await guardPage("expenses:manage");
  const rows = await getExpenseCategories();
  const user = await getCurrentUser();
  const canManage = can(user, "expenses:manage");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.expense.categories;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={categoryColumns}
        rows={rows}
        total={rows.length}
        page={1}
        pageSize={rows.length || 1}
        sort={null}
        searchValue=""
        getRowId={(row) => row.id}
        toolbar={canManage ? <CategoryDialog /> : undefined}
      />
    </div>
  );
}

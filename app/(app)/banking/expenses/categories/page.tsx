import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { StaticTable } from "@/components/data-table/static-table";
import { Page, PageHeader } from "@/components/layout/page";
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
  const dict = await getDictionary(locale);
  const t = dict.banking.expense.categories;

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={
          canManage ? <CategoryDialog /> : undefined
        }
      />

      {/* StaticTable, not DataTable: `getExpenseCategories` returns the whole
          list in one go, so a pager over it would be dead chrome and its search
          box would round-trip to the server for rows already on the page. */}
      <StaticTable
        columns={categoryColumns}
        rows={rows}
        getRowId={(row) => row.id}
        emptyLabel={dict.dataTable.empty}
      />
    </Page>
  );
}

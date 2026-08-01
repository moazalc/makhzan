import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { parseFilters } from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { buttonVariants } from "@/components/ui/button";
import { getEmployees } from "@/modules/banking/queries";
import { EMPLOYEE_SORTABLE, type EmployeeStatusFilter } from "@/modules/banking/service";
import { employeeColumns } from "@/modules/banking/employee-columns";
import { employeeFilters } from "@/modules/banking/filters";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("salaries:manage");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: EMPLOYEE_SORTABLE,
    defaultSort: { field: "name", dir: "asc" },
  });
  const filters = parseFilters(raw, employeeFilters);
  const status: EmployeeStatusFilter =
    filters.status.values[0] === "archived" ? "archived" : "active";

  const user = await getCurrentUser();
  const canManage = can(user, "salaries:manage");

  const { rows, total } = await getEmployees({ ...params, status });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.employee;

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={
          canManage ? (
            <Link
              href="/banking/employees/new"
              className={cn(buttonVariants({ size: "sm" }))}
            >
              <Plus />
              {t.new}
            </Link>
          ) : undefined
        }
      />

      <DataTable
        columns={employeeColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/banking/employees/${row.id}`}
        filters={employeeFilters}
      />
    </Page>
  );
}

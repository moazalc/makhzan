import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { DataTable } from "@/components/data-table/data-table";
import { buttonVariants } from "@/components/ui/button";
import { getEmployees } from "@/modules/banking/queries";
import { EMPLOYEE_SORTABLE, type EmployeeStatusFilter } from "@/modules/banking/service";
import { employeeColumns } from "@/modules/banking/employee-columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: EMPLOYEE_SORTABLE,
    defaultSort: { field: "name", dir: "asc" },
  });
  const status: EmployeeStatusFilter = raw.status === "archived" ? "archived" : "active";

  const user = await getCurrentUser();
  const canManage = can(user, "salaries:manage");

  const { rows, total } = await getEmployees({ ...params, status });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.employee;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
          <p className="text-sm text-muted-foreground">{t.subtitle}</p>
        </div>
        {canManage && (
          <Link href="/banking/employees/new" className={cn(buttonVariants({ size: "sm" }))}>
            <Plus />
            {t.new}
          </Link>
        )}
      </div>

      <div className="flex gap-2 text-sm">
        <Link
          href="/banking/employees"
          className={cn(buttonVariants({ variant: status === "active" ? "secondary" : "ghost", size: "sm" }))}
        >
          {t.all}
        </Link>
        <Link
          href="/banking/employees?status=archived"
          className={cn(buttonVariants({ variant: status === "archived" ? "secondary" : "ghost", size: "sm" }))}
        >
          {t.archived}
        </Link>
      </div>

      <DataTable
        columns={employeeColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
      />
    </div>
  );
}

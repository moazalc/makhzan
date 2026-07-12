import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { DataTable } from "@/components/data-table/data-table";
import { getSalaries, getAccountOptions } from "@/modules/banking/queries";
import { SALARY_SORTABLE } from "@/modules/banking/service";
import { salaryColumns } from "@/modules/banking/salary-columns";
import { SalaryDialog } from "@/modules/banking/components/salary-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";

export default async function SalariesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: SALARY_SORTABLE,
    defaultSort: { field: "date", dir: "desc" },
  });

  const user = await getCurrentUser();
  const canManage = can(user, "salaries:manage");

  const [{ rows, total }, accounts] = await Promise.all([
    getSalaries(params),
    canManage ? getAccountOptions() : Promise.resolve([]),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.salary;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={salaryColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        toolbar={canManage ? <SalaryDialog accounts={accounts} /> : undefined}
      />
    </div>
  );
}

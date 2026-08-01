import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { DataTable } from "@/components/data-table/data-table";
import { getPayslips, getEmployeeOptions } from "@/modules/banking/queries";
import { PAYSLIP_SORTABLE } from "@/modules/banking/service";
import { payslipColumns } from "@/modules/banking/payslip-columns";
import { PayslipDialog } from "@/modules/banking/components/payslip-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { guardPage } from "@/lib/rbac/guard";

export default async function PayslipsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("salaries:manage");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: PAYSLIP_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const user = await getCurrentUser();
  const canManage = can(user, "salaries:manage");

  const [{ rows, total }, employees] = await Promise.all([
    getPayslips(params),
    canManage ? getEmployeeOptions() : Promise.resolve([]),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.payslip;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={payslipColumns()}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/banking/payslips/${row.id}`}
        export={{ resource: "payslips" }}
        toolbar={canManage ? <PayslipDialog employees={employees} /> : undefined}
      />
    </div>
  );
}

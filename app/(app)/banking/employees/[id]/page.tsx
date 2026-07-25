import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { formatMoney } from "@/lib/format";
import {
  getEmployeeById,
  getPayslips,
  getAdvances,
  getAccountOptions,
} from "@/modules/banking/queries";
import {
  PAYSLIP_SORTABLE,
  ADVANCE_SORTABLE,
  type PayslipRow,
  type AdvanceRow,
} from "@/modules/banking/service";
import { payslipColumns } from "@/modules/banking/payslip-columns";
import { advanceColumns } from "@/modules/banking/advance-columns";
import { archiveEmployeeAction, restoreEmployeeAction } from "@/modules/banking/actions";
import { AdvanceDialog } from "@/modules/banking/components/advance-dialog";
import { PayslipDialog } from "@/modules/banking/components/payslip-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/data-table";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function EmployeeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("salaries:manage");
  const { id } = await params;
  const raw = await searchParams;
  const employee = await getEmployeeById(id);
  if (!employee) notFound();

  const tab = raw.tab === "advances" ? "advances" : "payslips";
  const listParams = parseListParams(raw, {
    sortable: tab === "advances" ? ADVANCE_SORTABLE : PAYSLIP_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const user = await getCurrentUser();
  const canManage = can(user, "salaries:manage");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.employee;

  const { rows, total } =
    tab === "advances"
      ? await getAdvances({ ...listParams, employeeId: id })
      : await getPayslips({ ...listParams, employeeId: id });

  const accounts = canManage
    ? (await getAccountOptions()).filter((a) => a.currency === employee.currency)
    : [];

  return (
    <div className="space-y-6">
      <Link
        href="/banking/employees"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.actions.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{employee.name}</h1>
            <Badge variant={employee.status === "ACTIVE" ? "secondary" : "outline"}>
              {employee.status === "ACTIVE" ? t.status.active : t.status.archived}
            </Badge>
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            {employee.ref}
            {employee.user ? ` · ${employee.user.email}` : ""}
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/banking/employees/${employee.id}/edit`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Pencil />
              {t.actions.edit}
            </Link>
            <PayslipDialog employees={[]} employeeId={employee.id} />
            <AdvanceDialog employeeId={employee.id} accounts={accounts} mode="give" />
            {!employee.advanceOutstanding.isZero() && (
              <AdvanceDialog employeeId={employee.id} accounts={accounts} mode="repay" />
            )}
            {employee.status === "ACTIVE" ? (
              <form action={archiveEmployeeAction.bind(null, employee.id)}>
                <Button type="submit" variant="destructive" size="sm">
                  {t.actions.archive}
                </Button>
              </form>
            ) : (
              <form action={restoreEmployeeAction.bind(null, employee.id)}>
                <Button type="submit" variant="outline" size="sm">
                  {t.actions.restore}
                </Button>
              </form>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        <Stat label={t.fields.baseSalary} value={formatMoney(employee.baseSalary, employee.currency, locale)} />
        <Stat label={t.advanceLabel} value={formatMoney(employee.advanceOutstanding, employee.currency, locale)} />
      </div>

      <div>
        <div className="mb-3 flex gap-4 border-b border-foreground/10 text-sm">
          <TabLink id={employee.id} tab="payslips" active={tab === "payslips"}>
            {t.tabs.payslips}
          </TabLink>
          <TabLink id={employee.id} tab="advances" active={tab === "advances"}>
            {t.tabs.advances}
          </TabLink>
        </div>
        {tab === "advances" ? (
          <DataTable
            columns={advanceColumns}
            rows={rows as AdvanceRow[]}
            total={total}
            page={listParams.page}
            pageSize={listParams.pageSize}
            sort={listParams.sort}
            searchValue={listParams.q}
            getRowId={(row) => row.id}
          />
        ) : (
          <DataTable
            columns={payslipColumns({ showEmployee: false })}
            rows={rows as PayslipRow[]}
            total={total}
            page={listParams.page}
            pageSize={listParams.pageSize}
            sort={listParams.sort}
            searchValue={listParams.q}
            getRowId={(row) => row.id}
          />
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function TabLink({
  id,
  tab,
  active,
  children,
}: {
  id: string;
  tab: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={`/banking/employees/${id}?tab=${tab}`}
      className={cn(
        "-mb-px border-b-2 pb-2 font-medium",
        active
          ? "border-primary text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

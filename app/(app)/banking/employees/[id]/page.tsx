import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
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
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmAction } from "@/components/ui/confirm-action";
import {
  Page,
  PageHeader,
  PageRef,
  PageTab,
  PageTabs,
} from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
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
  const dict = await getDictionary(locale);
  const t = dict.banking.employee;
  const archived = employee.status === "ARCHIVED";

  const { rows, total } =
    tab === "advances"
      ? await getAdvances({ ...listParams, employeeId: id })
      : await getPayslips({ ...listParams, employeeId: id });

  const accounts = canManage
    ? (await getAccountOptions()).filter((a) => a.currency === employee.currency)
    : [];

  return (
    <Page>
      <PageHeader
        title={employee.name}
        breadcrumbs={[{ label: employee.name }]}
        badge={
          <StatusBadge
            tone={archived ? "neutral" : "success"}
            label={archived ? t.status.archived : t.status.active}
            strike={archived}
          />
        }
        meta={
          <PageRef>
            {employee.ref}
            {employee.user ? ` · ${employee.user.email}` : ""}
          </PageRef>
        }
        actions={
          canManage ? (
            <>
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
              {!archived ? (
                <ConfirmAction
                  action={archiveEmployeeAction.bind(null, employee.id)}
                  tone="destructive"
                  title={dict.common.archiveTitle}
                  body={dict.common.archiveBody}
                  confirmLabel={t.actions.archive}
                >
                  <Button variant="outline" size="sm">
                    {t.actions.archive}
                  </Button>
                </ConfirmAction>
              ) : (
                <form action={restoreEmployeeAction.bind(null, employee.id)}>
                  <Button type="submit" size="sm">
                    {t.actions.restore}
                  </Button>
                </form>
              )}
            </>
          ) : undefined
        }
      />

      {/* An employee is paid in one currency, so salary and the outstanding
          سلفة share a denomination. */}
      <SummaryStrip>
        <SummaryItem
          label={t.fields.baseSalary}
          value={formatMoney(employee.baseSalary, employee.currency, locale)}
        />
        <SummaryItem
          label={t.advanceLabel}
          value={formatMoney(employee.advanceOutstanding, employee.currency, locale)}
          tone={employee.advanceOutstanding.isZero() ? "muted" : "warning"}
        />
      </SummaryStrip>

      <PageTabs>
        <PageTab
          href={`/banking/employees/${employee.id}?tab=payslips`}
          active={tab === "payslips"}
        >
          {t.tabs.payslips}
        </PageTab>
        <PageTab
          href={`/banking/employees/${employee.id}?tab=advances`}
          active={tab === "advances"}
        >
          {t.tabs.advances}
        </PageTab>
      </PageTabs>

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
    </Page>
  );
}

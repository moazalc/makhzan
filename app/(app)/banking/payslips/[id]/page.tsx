import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import { getPayslipById, getAdvanceTotal, getAccountOptions } from "@/modules/banking/queries";
import { salaryPaymentColumns } from "@/modules/banking/salary-payment-columns";
import { PaySalaryDialog } from "@/modules/banking/components/pay-salary-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { payableTone } from "@/modules/invoices/status-tone";
import { DataTable } from "@/components/data-table/data-table";
import { guardPage } from "@/lib/rbac/guard";


export default async function PayslipDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("salaries:manage");
  const { id } = await params;
  const payslip = await getPayslipById(id);
  if (!payslip) notFound();

  const user = await getCurrentUser();
  const canManage = can(user, "salaries:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.banking.payslip;
  const b = t.breakdown;

  const { currency } = payslip;
  const paid = payslip.paidAmount;
  const deducted = payslip.advanceDeducted;
  const remaining = payslip.grossSalary.minus(paid).minus(deducted);
  const outstanding = payslip.employee.advanceOutstanding;
  const totalAdvances = await getAdvanceTotal(payslip.employeeId);
  const advanceRepaid = totalAdvances.minus(outstanding);

  const accounts = canManage
    ? (await getAccountOptions()).filter((a) => a.currency === currency)
    : [];
  const money = (v: typeof paid) => formatMoney(v, currency, locale);

  return (
    <div className="space-y-6">
      <Link
        href="/banking/payslips"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              <Link href={`/banking/employees/${payslip.employeeId}`} className="hover:underline">
                {payslip.employee.name}
              </Link>
            </h1>
            <StatusBadge {...payableTone(payslip.status)} label={t.status[payslip.status]} />
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            {payslip.ref} · {payslip.period}
          </p>
        </div>

        {canManage && payslip.status !== "PAID" && (
          <PaySalaryDialog
            payslipId={payslip.id}
            remaining={remaining.toString()}
            advanceOutstanding={outstanding.toString()}
            accounts={accounts}
          />
        )}
      </div>

      {/* Salary side */}
      <div className="grid gap-3 rounded-lg ring-1 ring-foreground/10 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={b.gross} value={money(payslip.grossSalary)} strong />
        <Stat label={b.totalPaid} value={money(paid)} />
        <Stat label={b.advanceDeducted} value={money(deducted)} />
        <Stat label={b.remaining} value={money(remaining)} strong />
      </div>

      {/* Advance side */}
      <div className="grid gap-3 rounded-lg ring-1 ring-foreground/10 p-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label={b.totalAdvances} value={money(totalAdvances)} />
        <Stat label={b.advanceRepaid} value={money(advanceRepaid)} />
        <Stat label={b.advanceOutstanding} value={money(outstanding)} strong />
      </div>

      <div>
        <h2 className="mb-3 text-sm font-semibold">{t.payments.title}</h2>
        <DataTable
          columns={salaryPaymentColumns}
          rows={payslip.payments}
          total={payslip.payments.length}
          page={1}
          pageSize={payslip.payments.length || 1}
          sort={null}
          searchValue=""
          getRowId={(row) => row.id}
        />
      </div>
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={strong ? "text-lg font-semibold tabular-nums" : "text-lg tabular-nums"}>{value}</p>
    </div>
  );
}

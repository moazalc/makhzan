import { worthAtDocument, worthInMain } from "@/lib/main-money";
import { getCellContext } from "@/components/data-table/context";
import { MoneyPair } from "@/components/ui/money-pair";
import Link from "next/link";
import { Printer } from "lucide-react";
import { notFound } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getPayslipById, getAdvanceTotal, getAccountOptions } from "@/modules/banking/queries";
import { salaryPaymentColumns } from "@/modules/banking/salary-payment-columns";
import { PaySalaryDialog } from "@/modules/banking/components/pay-salary-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { payableTone } from "@/modules/invoices/status-tone";
import { StaticTable } from "@/components/data-table/static-table";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import {
  DetailGrid,
  DetailRow,
  SectionCard,
  SummaryItem,
  SummaryStrip,
} from "@/components/layout/detail";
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

  const ctx = await getCellContext();
  const { locale } = ctx;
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

  const accounts = canManage ? await getAccountOptions() : [];
  // The slip at its own frozen rates; the advance, still owed, at today's.
  const money = (v: typeof paid) => (
    <MoneyPair amount={v} currency={currency} main={worthAtDocument(v, payslip)} ctx={ctx} />
  );
  const advance = (v: typeof paid) => (
    <MoneyPair amount={v} currency={currency} main={worthInMain(v, ctx.perMain[currency])} ctx={ctx} />
  );

  return (
    <Page>
      <PageHeader
        title={payslip.employee.name}
        breadcrumbs={[{ label: payslip.ref }]}
        badge={
          <StatusBadge {...payableTone(payslip.status)} label={t.status[payslip.status]} />
        }
        meta={
          <PageRef>
            {payslip.ref} · {payslip.period}
          </PageRef>
        }
        actions={
          <>
            {/* New tab, and not gated on `canManage`: handing an employee their
                slip is a read, not a payroll change. */}
            <Link
              href={`/banking/payslips/${payslip.id}/print`}
              target="_blank"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Printer className="size-4" />
              {dict.banking.payslipDoc.action}
            </Link>
            {canManage && payslip.status !== "PAID" && (
              <PaySalaryDialog
                currency={currency}
                payslipId={payslip.id}
                remaining={remaining.toString()}
                advanceOutstanding={outstanding.toString()}
                accounts={accounts}
              />
            )}
          </>
        }
      />

      {/* The salary side is the headline: what is owed and what is left. The
          سلفة side below is context for the deduction, not a second total. */}
      <SummaryStrip>
        <SummaryItem label={b.gross} value={money(payslip.grossSalary)} />
        <SummaryItem label={b.totalPaid} value={money(paid)} tone="success" />
        <SummaryItem label={b.advanceDeducted} value={money(deducted)} tone="muted" />
        <SummaryItem
          label={b.remaining}
          value={money(remaining)}
          tone={remaining.isZero() ? "muted" : "warning"}
        />
      </SummaryStrip>

      <SectionCard title={b.advanceOutstanding}>
        <DetailGrid columns={3}>
          <DetailRow label={b.totalAdvances}>
            <span className="tabular-nums">{advance(totalAdvances)}</span>
          </DetailRow>
          <DetailRow label={b.advanceRepaid}>
            <span className="tabular-nums">{advance(advanceRepaid)}</span>
          </DetailRow>
          <DetailRow label={b.advanceOutstanding}>
            <span className="font-semibold tabular-nums">{advance(outstanding)}</span>
          </DetailRow>
        </DetailGrid>
      </SectionCard>

      <SectionCard title={t.payments.title} contentClassName="px-0">
        {/* StaticTable: these are the payments ON this payslip — a fixed,
            already-loaded sub-list. A search box and pager over them would be
            chrome that cannot do anything. */}
        <StaticTable
          columns={salaryPaymentColumns}
          rows={payslip.payments}
          getRowId={(row) => row.id}
          emptyLabel={dict.dataTable.empty}
        />
      </SectionCard>
    </Page>
  );
}

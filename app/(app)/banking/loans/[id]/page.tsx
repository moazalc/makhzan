import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import { getLoanById, getAccountOptions } from "@/modules/banking/queries";
import { LoanRepayDialog } from "@/modules/banking/components/loan-repay-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";

export default async function LoanDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const loan = await getLoanById(id);
  if (!loan) notFound();

  const user = await getCurrentUser();
  const canManage = can(user, "loans:manage");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.loan;

  // Repayment cash leg must match the loan's currency.
  const accounts = canManage
    ? (await getAccountOptions()).filter((a) => a.currency === loan.currency)
    : [];

  return (
    <div className="space-y-6">
      <Link
        href="/banking/loans"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {loan.counterparty.name}
            </h1>
            <Badge variant={loan.status === "OPEN" ? "secondary" : "outline"}>
              {t.loanStatus[loan.status]}
            </Badge>
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            {loan.ref} · {t.directions[loan.direction]}
          </p>
        </div>

        {canManage && loan.status === "OPEN" && (
          <LoanRepayDialog loanId={loan.id} accounts={accounts} />
        )}
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        <Stat label={t.principal} value={formatMoney(loan.principal, loan.currency, locale)} />
        <Stat
          label={t.outstanding}
          value={formatMoney(loan.outstanding, loan.currency, locale)}
        />
        {loan.account && <Stat label={t.account} value={loan.account.name} />}
      </div>

      {loan.note && <p className="text-sm text-muted-foreground">{loan.note}</p>}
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

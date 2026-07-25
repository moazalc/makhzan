import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import {
  getLoanById,
  getAccountOptions,
  getSourceTransactions,
} from "@/modules/banking/queries";
import { LoanRepayDialog } from "@/modules/banking/components/loan-repay-dialog";
import { LoanReverseButton } from "@/modules/banking/components/loan-reverse-button";
import { LedgerHistory } from "@/modules/banking/components/ledger-history";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { loanTone } from "@/modules/invoices/status-tone";
import { guardPage } from "@/lib/rbac/guard";

export default async function LoanDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("loans:manage");
  const { id } = await params;
  const { error } = await searchParams;
  const loan = await getLoanById(id);
  if (!loan) notFound();

  const user = await getCurrentUser();
  const canManage = can(user, "loans:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.banking.loan;

  // Repayment cash leg must match the loan's currency.
  const accounts = canManage
    ? (await getAccountOptions()).filter((a) => a.currency === loan.currency)
    : [];

  const ledger = await getSourceTransactions("LOAN", loan.id);

  // A mistaken loan can be voided only while OPEN with no repayments yet.
  const canReverse =
    canManage && loan.status === "OPEN" && loan.outstanding.equals(loan.principal);

  const errorMsg = error
    ? (dict.banking.errors as Record<string, string>)[error as string] ?? (error as string)
    : undefined;

  return (
    <div className="space-y-6">
      <Link
        href="/banking/loans"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.back}
      </Link>

      {errorMsg && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMsg}
        </p>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {loan.counterparty.name}
            </h1>
            <StatusBadge {...loanTone(loan.status)} label={t.loanStatus[loan.status]} />
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            {loan.ref} · {t.directions[loan.direction]}
          </p>
        </div>

        {canManage && loan.status === "OPEN" && (
          <div className="flex items-center gap-2">
            <LoanRepayDialog loanId={loan.id} accounts={accounts} />
            {canReverse && <LoanReverseButton loanId={loan.id} />}
          </div>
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

      <LedgerHistory rows={ledger} locale={locale} />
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

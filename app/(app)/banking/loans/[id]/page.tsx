import { worthInMain } from "@/lib/main-money";
import { getCellContext } from "@/components/data-table/context";
import { MoneyPair } from "@/components/ui/money-pair";
import { notFound } from "next/navigation";
import { getDictionary } from "@/lib/i18n/dictionaries";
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
import { ErrorBanner } from "@/components/ui/error-banner";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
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

  const ctx = await getCellContext();
  const { locale } = ctx;

  const dict = await getDictionary(locale);
  const t = dict.banking.loan;

  const accounts = canManage ? await getAccountOptions() : [];

  const ledger = await getSourceTransactions("LOAN", loan.id);

  // A mistaken loan can be voided only while OPEN with no repayments yet.
  const canReverse =
    canManage && loan.status === "OPEN" && loan.outstanding.equals(loan.principal);

  const errorMsg = error
    ? (dict.banking.errors as Record<string, string>)[error as string] ?? (error as string)
    : undefined;

  return (
    <Page>
      <ErrorBanner>{errorMsg}</ErrorBanner>

      <PageHeader
        title={loan.counterparty.name}
        breadcrumbs={[{ label: loan.counterparty.name }]}
        badge={<StatusBadge {...loanTone(loan.status)} label={t.loanStatus[loan.status]} />}
        meta={
          <PageRef>
            {loan.ref} · {t.directions[loan.direction]}
          </PageRef>
        }
        actions={
          canManage && loan.status === "OPEN" ? (
            <>
              <LoanRepayDialog loanId={loan.id} currency={loan.currency} accounts={accounts} />
              {canReverse && <LoanReverseButton loanId={loan.id} />}
            </>
          ) : undefined
        }
      />

      {/* A loan is single-currency; outstanding is a running balance, not a sum
          across denominations. */}
      <SummaryStrip>
        <SummaryItem
          label={t.principal}
          value={<MoneyPair amount={loan.principal} currency={loan.currency} main={loan.principalMain} ctx={ctx} />}
        />
        <SummaryItem
          label={t.outstanding}
          value={
            <MoneyPair
              amount={loan.outstanding}
              currency={loan.currency}
              main={worthInMain(loan.outstanding, ctx.perMain[loan.currency])}
              ctx={ctx}
            />
          }
          tone={loan.status === "OPEN" ? "warning" : "muted"}
        />
        {loan.account && (
          <SummaryItem label={t.account} value={loan.account.name} tone="muted" />
        )}
      </SummaryStrip>

      {loan.note && <p className="text-sm text-muted-foreground">{loan.note}</p>}

      <LedgerHistory rows={ledger} ctx={ctx} />
    </Page>
  );
}

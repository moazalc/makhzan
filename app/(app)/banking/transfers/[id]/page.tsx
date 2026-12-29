import { agreedRate, quoteRate } from "@/lib/cross-rate";
import { getCellContext } from "@/components/data-table/context";
import { MoneyPair } from "@/components/ui/money-pair";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatMoney } from "@/lib/format";
import { getTransferById, getSourceTransactions } from "@/modules/banking/queries";
import { TransferReverseButton } from "@/modules/banking/components/transfer-reverse-button";
import { LedgerHistory } from "@/modules/banking/components/ledger-history";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { guardPage } from "@/lib/rbac/guard";

export default async function TransferDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("banking:transfer");
  const { id } = await params;
  const { error } = await searchParams;
  const transfer = await getTransferById(id);
  if (!transfer) notFound();

  const user = await getCurrentUser();
  const canReverse = can(user, "banking:transfer");

  const ctx = await getCellContext();
  const { locale } = ctx;

  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.banking.transfer;
  const td = t.detail;

  const ledger = await getSourceTransactions("TRANSFER", transfer.id);

  const crossCurrency = transfer.fromAccount.currency !== transfer.toAccount.currency;
  const isReversal = !!transfer.reversalOfId;
  const isReversed = !!transfer.reversedBy;

  const dateFmt = formatDate(transfer.valueDate, { locale, calendar });

  const errorMsg = error
    ? (dict.banking.errors as Record<string, string>)[error as string] ?? (error as string)
    : undefined;

  const worth = (type: "TRANSFER_OUT" | "TRANSFER_IN") =>
    transfer.transactions.find((l) => l.type === type)?.amountDeltaMain?.abs() ?? null;

  // What the money that left had gained or lost since it came in.
  const gain = transfer.transactions.reduce((sum, l) => sum + Number(l.fxGainLossMain ?? 0), 0);

  return (
    <Page>
      <ErrorBanner>{errorMsg}</ErrorBanner>

      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            {transfer.fromAccount.name}
            <ArrowRight className="size-5 text-muted-foreground rtl:rotate-180" />
            {transfer.toAccount.name}
          </span>
        }
        breadcrumbs={[{ label: transfer.ref }]}
        badge={
          <>
            {isReversed && <Badge variant="outline">{td.reversed}</Badge>}
            {isReversal && <Badge variant="secondary">{td.reversal}</Badge>}
          </>
        }
        meta={<PageRef>{transfer.ref}</PageRef>}
        actions={
          canReverse && !isReversed && !isReversal ? (
            <TransferReverseButton transferId={transfer.id} />
          ) : undefined
        }
      />

      {/* Out and in are deliberately separate cells: on a cross-currency
          transfer they are different denominations and must never be summed. */}
      <SummaryStrip>
        <SummaryItem
          label={td.out}
          tone="danger"
          value={
            <MoneyPair
              amount={transfer.fromAmount}
              currency={transfer.fromAccount.currency}
              main={worth("TRANSFER_OUT")}
              ctx={ctx}
              lead="own"
              sign="−"
            />
          }
        />
        <SummaryItem
          label={td.in}
          tone="success"
          value={
            <MoneyPair
              amount={transfer.toAmount}
              currency={transfer.toAccount.currency}
              main={worth("TRANSFER_IN")}
              ctx={ctx}
              lead="own"
              sign="+"
            />
          }
        />
        {crossCurrency && (
          <SummaryItem
            label={t.rate}
            tone="muted"
            value={
              <bdi dir="ltr">{quoteRate(
                transfer.fromAccount.currency,
                transfer.toAccount.currency,
                agreedRate(Number(transfer.fromAmount), Number(transfer.toAmount)),
                locale,
              )}</bdi>
            }
          />
        )}
        {Math.abs(gain) >= 0.005 && (
          <SummaryItem
            label={dict.reports.exchange.title}
            tone={gain > 0 ? "success" : "danger"}
            value={formatMoney(gain, ctx.mainCurrency, locale)}
          />
        )}
        <SummaryItem label={t.date} value={dateFmt} tone="muted" />
      </SummaryStrip>

      {(transfer.reversedBy || transfer.reversalOf) && (
        <p className="text-sm text-muted-foreground">
          {transfer.reversedBy && (
            <>
              {td.reversedBy}{" "}
              <Link
                href={`/banking/transfers/${transfer.reversedBy.id}`}
                className="font-mono text-primary hover:underline"
              >
                {transfer.reversedBy.ref}
              </Link>
            </>
          )}
          {transfer.reversalOf && (
            <>
              {td.reverses}{" "}
              <Link
                href={`/banking/transfers/${transfer.reversalOf.id}`}
                className="font-mono text-primary hover:underline"
              >
                {transfer.reversalOf.ref}
              </Link>
            </>
          )}
        </p>
      )}

      {transfer.note && <p className="text-sm text-muted-foreground">{transfer.note}</p>}

      <LedgerHistory rows={ledger} ctx={ctx} />
    </Page>
  );
}

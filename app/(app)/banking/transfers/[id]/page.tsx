import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney, formatNumber } from "@/lib/format";
import { getTransferById, getSourceTransactions } from "@/modules/banking/queries";
import { TransferReverseButton } from "@/modules/banking/components/transfer-reverse-button";
import { LedgerHistory } from "@/modules/banking/components/ledger-history";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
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

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.banking.transfer;
  const td = t.detail;

  const ledger = await getSourceTransactions("TRANSFER", transfer.id);

  const crossCurrency = transfer.fromAccount.currency !== transfer.toAccount.currency;
  const isReversal = !!transfer.reversalOfId;
  const isReversed = !!transfer.reversedBy;

  const dateFmt = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(transfer.valueDate);

  const errorMsg = error
    ? (dict.banking.errors as Record<string, string>)[error as string] ?? (error as string)
    : undefined;

  return (
    <div className="space-y-6">
      <Link
        href="/banking/transfers"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {td.back}
      </Link>

      {errorMsg && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMsg}
        </p>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="inline-flex items-center gap-2 text-2xl font-semibold tracking-tight">
              {transfer.fromAccount.name}
              <ArrowRight className="size-5 text-muted-foreground rtl:rotate-180" />
              {transfer.toAccount.name}
            </h1>
            {isReversed && <Badge variant="outline">{td.reversed}</Badge>}
            {isReversal && <Badge variant="secondary">{td.reversal}</Badge>}
          </div>
          <p className="font-mono text-xs text-muted-foreground">{transfer.ref}</p>
        </div>

        {canReverse && !isReversed && !isReversal && (
          <TransferReverseButton transferId={transfer.id} />
        )}
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        <Stat
          label={td.out}
          value={`−${formatMoney(transfer.fromAmount, transfer.fromAccount.currency, locale)}`}
          tone="out"
        />
        <Stat
          label={td.in}
          value={`+${formatMoney(transfer.toAmount, transfer.toAccount.currency, locale)}`}
          tone="in"
        />
        {crossCurrency && (
          <Stat label={t.rate} value={formatNumber(transfer.rate, locale, { maximumFractionDigits: 8 })} />
        )}
        <Stat label={t.date} value={dateFmt} />
      </div>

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

      <LedgerHistory rows={ledger} locale={locale} />
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "in" | "out";
}) {
  const toneClass =
    tone === "in"
      ? "text-success"
      : tone === "out"
        ? "text-destructive"
        : "";
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-lg font-semibold tabular-nums ${toneClass}`}>{value}</p>
    </div>
  );
}

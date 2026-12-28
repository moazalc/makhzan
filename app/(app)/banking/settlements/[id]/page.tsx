import { getCellContext } from "@/components/data-table/context";
import { MoneyPair } from "@/components/ui/money-pair";
import { worthInMain } from "@/lib/main-money";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import {
  getPartySettlementById,
  getPartySettlementEntries,
} from "@/modules/banking/queries";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import { SectionCard, SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { StaticTable } from "@/components/data-table/static-table";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency } from "@/lib/fx";

export default async function SettlementDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("banking:read");
  const { id } = await params;
  const settlement = await getPartySettlementById(id);
  if (!settlement) notFound();

  const [entries, mainCurrency] = await Promise.all([
    getPartySettlementEntries(id),
    getMainCurrency(),
  ]);

  const ctx = await getCellContext();
  const { locale } = ctx;

  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.banking.settlement;
  const td = t.detail;

  const balanceLabel = dict.thirdParties.statement.columns.balance;
  const crossCurrency = settlement.fromCurrency !== settlement.toCurrency;
  const fromName = settlement.fromParty.displayName ?? settlement.fromParty.name;
  const toName = settlement.toParty.displayName ?? settlement.toParty.name;
  const dateFmt = formatDate(settlement.valueDate, { locale, calendar });

  return (
    <Page>
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            {fromName}
            <ArrowRight className="size-5 text-muted-foreground rtl:rotate-180" />
            {toName}
          </span>
        }
        breadcrumbs={[{ label: settlement.ref }]}
        meta={<PageRef>{settlement.ref}</PageRef>}
      />

      {/* The two legs stay separate cells. On a cross-currency settlement they
          are different denominations and must never be summed — the same rule
          the statement's blocks follow. */}
      <SummaryStrip>
        <SummaryItem
          label={`${td.gives} — ${fromName}`}
          tone="danger"
          value={<MoneyPair amount={settlement.fromAmount} currency={settlement.fromCurrency} main={settlement.fromMain} ctx={ctx} />}
        />
        <SummaryItem
          label={`${td.receives} — ${toName}`}
          tone="success"
          value={<MoneyPair amount={settlement.toAmount} currency={settlement.toCurrency} main={settlement.toMain} ctx={ctx} />}
        />
        {crossCurrency && (
          <SummaryItem
            label={td.rate}
            tone="muted"
            value={formatNumber(settlement.rate, locale, { maximumFractionDigits: 8 })}
          />
        )}
        <SummaryItem label={t.date} value={dateFmt} tone="muted" />
      </SummaryStrip>

      {/* Only shown when there is one. A same-currency settlement has no gap by
          construction, and a row reading "0.00" would invite the question. */}
      {crossCurrency && settlement.fxDifferenceMain && !settlement.fxDifferenceMain.isZero() && (
        <SectionCard title={td.fxDifference}>
          <p className="text-lg font-semibold tabular-nums">
            {formatMoney(settlement.fxDifferenceMain, mainCurrency, locale)}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{td.fxDifferenceNote}</p>
        </SectionCard>
      )}

      {settlement.note && (
        <SectionCard title={td.note}>
          <p className="whitespace-pre-wrap text-sm">{settlement.note}</p>
        </SectionCard>
      )}

      <SectionCard title={td.entries}>
        <StaticTable
          columns={[
            {
              id: "party",
              header: { en: "Party", ar: "الطرف" },
              cell: (row) => (
                <Link
                  href={`/third-parties/${row.counterparty.id}?tab=statement`}
                  className="text-primary hover:underline"
                >
                  {row.counterparty.displayName ?? row.counterparty.name}
                </Link>
              ),
            },
            {
              id: "direction",
              // These headers are already resolved for this request's locale, so
              // both slots carry the same string. `Column.header` wants a
              // per-locale pair because the *shared* column files are built at
              // module scope; a table defined inside a page has the dictionary
              // in hand and nothing to choose between.
              header: { en: t.direction, ar: t.direction },
              cell: (row) =>
                row.direction === "RECEIVABLE" ? t.receivable : t.payable,
            },
            {
              id: "amountDelta",
              header: { en: "Change", ar: "الحركة" },
              align: "end",
              cell: (row, ctx) => (
                <MoneyPair amount={row.amountDelta} currency={row.currency} main={row.amountDeltaMain} ctx={ctx} />
              ),
            },
            {
              id: "balanceAfter",
              header: { en: balanceLabel, ar: balanceLabel },
              align: "end",
              cell: (row, ctx) => (
                <MoneyPair
                  amount={row.balanceAfter}
                  currency={row.currency}
                  main={worthInMain(row.balanceAfter, ctx.perMain[row.currency])}
                  ctx={ctx}
                />
              ),
            },
          ]}
          rows={entries}
          getRowId={(row) => row.id}
        />
      </SectionCard>
    </Page>
  );
}

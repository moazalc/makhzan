import { MoneyPair } from "@/components/ui/money-pair";
import { worthInMain } from "@/lib/main-money";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney, formatNumber } from "@/lib/format";
import {
  getAllPaymentAccounts,
  getLandedCostById,
} from "@/modules/invoices/queries";
import { PayLandedCostDialog } from "@/modules/invoices/components/pay-landed-cost-dialog";
import { landedCostPaymentRows } from "@/modules/invoices/landed-cost-payments";
import { landedCostPaymentColumns } from "@/modules/invoices/landed-cost-payment-columns";
import {
  flattenAdjustments,
  landedCostAdjustmentColumns,
} from "@/modules/invoices/landed-cost-adjustment-columns";
import { SettlementRatesToggle } from "@/modules/invoices/components/settlement-rates-toggle";
import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
import type { Column } from "@/components/data-table/types";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import {
  Page,
  PageHeader,
  PageRef,
  PageTab,
  PageTabs,
} from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";
import { getAttachmentsTab } from "@/modules/attachments/tab";

// The landed-cost detail page — the missing piece, and the more important half
// of §3.5.8. Before Phase 3.5 there was no `[costId]/page.tsx` at all: you could
// create a landed cost and edit one, but never simply look at one.
//
// What it exists to answer, in order: what did this shipment cost, what was that
// made of, has it been paid, and — the direction that did not exist — which
// purchase and which vendor was it.
export default async function LandedCostDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  // Only read for `?tab=`; the page already resolves a user, so it was dynamic
  // either way.
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const raw = await searchParams;
  const doc = await getLandedCostById(id);
  if (!doc) notFound();

  const canUpdate = can(await getCurrentUser(), "invoices:update");

  // A shipment is nearly made of paper — the customs declaration and the bill of
  // lading are the reason this page gets opened — so they get a tab instead of a
  // card under two tables.
  const docs = await getAttachmentsTab("LandedCost", id);
  // The settlement history moved out of the details tab: it is a table in its
  // own right now, and it was the third thing stacked under two others.
  const payments = landedCostPaymentRows(doc.payments);
  // A tab only exists when it has something in it — the same rule the invoice
  // pages follow. An unsettled shipment states "Paid 0" in the summary strip
  // above, which is the whole of what an empty table would have said.
  const hasPayments = payments.length > 0;
  const tab =
    raw.tab === "payments" && hasPayments
      ? "payments"
      : raw.tab === "documents" && docs.show
        ? "documents"
        : "details";
  // The frozen rate column, off by default (`?rates=1`).
  const showRates = (Array.isArray(raw.rates) ? raw.rates[0] : raw.rates) === "1";
  const tabHref = (next: "details" | "payments" | "documents") =>
    `/invoices/purchases/landed-costs/${doc.id}${next === "details" ? "" : `?tab=${next}`}${
      showRates ? (next === "details" ? "?rates=1" : "&rates=1") : ""
    }`;

  // Paying belongs here as much as on the invoice: this page already answers
  // "has it been paid", and being told "no" with no way to act on it is what
  // sent people back to the invoice to find the button. Every account is handed
  // over and the dialog narrows them per cost — a dollar freight bill can come
  // out of the dollar account or the dinar one, and nothing else, because those
  // are the only two currencies the line's frozen rate can reach.
  const canPay = canUpdate && doc.lines.some((l) => Number(l.remaining) > 0);
  const payAccounts = canPay ? await getAllPaymentAccounts() : [];

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.purchases.landedCosts;
  // Inline table headers come from the viewer's own dictionary — the table only
  // renders in the current locale, so one string serves both slots.
  const h = (label: string) => ({ en: label, ar: label });
  const main = doc.mainCurrency;

  // The main-currency column is the one the footer sits under (see landedCostPaymentColumns).
  const paymentColumns = landedCostPaymentColumns({ mainCurrency: main, showRates });

  const tone =
    doc.status === "PAID" ? "secondary" : doc.status === "PARTIAL" ? "outline" : "destructive";

  return (
    <Page>
      <PageHeader
        title={t.detailTitle}
        breadcrumbs={[{ label: doc.ref }]}
        badge={
          <>
            <Badge variant={tone}>{t.status[doc.status]}</Badge>
          </>
        }
        meta={
          <>
            <PageRef>{doc.ref}</PageRef>
            {doc.containerNo && (
              <p className="text-sm text-muted-foreground">
                {t.containerNo}: <span className="font-mono">{doc.containerNo}</span>
              </p>
            )}
          </>
        }
        actions={
          <>
            {canPay && payAccounts.length > 0 && (
              <PayLandedCostDialog
                landedCostId={doc.id}
                invoiceId={doc.invoiceId}
                lines={doc.lines}
                accounts={payAccounts}
                vendorName={doc.vendorId ? doc.vendorName : null}
              />
            )}
            {canUpdate && (
              <Link
                href={`/invoices/purchases/${doc.invoiceId}/landed-costs/${doc.id}/edit`}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                <Pencil />
                {t.editTitle}
              </Link>
            )}
          </>
        }
      />

      {/* The links BACK — the direction that did not exist before Phase 3.5. */}
      <section className="grid gap-4 sm:grid-cols-2">
        <Field label={t.invoice}>
          <Link
            href={`/invoices/purchases/${doc.invoiceId}`}
            className="font-mono text-sm hover:underline"
          >
            {doc.invoiceRef}
          </Link>
        </Field>
        <Field label={t.vendor}>
          <Link href={`/third-parties/${doc.vendorId}`} className="text-sm hover:underline">
            {doc.vendorName}
          </Link>
        </Field>
      </section>

      {/* All four are in the main currency (see t.totalIsBase below), so they are
          commensurable with each other and with the invoice net. */}
      <SummaryStrip>
        <SummaryItem label={t.total} value={formatMoney(doc.total, main, locale)} />
        <SummaryItem
          label={t.paid}
          value={formatMoney(doc.paidAmount, main, locale)}
          tone="success"
        />
        <SummaryItem
          label={t.remaining}
          value={formatMoney(doc.remaining, main, locale)}
          tone={!doc.lines.some((l) => Number(l.remaining) > 0) ? "muted" : "warning"}
        />
        <SummaryItem
          label={t.invoiceNet}
          value={formatMoney(doc.invoiceNetMain, main, locale)}
          tone="muted"
        />
      </SummaryStrip>
      <p className="text-xs text-muted-foreground">{t.totalIsBase}</p>

      {(hasPayments || docs.show) && (
        <PageTabs>
          <PageTab href={tabHref("details")} active={tab === "details"}>
            {dict.common.tabs.details}
          </PageTab>
          {hasPayments && (
            <PageTab href={tabHref("payments")} active={tab === "payments"}>
              {t.payments}
            </PageTab>
          )}
          {docs.show && (
            <PageTab
              href={tabHref("documents")}
              active={tab === "documents"}
              count={docs.count}
            >
              {dict.common.tabs.documents}
            </PageTab>
          )}
        </PageTabs>
      )}

      {tab === "details" && (
        <>

      {/* The cost lines broken out: freight $200, customs 1,500 LYD @ 7.5 =
          $200. Both halves shown, because the agreed number and the
          booked number are different facts and either can be the one queried. */}
      <section className="space-y-3">
        <h2 className="text-lg font-medium">{t.lines}</h2>
        {/* Each cost is settled on its own, so "how much is left" is a
            per-cost question, not just a document one. */}
        <StaticTable
          columns={[
            { id: "label", header: h(t.cols.label), cell: (l) => l.label },
            {
              id: "category",
              header: h(t.cols.category),
              cell: (l) => <span className="text-muted-foreground">{l.categoryName}</span>,
            },
            {
              id: "amount",
              header: h(t.cols.amount),
              align: "end",
              cell: (l, ctx) => (
                <MoneyPair amount={l.amount} currency={l.currency} main={l.amountMain} ctx={ctx} lead="own" />
              ),
            },
            {
              id: "rate",
              header: h(t.cols.rate),
              align: "end",
              cell: (l) => (
                <span className="text-muted-foreground">
                  {l.currency === main ? "—" : formatNumber(l.perMain, locale, { maximumFractionDigits: 6 })}
                </span>
              ),
            },
            {
              id: "converted",
              header: h(`${t.cols.converted} (${main})`),
              align: "end",
              cell: (l) => <span className="font-medium">{formatMoney(l.amountMain, main, locale)}</span>,
            },
            {
              id: "remaining",
              header: h(t.remaining),
              align: "end",
              cell: (l, ctx) =>
                Number(l.remaining) <= 0 ? (
                  <Badge variant="secondary">{t.status.PAID}</Badge>
                ) : (
                  <MoneyPair
                    amount={l.remaining}
                    currency={l.currency}
                    main={worthInMain(l.remaining, l.perMain)}
                    ctx={ctx}
                  />
                ),
            },
          ] satisfies Column<(typeof doc.lines)[number]>[]}
          rows={doc.lines}
          getRowId={(l) => l.id}
          footer={
            <tr>
              <StaticTableFootCell colSpan={4}>{dict.dataTable.total}</StaticTableFootCell>
              <StaticTableFootCell align="end" emphasis>
                {formatMoney(doc.total, main, locale)}
              </StaticTableFootCell>
              <StaticTableFootCell />
            </tr>
          }
        />
      </section>

      {doc.note && <p className="text-sm text-muted-foreground">{doc.note}</p>}

      {/* Books 3d: what each change made after the goods were received did to
          each product's cost. Only shown once there is something to show. */}
      {doc.adjustments.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-medium">{t.adjustments}</h2>
          <StaticTable
            columns={landedCostAdjustmentColumns(main)}
            rows={flattenAdjustments(doc.adjustments)}
            getRowId={(r) => r.id}
          />
        </section>
      )}
        </>
      )}

      {/* Who settled what, and out of which pocket. A table rather than the
          stack of lines it used to be: date, cost, payer and figure are four
          facts that only mean anything read across, and in the old layout each
          sat in a different place on every row. */}
      {tab === "payments" && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-medium">{t.payments}</h2>
            <SettlementRatesToggle
              label={dict.invoices.settlement.showRates}
              checked={showRates}
            />
          </div>
          <StaticTable
            columns={paymentColumns}
            rows={payments}
            getRowId={(p) => p.id}
            emptyLabel={t.noPayments}
            footer={
              <>
                <tr>
                  <StaticTableFootCell colSpan={paymentColumns.length - 1}>
                    {t.paid}
                  </StaticTableFootCell>
                  <StaticTableFootCell align="end">
                    {formatMoney(doc.paidAmount, main, locale)}
                  </StaticTableFootCell>
                </tr>
                <tr>
                  <StaticTableFootCell colSpan={paymentColumns.length - 1} emphasis>
                    {t.remaining}
                  </StaticTableFootCell>
                  <StaticTableFootCell align="end" emphasis>
                    {formatMoney(doc.remaining, main, locale)}
                  </StaticTableFootCell>
                </tr>
              </>
            }
          />
        </section>
      )}

      {/* Customs declaration, bill of lading, the freight and clearing bills.
          A shipment's document folder had nowhere else to live. Renders itself
          away without `invoices:read`. */}
      {tab === "documents" && (
        <AttachmentsCard
          entityType="LandedCost"
          entityId={doc.id}
          revalidate={`/invoices/purchases/landed-costs/${doc.id}`}
          chrome="bare"
        />
      )}
    </Page>
  );
}


function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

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
import { SettlementRatesToggle } from "@/modules/invoices/components/settlement-rates-toggle";
import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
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
  const canPay = canUpdate && Number(doc.remaining) > 0;
  const payAccounts = canPay ? await getAllPaymentAccounts() : [];

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.purchases.landedCosts;
  const base = doc.baseCurrency;

  // Every figure it totals is base-denominated, which is why the base column is
  // the one the footer sits under (see landedCostPaymentColumns).
  const paymentColumns = landedCostPaymentColumns({ baseCurrency: base, showRates });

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
            {doc.locked && <Badge variant="outline">{t.lockedShort}</Badge>}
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
                baseCurrency={base}
                lines={doc.lines}
                accounts={payAccounts}
                vendorName={doc.vendorId ? doc.vendorName : null}
              />
            )}
            {canUpdate && !doc.locked && (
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

      {/* All four are base-denominated (see t.totalIsBase below), so they are
          commensurable with each other and with the invoice net. */}
      <SummaryStrip>
        <SummaryItem label={t.total} value={formatMoney(doc.total, base, locale)} />
        <SummaryItem
          label={t.paid}
          value={formatMoney(doc.paidAmount, base, locale)}
          tone="success"
        />
        <SummaryItem
          label={t.remaining}
          value={formatMoney(doc.remaining, base, locale)}
          tone={Number(doc.remaining) === 0 ? "muted" : "warning"}
        />
        <SummaryItem
          label={t.invoiceNet}
          value={formatMoney(doc.invoiceNetBase, base, locale)}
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

      {/* The cost lines broken out: freight $200 @ 9.4 = 1,880 LYD, customs
          1,500 LYD @ 1. Both halves shown, because the agreed number and the
          booked number are different facts and either can be the one queried. */}
      <section className="space-y-3">
        <h2 className="text-lg font-medium">{t.lines}</h2>
        <div className="overflow-x-auto rounded-lg bg-card ring-1 ring-border">
          <table className="data-grid w-full text-base">
            <thead className="bg-muted text-foreground">
              <tr>
                <th className="px-4 py-3 text-start text-base font-semibold">{t.cols.label}</th>
                <th className="px-4 py-3 text-start text-base font-semibold">{t.cols.category}</th>
                <th className="px-4 py-3 text-end text-base font-semibold">{t.cols.amount}</th>
                <th className="px-4 py-3 text-end text-base font-semibold">{t.cols.rate}</th>
                <th className="px-4 py-3 text-end text-base font-semibold">
                  {t.cols.converted} ({base})
                </th>
                {/* Each cost is settled on its own, so "how much is left" is a
                    per-cost question now, not just a document one. */}
                <th className="px-4 py-3 text-end text-base font-semibold">{t.remaining}</th>
              </tr>
            </thead>
            <tbody>
              {doc.lines.map((l) => (
                <tr key={l.id} className="border-t border-border">
                  <td className="px-4 py-3.5">{l.label}</td>
                  <td className="px-4 py-3.5 text-muted-foreground">{l.categoryName}</td>
                  <td className="px-4 py-3.5 text-end tabular-nums">
                    {formatMoney(l.amount, l.currency, locale)}
                  </td>
                  <td className="px-4 py-3.5 text-end tabular-nums text-muted-foreground">
                    {formatNumber(l.exchangeRate, locale, { maximumFractionDigits: 6 })}
                  </td>
                  <td className="px-4 py-3.5 text-end tabular-nums font-medium">
                    {formatMoney(l.amountBase, base, locale)}
                  </td>
                  <td className="px-4 py-3.5 text-end tabular-nums">
                    {Number(l.remaining) <= 0 ? (
                      <Badge variant="secondary">{t.status.PAID}</Badge>
                    ) : (
                      formatMoney(l.remaining, l.currency, locale)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {doc.note && <p className="text-sm text-muted-foreground">{doc.note}</p>}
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
                    {formatMoney(doc.paidAmount, base, locale)}
                  </StaticTableFootCell>
                </tr>
                <tr>
                  <StaticTableFootCell colSpan={paymentColumns.length - 1} emphasis>
                    {t.remaining}
                  </StaticTableFootCell>
                  <StaticTableFootCell align="end" emphasis>
                    {formatMoney(doc.remaining, base, locale)}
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

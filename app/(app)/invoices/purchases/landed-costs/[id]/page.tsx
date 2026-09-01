import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import {
  getAllPaymentAccounts,
  getLandedCostById,
} from "@/modules/invoices/queries";
import { PayLandedCostDialog } from "@/modules/invoices/components/pay-landed-cost-dialog";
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
  const tab = raw.tab === "documents" && docs.show ? "documents" : "details";

  // Paying belongs here as much as on the invoice: this page already answers
  // "has it been paid", and being told "no" with no way to act on it is what
  // sent people back to the invoice to find the button. Every account is handed
  // over and the dialog narrows them per cost — a dollar freight bill can come
  // out of the dollar account or the dinar one, and nothing else, because those
  // are the only two currencies the line's frozen rate can reach.
  const canPay = canUpdate && Number(doc.remaining) > 0;
  const payAccounts = canPay ? await getAllPaymentAccounts() : [];

  const locale = await getLocale();

  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.purchases.landedCosts;
  const base = doc.baseCurrency;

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

      {docs.show && (
        <PageTabs>
          <PageTab
            href={`/invoices/purchases/landed-costs/${doc.id}`}
            active={tab === "details"}
          >
            {dict.common.tabs.details}
          </PageTab>
          <PageTab
            href={`/invoices/purchases/landed-costs/${doc.id}?tab=documents`}
            active={tab === "documents"}
            count={docs.count}
          >
            {dict.common.tabs.documents}
          </PageTab>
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

      <section className="space-y-3">
        <h2 className="text-lg font-medium">{t.payments}</h2>
        {doc.payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.noPayments}</p>
        ) : (
          <ul className="divide-y rounded-lg ring-1 ring-foreground/10">
            {doc.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-3 px-3 py-2 text-sm">
                <span className="text-muted-foreground">
                  {formatDate(p.date, { locale, calendar })}
                  {/* Which cost this settled — the whole point of line-scoped
                      payments, and useless if the history doesn't say. */}
                  {p.lineLabel && <span className="ms-2 font-medium">{p.lineLabel}</span>}
                  {" · "}
                  {p.paidBy === "VENDOR"
                    ? `${t.payMethodVendor} (${p.vendorName})`
                    : `${t.paidFrom} ${p.accountName}`}
                </span>
                <span className="tabular-nums">
                  {formatMoney(p.lineAmount, p.lineCurrency ?? base, locale)}
                  {/* Settled out of an account in a different currency: show the
                      cash that actually left it, or the row explains only half of
                      itself. */}
                  {p.paidBy === "CASH" &&
                    p.cashAmount !== null &&
                    p.accountCurrency !== null &&
                    p.accountCurrency !== p.lineCurrency && (
                      <span className="ms-2 text-xs text-muted-foreground">
                        ({t.cashLeg}: {formatMoney(p.cashAmount, p.accountCurrency, locale)})
                      </span>
                    )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {doc.note && <p className="text-sm text-muted-foreground">{doc.note}</p>}
        </>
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

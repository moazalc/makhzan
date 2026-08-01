import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney, formatNumber } from "@/lib/format";
import {
  getAllPaymentAccounts,
  getLandedCostById,
} from "@/modules/invoices/queries";
import { PayLandedCostDialog } from "@/modules/invoices/components/pay-landed-cost-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

// The landed-cost detail page — the missing piece, and the more important half
// of §3.5.8. Before Phase 3.5 there was no `[costId]/page.tsx` at all: you could
// create a landed cost and edit one, but never simply look at one.
//
// What it exists to answer, in order: what did this shipment cost, what was that
// made of, has it been paid, and — the direction that did not exist — which
// purchase and which vendor was it.
export default async function LandedCostDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const doc = await getLandedCostById(id);
  if (!doc) notFound();

  const canUpdate = can(await getCurrentUser(), "invoices:update");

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

  const tone =
    doc.status === "PAID" ? "secondary" : doc.status === "PARTIAL" ? "outline" : "destructive";

  return (
    <div className="max-w-4xl space-y-6">
      <Link
        href="/invoices/purchases/landed-costs"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.listTitle}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{t.detailTitle}</h1>
            <Badge variant={tone}>{t.status[doc.status]}</Badge>
            {doc.locked && <Badge variant="outline">{t.lockedShort}</Badge>}
          </div>
          <p className="font-mono text-xs text-muted-foreground">{doc.ref}</p>
          {doc.containerNo && (
            <p className="text-sm text-muted-foreground">
              {t.containerNo}: <span className="font-mono">{doc.containerNo}</span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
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
        </div>
      </div>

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

      <section className="flex flex-wrap gap-x-8 gap-y-3 rounded-lg border p-4">
        <Stat label={t.total} value={formatMoney(doc.total, base, locale)} />
        <Stat label={t.paid} value={formatMoney(doc.paidAmount, base, locale)} />
        <Stat label={t.remaining} value={formatMoney(doc.remaining, base, locale)} />
        <Stat label={t.invoiceNet} value={formatMoney(doc.invoiceNetBase, base, locale)} />
      </section>
      <p className="text-xs text-muted-foreground">{t.totalIsBase}</p>

      {/* The cost lines broken out: freight $200 @ 9.4 = 1,880 LYD, customs
          1,500 LYD @ 1. Both halves shown, because the agreed number and the
          booked number are different facts and either can be the one queried. */}
      <section className="space-y-3">
        <h2 className="text-lg font-medium">{t.lines}</h2>
        <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{t.cols.label}</th>
                <th className="px-3 py-2 text-start font-medium">{t.cols.category}</th>
                <th className="px-3 py-2 text-end font-medium">{t.cols.amount}</th>
                <th className="px-3 py-2 text-end font-medium">{t.cols.rate}</th>
                <th className="px-3 py-2 text-end font-medium">
                  {t.cols.converted} ({base})
                </th>
                {/* Each cost is settled on its own, so "how much is left" is a
                    per-cost question now, not just a document one. */}
                <th className="px-3 py-2 text-end font-medium">{t.remaining}</th>
              </tr>
            </thead>
            <tbody>
              {doc.lines.map((l) => (
                <tr key={l.id} className="border-t border-foreground/5">
                  <td className="px-3 py-2">{l.label}</td>
                  <td className="px-3 py-2 text-muted-foreground">{l.categoryName}</td>
                  <td className="px-3 py-2 text-end tabular-nums">
                    {formatMoney(l.amount, l.currency, locale)}
                  </td>
                  <td className="px-3 py-2 text-end tabular-nums text-muted-foreground">
                    {formatNumber(l.exchangeRate, locale, { maximumFractionDigits: 6 })}
                  </td>
                  <td className="px-3 py-2 text-end tabular-nums font-medium">
                    {formatMoney(l.amountBase, base, locale)}
                  </td>
                  <td className="px-3 py-2 text-end tabular-nums">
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
                  {new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
                    dateStyle: "medium",
                  }).format(p.date)}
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
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium tabular-nums">{value}</p>
    </div>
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

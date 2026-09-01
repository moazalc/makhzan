import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatMoney } from "@/lib/format";
import { getOrderById } from "@/modules/invoices/queries";
import { OrderActions } from "@/modules/invoices/components/order-actions";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { Printer } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { orderTone } from "@/modules/invoices/status-tone";
import { guardPage } from "@/lib/rbac/guard";

// Decimal → number for display arithmetic (values are 2dp money / 3dp qty).
const n = (d: { toString(): string }) => Number(d.toString());
// `docDisc` is the whole-order discount, which multiplies every line on top of
// the line's own discount — the same shape as `lineAmounts` in the service.
const lineTotal = (q: number, price: number, disc: number, tax: number, docDisc: number) =>
  q * price * (1 - disc / 100) * (1 - docDisc / 100) * (1 + tax / 100);

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const order = await getOrderById(id);
  if (!order) notFound();

  const user = await getCurrentUser();
  const canUpdate = can(user, "invoices:update");

  const locale = await getLocale();

  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.invoices.orderDetail;

  const docDiscountPct = n(order.discountPct);
  // Pre-discount, so the header discount can be shown as the money it takes off.
  const gross = order.lines.reduce(
    (s, l) => s + lineTotal(n(l.quantity), n(l.unitPrice), n(l.discountPct), n(l.taxRate), 0),
    0,
  );
  const grand = order.lines.reduce(
    (s, l) => s + lineTotal(n(l.quantity), n(l.unitPrice), n(l.discountPct), n(l.taxRate), docDiscountPct),
    0,
  );

  return (
    <Page width="full">
      <PageHeader
        title=
          <>
            {t.title} · {order.customer.name}
          </>
        
        breadcrumbs={[{ label: order.ref }]}
        badge={
          <>
            <StatusBadge
              {...orderTone(order.status)}
              label={dict.invoices.orders.status[order.status]}
            />
          </>
        }
        meta={<PageRef>{order.ref}</PageRef>}
        actions={
          <>
        {/* New tab: printing shouldn't cost the user their place — the same
            rule the invoice's print action follows. Not gated on `canUpdate`:
            reading a document you can see is not an edit. */}
        <Link
          href={`/invoices/orders/${order.id}/print`}
          target="_blank"
          className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
        >
          <Printer className="size-4" />
          {dict.invoices.orderDoc.action}
        </Link>
        {canUpdate && (
          <OrderActions orderId={order.id} status={order.status} invoiceId={order.invoice?.id ?? null} />
        )}
          </>
        }
      />

      <SummaryStrip>
        <SummaryItem label={t.customer} value={order.customer.name} />
        <SummaryItem
          label={t.date}
          value={formatDate(order.date, { locale, calendar })}
        />
        {docDiscountPct > 0 && (
          <>
            <SummaryItem label={t.linesTotal} value={formatMoney(gross, order.currency, locale)} />
            <SummaryItem
              label={`${t.discount} (${docDiscountPct}%)`}
              value={`−${formatMoney(gross - grand, order.currency, locale)}`}
            />
          </>
        )}
        <SummaryItem label={t.total} value={formatMoney(grand, order.currency, locale)} />
      </SummaryStrip>

      <div className="overflow-x-auto rounded-lg bg-card ring-1 ring-border">
        <table className="data-grid w-full text-base">
          <thead className="bg-muted text-foreground">
            <tr>
              <th className="px-4 py-3 text-start text-base font-semibold">{t.cols.product}</th>
              <th className="px-4 py-3 text-end text-base font-semibold">{t.cols.qty}</th>
              <th className="px-4 py-3 text-end text-base font-semibold">{t.cols.price}</th>
              <th className="px-4 py-3 text-end text-base font-semibold">{t.cols.discount}</th>
              <th className="px-4 py-3 text-end text-base font-semibold">{t.cols.tax}</th>
              <th className="px-4 py-3 text-end text-base font-semibold">{t.cols.total}</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => (
              <tr key={l.id} className="border-t border-border">
                <td className="px-4 py-3.5">{l.description}</td>
                <td className="px-4 py-3.5 text-end tabular-nums">{n(l.quantity)}</td>
                <td className="px-4 py-3.5 text-end tabular-nums">
                  {formatMoney(l.unitPrice, order.currency, locale)}
                </td>
                <td className="px-4 py-3.5 text-end tabular-nums">{n(l.discountPct)}%</td>
                <td className="px-4 py-3.5 text-end tabular-nums">{n(l.taxRate)}%</td>
                <td className="px-4 py-3.5 text-end tabular-nums">
                  {formatMoney(
                    lineTotal(n(l.quantity), n(l.unitPrice), n(l.discountPct), n(l.taxRate), docDiscountPct),
                    order.currency,
                    locale,
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {order.note && <p className="text-sm text-muted-foreground">{order.note}</p>}
    </Page>
  );
}


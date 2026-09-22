import Link from "next/link";
import { notFound } from "next/navigation";
import { Printer } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatMoney } from "@/lib/format";
import { getOrderById } from "@/modules/invoices/queries";
import { getProductAvailability } from "@/modules/products/queries";
import { OrderActions } from "@/modules/invoices/components/order-actions";
import { SaleProgress, saleSteps } from "@/modules/invoices/components/sale-progress";
import { orderLineColumns, orderLineTotal } from "@/modules/invoices/order-line-columns";
import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { orderTone } from "@/modules/invoices/status-tone";
import { guardPage } from "@/lib/rbac/guard";

const n = (d: { toString(): string }) => Number(d.toString());

// ---------------------------------------------------------------------------
// A sale order (2026-09-22 redesign). The order number is the title (it used
// to be "Order · Customer", with the customer stated again as the first
// figure), the lines are in the app's table with ref and alt number, and a
// confirmed order says line by line whether the stock is there to fill it.
// The progress line carries the sale on past the order: invoiced, delivered,
// paid — the order page used to stop at "View invoice".
// ---------------------------------------------------------------------------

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
  const gross = order.lines.reduce((sum, l) => sum + orderLineTotal(l, 0), 0);
  const grand = order.lines.reduce((sum, l) => sum + orderLineTotal(l, docDiscountPct), 0);

  // "Can we fill it?" is a question only while the order is confirmed and not
  // yet invoiced: before, nothing is held; after, the invoice's delivery asks
  // it. What is free for THIS order is the available figure with this order's
  // own reservation added back — it is holding those units already.
  const productIds = [...new Set(order.lines.map((l) => l.productId).filter((v): v is string => !!v))];
  const askStock =
    order.status === "CONFIRMED" && !order.invoice && productIds.length > 0 && can(user, "products:read");
  const availability = askStock ? await getProductAvailability(productIds) : null;
  const available = availability
    ? new Map(
        productIds.map((pid) => {
          const a = availability.get(pid);
          const mine = a?.reservations
            .filter((r) => r.orderId === order.id)
            .reduce((sum, r) => sum + Number(r.quantity), 0) ?? 0;
          return [pid, Number(a?.available ?? 0) + mine];
        }),
      )
    : undefined;

  const inv = order.invoice;
  const steps = saleSteps({
    order: { id: order.id, ref: order.ref, status: order.status, date: order.date },
    invoice: inv
      ? {
          id: inv.id,
          label: inv.number ?? inv.ref,
          status: inv.status,
          date: inv.date,
          validatedAt: inv.validatedAt,
          deliveredAt: inv.delivery?.deliveredAt ?? null,
          total: inv.total.toString(),
          paid: inv.paidAmount.toString(),
          currency: inv.currency,
          settled: inv.status === "PAID",
        }
      : null,
    hasGoods: productIds.length > 0,
    locale,
    calendar,
    t: dict.invoices.sale.progress,
  });

  return (
    <Page>
      <PageHeader
        title={order.ref}
        breadcrumbs={[{ label: order.ref }]}
        badge={
          <StatusBadge {...orderTone(order.status)} label={dict.invoices.orders.status[order.status]} />
        }
        meta={
          <>
            <p className="text-sm">
              <Link href={`/third-parties/${order.customerId}`} className="font-medium hover:underline">
                {order.customer.name}
              </Link>
              <span className="text-muted-foreground"> · {formatDate(order.date, { locale, calendar })}</span>
            </p>
            {order.note && <PageRef>{order.note}</PageRef>}
          </>
        }
        actions={
          <>
            {/* Not gated on `canUpdate`: reading a document you can see is not
                an edit. New tab, so printing does not cost the reader their place. */}
            <Link
              href={`/invoices/orders/${order.id}/print`}
              target="_blank"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
            >
              <Printer className="size-4" />
              {dict.invoices.orderDoc.action}
            </Link>
            {canUpdate && (
              <OrderActions orderId={order.id} status={order.status} invoiceId={inv?.id ?? null} />
            )}
          </>
        }
      />

      <div className="rounded-lg border bg-card px-4 py-3">
        <SaleProgress steps={steps} />
      </div>

      <SummaryStrip>
        {docDiscountPct > 0 && (
          <>
            <SummaryItem label={t.linesTotal} value={formatMoney(gross, order.currency, locale)} tone="muted" />
            <SummaryItem
              label={`${t.discount} (${docDiscountPct}%)`}
              value={`−${formatMoney(gross - grand, order.currency, locale)}`}
              tone="muted"
            />
          </>
        )}
        <SummaryItem label={t.total} value={formatMoney(grand, order.currency, locale)} />
      </SummaryStrip>

      <StaticTable
        columns={orderLineColumns({ currency: order.currency, docDiscountPct, available })}
        rows={order.lines}
        getRowId={(l) => l.id}
        footer={
          <tr>
            <StaticTableFootCell colSpan={available ? 6 : 5}>{t.total}</StaticTableFootCell>
            <StaticTableFootCell align="end" emphasis>
              {formatMoney(grand, order.currency, locale)}
            </StaticTableFootCell>
          </tr>
        }
      />
    </Page>
  );
}

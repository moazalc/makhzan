import { MoneyPair, ShownIn } from "@/components/ui/money-pair";
import { worthAtDocument } from "@/lib/main-money";
import { getCellContext } from "@/components/data-table/context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Printer } from "lucide-react";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatNumber } from "@/lib/format";
import { getOrderById } from "@/modules/invoices/queries";
import { OrderLinesTable } from "@/modules/invoices/components/order-lines-table";
import { getProductAvailability } from "@/modules/products/queries";
import { OrderActions } from "@/modules/invoices/components/order-actions";
import { SaleProgress, saleSteps } from "@/modules/invoices/components/sale-progress";
import { orderLineColumns, orderLineTotal } from "@/modules/invoices/order-line-columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { orderProfit, mainCostIn } from "@/modules/invoices/order-profit";
import { invoiceMoneyView, perMainOf, progressMoney } from "@/modules/invoices/money-view";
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
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const order = await getOrderById(id);
  if (!order) notFound();

  const user = await getCurrentUser();
  const canUpdate = can(user, "invoices:update");

  const ctx = await getCellContext();
  const { locale } = ctx;
  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.invoices.orderDetail;

  const docDiscountPct = n(order.discountPct);
  const gross = order.lines.reduce((sum, l) => sum + orderLineTotal(l, 0), 0);
  const grand = order.lines.reduce((sum, l) => sum + orderLineTotal(l, docDiscountPct), 0);

  // What the order stands to make, as the builder showed it while it was
  // written: at today's average dollar cost, at the order's frozen rates. A
  // cancelled order stands to make nothing.
  const perMain = Number(perMainOf(order)) || null;
  const profit =
    order.status === "CANCELLED"
      ? null
      : orderProfit(
          order.lines.map((l) => ({
            quantity: l.quantity.toString(),
            unitPrice: l.unitPrice.toString(),
            discountPct: l.discountPct.toString(),
          })),
          docDiscountPct,
          (i) => {
            const cost = order.lines[i].product?.costPriceMain;
            return cost ? mainCostIn(cost.toString(), perMain) : null;
          },
        );
  const tf = dict.invoices.form;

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
          ...progressMoney(inv, ctx.mainCurrency),
          settled: inv.status === "PAID",
        }
      : null,
    hasGoods: productIds.length > 0,
    locale,
    calendar,
    t: dict.invoices.sale.progress,
  });

  // In the main currency at the order's frozen rates, what was agreed under the totals.
  const view = invoiceMoneyView(order, ctx.mainCurrency, true);
  const pair = (v: number, sign?: string) => (
    <MoneyPair amount={v} currency={order.currency} main={worthAtDocument(v, order)} ctx={ctx} sign={sign} />
  );

  const sp = await searchParams;
  const refused = typeof sp.error === "string" ? sp.error : undefined;

  return (
    <Page>
      {refused && <ErrorBanner>{(dict.invoices.errors as Record<string, string>)[refused] ?? refused}</ErrorBanner>}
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
                <bdi>{order.customer.name}</bdi>
              </Link>
              <span className="text-muted-foreground"> · <bdi>{formatDate(order.date, { locale, calendar })}</bdi></span>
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
              <OrderActions orderId={order.id} status={order.status} invoice={inv ?? null} />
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
            <SummaryItem label={t.linesTotal} value={pair(gross)} tone="muted" />
            <SummaryItem
              label={`${t.discount} (${docDiscountPct}%)`}
              value={pair(gross - grand, "−")}
              tone="muted"
            />
          </>
        )}
        <SummaryItem label={t.total} value={<>{pair(grand)}<ShownIn amount={grand} doc={order} ctx={ctx} /></>} />
        {profit && (
          <SummaryItem
            label={tf.potentialProfit}
            value={profit.marginPct === null ? "—" : pair(profit.profit)}
            tone={profit.marginPct === null ? "muted" : profit.profit < 0 ? "danger" : "success"}
            hint={
              <>
                {profit.marginPct !== null && <span>{formatNumber(profit.marginPct, locale, { maximumFractionDigits: 1 })}% · </span>}
                {profit.uncosted > 0 ? (
                  <span className="text-warning">
                    {tf.profitUncosted.replace("{count}", formatNumber(profit.uncosted, locale))}
                  </span>
                ) : (
                  <span>{tf.potentialProfitShort}</span>
                )}
              </>
            }
          />
        )}
      </SummaryStrip>

      <OrderLinesTable order={order} view={view} columns={orderLineColumns({ view, docDiscountPct, available })} raw={sp} locale={locale} />
    </Page>
  );
}

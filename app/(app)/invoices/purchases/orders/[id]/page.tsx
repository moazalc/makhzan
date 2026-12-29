import { MoneyPair, ShownIn } from "@/components/ui/money-pair";
import { worthAtDocument } from "@/lib/main-money";
import { invoiceMoneyView, progressMoney } from "@/modules/invoices/money-view";
import { getCellContext } from "@/components/data-table/context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Printer } from "lucide-react";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate } from "@/lib/format";
import { getOrderById, getReceivables } from "@/modules/invoices/queries";
import { OrderLinesTable } from "@/modules/invoices/components/order-lines-table";
import { receivingStateOf } from "@/modules/invoices/service";
import { PurchaseOrderActions } from "@/modules/invoices/components/purchase-order-actions";
import { SaleProgress } from "@/modules/invoices/components/sale-progress";
import { purchaseSteps } from "@/modules/invoices/purchase-progress";
import { orderLineColumns, orderLineTotal } from "@/modules/invoices/order-line-columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { orderTone } from "@/modules/invoices/status-tone";
import { guardPage } from "@/lib/rbac/guard";

const n = (d: { toString(): string }) => Number(d.toString());

// ---------------------------------------------------------------------------
// A purchase order (2026-09-22 redesign), the mirror of the sale order page.
// The order number is the title and the vendor a link under it (it was
// "Purchase order · Vendor", with the vendor stated again as the first
// figure). The progress line carries the purchase on to the vendor's bill,
// the goods and the payment. What has come in is a column on the lines — it
// used to be a second table repeating every product above the first.
// ---------------------------------------------------------------------------

export default async function PurchaseOrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const order = await getOrderById(id);
  if (!order || order.direction !== "PURCHASE") notFound();

  const user = await getCurrentUser();
  const canUpdate = can(user, "invoices:update");

  const ctx = await getCellContext();
  const { locale } = ctx;
  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.purchases.orderDetail;
  const dateFmt = (d: Date) => formatDate(d, { locale, calendar });

  const docDiscountPct = n(order.discountPct);
  const gross = order.lines.reduce((sum, l) => sum + orderLineTotal(l, 0), 0);
  const grand = order.lines.reduce((sum, l) => sum + orderLineTotal(l, docDiscountPct), 0);

  // Receiving progress is derived, never stored: ordered against what the
  // validated receipts have brought in, per product.
  const receivables = await getReceivables(order.id);
  const receiving = receivingStateOf(receivables);
  const showReceived = order.status === "CONFIRMED" || receiving !== "none";
  const received = showReceived
    ? new Map(receivables.map((r) => [r.productId, { received: n(r.received), remaining: n(r.remaining) }]))
    : undefined;
  const validReceipts = order.receipts.filter((r) => r.status === "VALIDATED");
  const lastReceipt = validReceipts.at(-1) ?? null;

  const inv = order.invoice;
  const steps = purchaseSteps({
    order: { id: order.id, ref: order.ref, status: order.status },
    invoice: inv
      ? {
          id: inv.id,
          label: inv.vendorRef ?? inv.ref,
          status: inv.status,
          date: inv.date,
          validatedAt: inv.validatedAt,
          ...progressMoney(inv, ctx.mainCurrency),
          settled: inv.status === "PAID",
        }
      : null,
    receiving: receivables.length
      ? {
          state: receiving,
          lastAt: lastReceipt?.receivedAt ?? null,
          receiptId: validReceipts.length === 1 ? validReceipts[0].id : null,
        }
      : null,
    locale,
    calendar,
    t: dict.purchases.progress,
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
        badge={<StatusBadge {...orderTone(order.status)} label={dict.purchases.orders.status[order.status]} />}
        meta={
          <>
            <p className="text-sm">
              <Link href={`/third-parties/${order.customerId}`} className="font-medium hover:underline">
                <bdi>{order.customer.name}</bdi>
              </Link>
              <span className="text-muted-foreground"> · <bdi>{dateFmt(order.date)}</bdi></span>
            </p>
            {order.note && <PageRef>{order.note}</PageRef>}
          </>
        }
        actions={
          <>
            {/* New tab: printing shouldn't cost the reader their place. Not
                gated on `canUpdate` — reading a document is not an edit. */}
            <Link
              href={`/invoices/orders/${order.id}/print`}
              target="_blank"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
            >
              <Printer className="size-4" />
              {dict.invoices.orderDoc.action}
            </Link>
            {canUpdate && (
              <PurchaseOrderActions orderId={order.id} status={order.status} invoice={inv ?? null} />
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
        {showReceived && (
          <SummaryItem
            label={t.received}
            value={t.progress[receiving]}
            tone={receiving === "full" ? "success" : receiving === "partial" ? "warning" : "muted"}
          />
        )}
      </SummaryStrip>

      <OrderLinesTable order={order} view={view} columns={orderLineColumns({ view, docDiscountPct, received, purchase: true })} raw={sp} locale={locale} />

      {/* Instalments so far — a short-shipped order collects several. */}
      {order.receipts.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t.receiptsTitle}</h2>
          <ul className="divide-y rounded-lg border bg-card text-sm">
            {order.receipts.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 px-4 py-2.5">
                <Link href={`/invoices/purchases/receipts/${r.id}`} className="font-mono hover:underline">
                  {r.ref}
                </Link>
                <span className="text-muted-foreground">{r.receivedAt ? dateFmt(r.receivedAt) : "—"}</span>
                <span className="ms-auto text-muted-foreground">
                  {dict.purchases.receipts.status[r.status]}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}

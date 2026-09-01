import Link from "next/link";
import { notFound } from "next/navigation";
import { Printer } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { getGoodsReceiptById } from "@/modules/invoices/queries";
import { Badge } from "@/components/ui/badge";
import { Page, PageHeader, PageRef } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function GoodsReceiptDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const receipt = await getGoodsReceiptById(id);
  if (!receipt) notFound();

  const locale = await getLocale();

  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.purchases.receiptDetail;

  const dateFmt = (d: Date | null) =>
    d
      ? formatDate(d, { locale, calendar })
      : "—";
  const totalQty = receipt.lines.reduce((s, l) => s + Number(l.quantity), 0);

  // Every cost on this page is in BASE currency: the receipt is what booked the
  // goods into stock, and stock is valued in base. The order's own currency is
  // shown alongside the rate so the figures reconcile back to the invoice
  // instead of silently disagreeing with it.
  const base = receipt.baseCurrency;
  const crossCurrency = receipt.orderCurrency !== base;

  return (
    <Page width="full">
      <PageHeader
        title=
          <>
            {t.title} · {receipt.vendor.name}
          </>
        
        breadcrumbs={[{ label: receipt.ref }]}
        badge={
          <>
            <Badge variant={receipt.status === "VALIDATED" ? "secondary" : "outline"}>
              {dict.purchases.receipts.status[receipt.status]}
            </Badge>
          </>
        }
        meta={<PageRef>{receipt.ref}</PageRef>}
        actions={
          <>
            <Link
              href={`/invoices/purchases/receipts/${receipt.id}/print`}
              target="_blank"
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Printer />
              {t.print}
            </Link>
            <Link
              href={`/invoices/purchases/orders/${receipt.order.id}`}
              className={cn(buttonVariants({ size: "sm", variant: "ghost" }))}
            >
              {t.viewOrder}
            </Link>
          </>
        }
      />

      <SummaryStrip>
        <SummaryItem label={t.vendor} value={receipt.vendor.name} />
        <SummaryItem label={t.order} value={receipt.order.ref} />
        <SummaryItem label={t.date} value={dateFmt(receipt.receivedAt)} />
        <SummaryItem label={t.items} value={String(totalQty)} />
        <SummaryItem label={t.value} value={formatMoney(receipt.totalValue, base, locale)} />
        {/* The two multipliers that separate this total from the invoice's, each
            shown only when it isn't 1. Every unit cost below already carries
            both, so without them the figures wouldn't reconcile to the PO. */}
        {crossCurrency && (
          <SummaryItem
            label={`${t.rate} (${receipt.orderCurrency} → ${base})`}
            value={`×${formatNumber(receipt.exchangeRate, locale, { maximumFractionDigits: 6 })}`}
          />
        )}
        {Number(receipt.landedRate) !== 1 && (
          <SummaryItem
            label={dict.purchases.landedCosts.rate}
            value={`×${Number(receipt.landedRate).toFixed(4)}`}
          />
        )}
      </SummaryStrip>

      <div className="overflow-x-auto rounded-lg bg-card ring-1 ring-border">
        <table className="data-grid w-full text-base">
          <thead className="bg-muted text-foreground">
            <tr>
              <th className="px-4 py-3 text-start text-base font-semibold">{t.cols.code}</th>
              <th className="px-4 py-3 text-start text-base font-semibold">{t.cols.product}</th>
              <th className="px-4 py-3 text-start text-base font-semibold">{t.cols.warehouse}</th>
              <th className="px-4 py-3 text-end text-base font-semibold">{t.cols.qty}</th>
              <th className="px-4 py-3 text-end text-base font-semibold">
                {t.cols.unitCost} ({base})
              </th>
              <th className="px-4 py-3 text-end text-base font-semibold">
                {t.cols.lineValue} ({base})
              </th>
            </tr>
          </thead>
          <tbody>
            {receipt.lines.map((l) => (
              <tr key={l.id} className="border-t border-border">
                <td className="px-4 py-3.5 font-mono text-sm text-muted-foreground">
                  {l.productRef}
                </td>
                <td className="px-4 py-3.5">
                  <Link href={`/products/${l.productId}`} className="hover:underline">
                    {l.description}
                  </Link>
                </td>
                <td className="px-4 py-3.5 text-muted-foreground">{l.warehouse}</td>
                <td className="px-4 py-3.5 text-end tabular-nums">{Number(l.quantity)}</td>
                <td className="px-4 py-3.5 text-end tabular-nums">
                  {formatMoney(l.unitCost ?? "0", base, locale)}
                </td>
                <td className="px-4 py-3.5 text-end tabular-nums">
                  {formatMoney(Number(l.quantity) * Number(l.unitCost ?? 0), base, locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">{t.valueHint}</p>
      {receipt.note && <p className="text-sm text-muted-foreground">{receipt.note}</p>}
    </Page>
  );
}


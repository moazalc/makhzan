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
import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
import type { Column } from "@/components/data-table/types";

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
  type Line = (typeof receipt.lines)[number];
  // Headers come from the viewer's own dictionary — the table only ever
  // renders in the current locale, so one string serves both slots.
  const h = (label: string) => ({ en: label, ar: label });
  const lineValue = (l: Line) => Number(l.quantity) * Number(l.unitCost ?? 0);
  const receiptLineColumns: Column<Line>[] = [
    {
      id: "code",
      header: h(t.cols.code),
      cell: (l) => <span className="font-mono text-sm text-muted-foreground">{l.productRef}</span>,
    },
    {
      id: "product",
      header: h(t.cols.product),
      cell: (l) => (
        <Link href={`/products/${l.productId}`} className="hover:underline">
          {l.description}
        </Link>
      ),
    },
    {
      id: "warehouse",
      header: h(t.cols.warehouse),
      cell: (l) => <span className="text-muted-foreground">{l.warehouse}</span>,
    },
    { id: "qty", header: h(t.cols.qty), align: "end", cell: (l) => Number(l.quantity) },
    {
      id: "unitCost",
      header: h(`${t.cols.unitCost} (${base})`),
      align: "end",
      cell: (l) => formatMoney(l.unitCost ?? "0", base, locale),
    },
    {
      id: "lineValue",
      header: h(`${t.cols.lineValue} (${base})`),
      align: "end",
      cell: (l) => formatMoney(lineValue(l), base, locale),
    },
  ];
  const totalValue = receipt.lines.reduce((sum, l) => sum + lineValue(l), 0);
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

      <StaticTable
        columns={receiptLineColumns}
        rows={receipt.lines}
        getRowId={(l) => l.id}
        footer={
          <tr>
            <StaticTableFootCell colSpan={3}>{dict.dataTable.total}</StaticTableFootCell>
            <StaticTableFootCell align="end" emphasis>
              {formatNumber(totalQty, locale, { maximumFractionDigits: 3 })}
            </StaticTableFootCell>
            <StaticTableFootCell />
            <StaticTableFootCell align="end" emphasis>
              {formatMoney(totalValue, base, locale)}
            </StaticTableFootCell>
          </tr>
        }
      />

      <p className="text-xs text-muted-foreground">{t.valueHint}</p>
      {receipt.note && <p className="text-sm text-muted-foreground">{receipt.note}</p>}
    </Page>
  );
}


import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney, formatNumber } from "@/lib/format";
import { getGoodsReceiptById } from "@/modules/invoices/queries";
import { Badge } from "@/components/ui/badge";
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
  const dict = await getDictionary(locale);
  const t = dict.purchases.receiptDetail;

  const dateFmt = (d: Date | null) =>
    d
      ? new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d)
      : "—";
  const totalQty = receipt.lines.reduce((s, l) => s + Number(l.quantity), 0);

  // Every cost on this page is in BASE currency: the receipt is what booked the
  // goods into stock, and stock is valued in base. The order's own currency is
  // shown alongside the rate so the figures reconcile back to the invoice
  // instead of silently disagreeing with it.
  const base = receipt.baseCurrency;
  const crossCurrency = receipt.orderCurrency !== base;

  return (
    <div className="space-y-6">
      <Link
        href="/invoices/purchases/receipts"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {dict.purchases.actions.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {t.title} · {receipt.vendor.name}
            </h1>
            <Badge variant={receipt.status === "VALIDATED" ? "secondary" : "outline"}>
              {dict.purchases.receipts.status[receipt.status]}
            </Badge>
          </div>
          <p className="font-mono text-xs text-muted-foreground">{receipt.ref}</p>
        </div>

        <div className="flex items-center gap-2">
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
        </div>
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        <Stat label={t.vendor} value={receipt.vendor.name} />
        <Stat label={t.order} value={receipt.order.ref} />
        <Stat label={t.date} value={dateFmt(receipt.receivedAt)} />
        <Stat label={t.items} value={String(totalQty)} />
        <Stat label={t.value} value={formatMoney(receipt.totalValue, base, locale)} />
        {/* The two multipliers that separate this total from the invoice's, each
            shown only when it isn't 1. Every unit cost below already carries
            both, so without them the figures wouldn't reconcile to the PO. */}
        {crossCurrency && (
          <Stat
            label={`${t.rate} (${receipt.orderCurrency} → ${base})`}
            value={`×${formatNumber(receipt.exchangeRate, locale, { maximumFractionDigits: 6 })}`}
          />
        )}
        {Number(receipt.landedRate) !== 1 && (
          <Stat
            label={dict.purchases.landedCosts.rate}
            value={`×${Number(receipt.landedRate).toFixed(4)}`}
          />
        )}
      </div>

      <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">{t.cols.code}</th>
              <th className="px-3 py-2 text-start font-medium">{t.cols.product}</th>
              <th className="px-3 py-2 text-start font-medium">{t.cols.warehouse}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.qty}</th>
              <th className="px-3 py-2 text-end font-medium">
                {t.cols.unitCost} ({base})
              </th>
              <th className="px-3 py-2 text-end font-medium">
                {t.cols.lineValue} ({base})
              </th>
            </tr>
          </thead>
          <tbody>
            {receipt.lines.map((l) => (
              <tr key={l.id} className="border-t border-foreground/5">
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                  {l.productRef}
                </td>
                <td className="px-3 py-2">
                  <Link href={`/products/${l.productId}`} className="hover:underline">
                    {l.description}
                  </Link>
                </td>
                <td className="px-3 py-2 text-muted-foreground">{l.warehouse}</td>
                <td className="px-3 py-2 text-end tabular-nums">{Number(l.quantity)}</td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {formatMoney(l.unitCost ?? "0", base, locale)}
                </td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {formatMoney(Number(l.quantity) * Number(l.unitCost ?? 0), base, locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">{t.valueHint}</p>
      {receipt.note && <p className="text-sm text-muted-foreground">{receipt.note}</p>}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

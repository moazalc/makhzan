import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney, formatNumber } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { MoneyView } from "./money-view";
import type { OrderDetail } from "./service";

type Line = OrderDetail["lines"][number];
const dict = { en, ar };
type ColKey = keyof typeof en.invoices.orderDetail.cols;
// A purchase order says "Unit cost" where a sale says "Unit price".
const headerFor = (purchase: boolean) => (key: ColKey) => ({
  en: (purchase ? en.purchases.orderDetail.cols : en.invoices.orderDetail.cols)[key],
  ar: (purchase ? ar.purchases.orderDetail.cols : ar.invoices.orderDetail.cols)[key],
});
const num = (d: { toString(): string }) => Number(d.toString());

/**
 * One line's total: quantity x price, less the line's discount, less the
 * whole-order discount on top, plus tax — the shape `lineAmounts` computes in
 * the service.
 */
export function orderLineTotal(l: Line, docDiscountPct: number) {
  return (
    num(l.quantity) *
    num(l.unitPrice) *
    (1 - num(l.discountPct) / 100) *
    (1 - docDiscountPct / 100) *
    (1 + num(l.taxRate) / 100)
  );
}

/**
 * The order's lines in the app's own table chrome (they were a hand-built
 * table that looked like no other). Ref and alt number lead, because that is
 * how a part is found on the shelf; `available` — what can go to THIS order,
 * its own reservation counted back in — shows only on a confirmed order, the
 * one moment the question "can we fill it?" is live.
 */
export function orderLineColumns({
  view,
  docDiscountPct,
  available,
  received,
  purchase = false,
}: {
  /** Which currency the money is stated in (see ./money-view). */
  view: Pick<MoneyView, "currency" | "m">;
  docDiscountPct: number;
  /** Product id → units free for this order. Omitted to hide the column. */
  available?: Map<string, number>;
  /**
   * Purchase orders: product id → what has come in and what is still to come.
   * Per product, as receiving counts it. Omitted to hide the column.
   */
  received?: Map<string, { received: number; remaining: number }>;
  purchase?: boolean;
}): Column<Line>[] {
  const header = headerFor(purchase);
  const money = (v: number, locale: "en" | "ar") => (
    <span className="tabular-nums">{formatMoney(view.m(v), view.currency, locale)}</span>
  );
  const code = (value: string | null | undefined) => (
    <bdi dir="ltr" className="font-mono text-xs">{value || "—"}</bdi>
  );
  // Same identity columns as the invoice's products tab, in the same order, so
  // an order and the invoice it becomes read alike.
  const cols: Column<Line>[] = [
    {
      id: "ref",
      header: { en: en.invoices.invoiceDetail.cols.ref, ar: ar.invoices.invoiceDetail.cols.ref },
      sortable: true,
      cell: (l) => <span className="font-mono text-xs text-muted-foreground">{l.product?.ref ?? "—"}</span>,
      exportValue: (l) => l.product?.ref ?? null,
    },
    {
      id: "product",
      header: header("product"),
      sortable: true,
      cell: (l) =>
        l.productId ? (
          <Link href={`/products/${l.productId}`} className="font-medium hover:underline">
            {l.description}
          </Link>
        ) : (
          <span className="font-medium">{l.description}</span>
        ),
      exportValue: (l) => l.description,
    },
    {
      id: "oemNumber",
      header: { en: en.invoices.invoiceDetail.cols.oemNumber, ar: ar.invoices.invoiceDetail.cols.oemNumber },
      sortable: true,
      cell: (l) => code(l.product?.oemNumber),
      exportValue: (l) => l.product?.oemNumber ?? null,
    },
    {
      id: "alternativeNumber",
      header: {
        en: en.invoices.invoiceDetail.cols.alternativeNumber,
        ar: ar.invoices.invoiceDetail.cols.alternativeNumber,
      },
      sortable: true,
      cell: (l) => code(l.product?.alternativeNumber),
      exportValue: (l) => l.product?.alternativeNumber ?? null,
    },
    {
      id: "qty",
      header: header("qty"),
      align: "end",
      sortable: true,
      cell: (l, { locale }) => (
        <span className="tabular-nums">{formatNumber(l.quantity, locale, { maximumFractionDigits: 3 })}</span>
      ),
      exportValue: (l) => num(l.quantity),
      exportFormat: "number",
    },
  ];
  if (available) {
    cols.push({
      id: "available",
      header: { en: en.invoices.sale.available, ar: ar.invoices.sale.available },
      align: "end",
      cell: (l, { locale }) => {
        if (!l.productId) return <span className="text-muted-foreground">—</span>;
        const free = available.get(l.productId) ?? 0;
        const short = num(l.quantity) - free;
        const f = (v: number) => formatNumber(v, locale, { maximumFractionDigits: 3 });
        return (
          <span className={cn("tabular-nums", short > 0 && "font-medium text-destructive")}>
            {f(free)}
            {short > 0 && (
              <span className="block text-xs">{fill(dict[locale].invoices.sale.short, { n: f(short) })}</span>
            )}
          </span>
        );
      },
    });
  }
  if (received) {
    cols.push({
      id: "received",
      header: { en: en.purchases.orders.columns.received, ar: ar.purchases.orders.columns.received },
      align: "end",
      cell: (l, { locale }) => {
        const r = l.productId ? received.get(l.productId) : undefined;
        if (!r) return <span className="text-muted-foreground">—</span>;
        const f = (v: number) => formatNumber(v, locale, { maximumFractionDigits: 3 });
        return (
          <span className={cn("tabular-nums", r.remaining === 0 && "text-success")}>
            {f(r.received)}
            {r.remaining > 0 && (
              <span className="block text-xs text-warning">
                {fill(dict[locale].purchases.orderLines.toCome, { n: f(r.remaining) })}
              </span>
            )}
          </span>
        );
      },
    });
  }
  cols.push(
    {
      id: "price",
      header: header("price"),
      align: "end",
      sortable: true,
      cell: (l, { locale }) => money(num(l.unitPrice), locale),
      exportValue: (l) => view.m(l.unitPrice),
      exportFormat: "money",
    },
    {
      id: "discount",
      header: header("discount"),
      align: "end",
      sortable: true,
      cell: (l) => <span className="tabular-nums text-muted-foreground">{num(l.discountPct)}%</span>,
      exportValue: (l) => num(l.discountPct),
      exportFormat: "number",
    },
    {
      id: "tax",
      header: header("tax"),
      align: "end",
      cell: (l) => <span className="tabular-nums text-muted-foreground">{num(l.taxRate)}%</span>,
      exportValue: (l) => num(l.taxRate),
      exportFormat: "number",
    },
    {
      id: "total",
      header: header("total"),
      align: "end",
      sortable: true,
      cell: (l, { locale }) => money(orderLineTotal(l, docDiscountPct), locale),
      exportValue: (l) => Math.round(view.m(orderLineTotal(l, docDiscountPct)) * 100) / 100,
      exportFormat: "money",
    },
  );
  return cols;
}

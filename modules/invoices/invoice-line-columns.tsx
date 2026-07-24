import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InvoiceDetailLine } from "./service";

const header = (key: keyof typeof en.invoices.invoiceDetail.cols) => ({
  en: en.invoices.invoiceDetail.cols[key],
  ar: ar.invoices.invoiceDetail.cols[key],
});

const dash = "—";
const num = (d: { toString(): string }) => Number(d.toString());

// The customer invoice's own line table. Ref leads so a part is identifiable at
// a glance, then the frozen sale maths (price, discount, tax, line total) exactly
// as they were charged.
export function invoiceLineColumns(currency: string): Column<InvoiceDetailLine>[] {
  const money = (v: { toString(): string }, locale: "en" | "ar") => (
    <span className="tabular-nums">{formatMoney(num(v), currency, locale)}</span>
  );

  return [
    {
      id: "ref",
      header: header("ref"),
      cell: (l) => (
        <span className="font-mono text-xs text-muted-foreground">
          {l.product?.ref ?? dash}
        </span>
      ),
    },
    {
      id: "product",
      header: header("product"),
      cell: (l) =>
        l.productId ? (
          <Link href={`/products/${l.productId}`} className="hover:underline">
            {l.description}
          </Link>
        ) : (
          l.description
        ),
    },
    {
      id: "qty",
      header: header("qty"),
      align: "end",
      cell: (l) => <span className="tabular-nums">{num(l.quantity)}</span>,
    },
    {
      id: "price",
      header: header("price"),
      align: "end",
      cell: (l, { locale }) => money(l.unitPrice, locale),
    },
    {
      id: "discount",
      header: header("discount"),
      align: "end",
      cell: (l) => <span className="tabular-nums">{num(l.discountPct)}%</span>,
    },
    {
      id: "tax",
      header: header("tax"),
      align: "end",
      cell: (l) => <span className="tabular-nums">{num(l.taxRate)}%</span>,
    },
    {
      id: "total",
      header: header("total"),
      align: "end",
      cell: (l, { locale }) => money(l.lineTotal, locale),
    },
  ];
}

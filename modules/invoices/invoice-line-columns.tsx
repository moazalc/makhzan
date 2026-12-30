import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { decimalToNumber, formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InvoiceDetailLine } from "./service";
import type { MoneyView } from "./money-view";

const header = (key: keyof typeof en.invoices.invoiceDetail.cols) => ({
  en: en.invoices.invoiceDetail.cols[key],
  ar: ar.invoices.invoiceDetail.cols[key],
});

const dash = "—";
const num = (d: { toString(): string }) => Number(d.toString());

// The customer invoice's own line table. Ref leads so a part is identifiable at
// a glance, then the part numbers it is looked up by, then the frozen sale maths
// (price, discount, line total) exactly as charged. No tax column — removed at
// the client's request (2026-10-21); the line total already includes it.
//
// `view` decides which currency those figures are stated in — the document's own
// or base — so the table follows the header's toggle instead of disagreeing with
// it (see ./money-view).
export function invoiceLineColumns(view: MoneyView): Column<InvoiceDetailLine>[] {
  const money = (v: { toString(): string }, locale: "en" | "ar") => (
    <span className="tabular-nums">{formatMoney(view.m(v), view.currency, locale)}</span>
  );
  const code = (value: string | null | undefined) => (
    <bdi dir="ltr" className="font-mono text-xs">{value || dash}</bdi>
  );

  return [
    {
      id: "ref",
      header: header("ref"),
      sortable: true,
      cell: (l) => (
        <span className="font-mono text-xs text-muted-foreground">
          {l.product?.ref ?? dash}
        </span>
      ),
      exportValue: (l) => l.product?.ref ?? null,
    },
    {
      id: "product",
      header: header("product"),
      sortable: true,
      cell: (l) =>
        l.productId ? (
          <Link href={`/products/${l.productId}`} className="hover:underline">
            {l.description}
          </Link>
        ) : (
          l.description
        ),
      exportValue: (l) => l.description,
    },
    {
      id: "oemNumber",
      header: header("oemNumber"),
      sortable: true,
      cell: (l) => code(l.product?.oemNumber),
      exportValue: (l) => l.product?.oemNumber ?? null,
    },
    {
      id: "alternativeNumber",
      header: header("alternativeNumber"),
      sortable: true,
      cell: (l) => code(l.product?.alternativeNumber),
      exportValue: (l) => l.product?.alternativeNumber ?? null,
    },
    {
      id: "qty",
      header: header("qty"),
      align: "end",
      sortable: true,
      cell: (l) => <span className="tabular-nums">{num(l.quantity)}</span>,
      exportValue: (l) => decimalToNumber(l.quantity),
      exportFormat: "number",
    },
    {
      id: "price",
      header: header("price"),
      align: "end",
      sortable: true,
      cell: (l, { locale }) => money(l.unitPrice, locale),
      exportValue: (l) => view.m(l.unitPrice),
      exportFormat: "money",
    },
    {
      id: "discount",
      header: header("discount"),
      align: "end",
      sortable: true,
      cell: (l) => <span className="tabular-nums">{num(l.discountPct)}%</span>,
      exportValue: (l) => decimalToNumber(l.discountPct),
      exportFormat: "number",
    },
    {
      id: "total",
      header: header("total"),
      align: "end",
      sortable: true,
      cell: (l, { locale }) => money(l.lineTotal, locale),
      exportValue: (l) => view.m(l.lineTotal),
      exportFormat: "money",
    },
  ];
}

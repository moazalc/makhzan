import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InvoiceDetailLine } from "./service";
import type { MoneyView } from "./money-view";

const header = (key: keyof typeof en.purchases.invoiceDetail.cols) => ({
  en: en.purchases.invoiceDetail.cols[key],
  ar: ar.purchases.invoiceDetail.cols[key],
});

const dash = "—";
const num = (d: { toString(): string }) => Number(d.toString());

// The purchase invoice's own cost table: product identity so a part is
// recognisable without opening it, then the cost maths — the plain vendor cost
// and, beside it, that same cost carrying the landed-cost multiplier (`rate`),
// which is exactly what lands in Product.costPrice at receipt. When there are no
// landed costs `rate` is 1 and the two pairs read the same.
//
// `view` decides the currency these costs are stated in — the vendor's or base.
// In base view the multiplied pair becomes exactly the unit cost the goods
// receipt shows (`unitCost × exchangeRate × landedRate`), which is the whole
// point of the toggle: the two pages finally reconcile by eye.
export function purchaseLineColumns(
  view: MoneyView,
  rate: number,
): Column<InvoiceDetailLine>[] {
  const money = (v: number, locale: "en" | "ar", strong = false) => (
    <span className={strong ? "font-medium tabular-nums" : "tabular-nums"}>
      {formatMoney(view.m(v), view.currency, locale)}
    </span>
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
      id: "altNumber",
      header: header("altNumber"),
      cell: (l) => l.product?.alternativeNumber ?? dash,
    },
    {
      id: "oem",
      header: header("oem"),
      cell: (l) => l.product?.oemNumber ?? dash,
    },
    {
      id: "manufacturer",
      header: header("manufacturer"),
      cell: (l) => l.product?.manufacturer?.name ?? dash,
    },
    {
      id: "car",
      header: header("car"),
      cell: (l) => l.product?.carName ?? dash,
    },
    {
      id: "qty",
      header: header("qty"),
      align: "end",
      cell: (l) => <span className="tabular-nums">{num(l.quantity)}</span>,
    },
    {
      id: "cost",
      header: header("cost"),
      align: "end",
      // Net unit cost (after discount, before tax) — the figure the multiplier
      // is applied to. Derived from lineSubtotal so it matches to the cent.
      cell: (l, { locale }) => {
        const qty = num(l.quantity);
        return money(qty ? num(l.lineSubtotal) / qty : 0, locale);
      },
    },
    {
      id: "totalCost",
      header: header("totalCost"),
      align: "end",
      cell: (l, { locale }) => money(num(l.lineSubtotal), locale),
    },
    {
      id: "costMult",
      header: header("costMult"),
      align: "end",
      cell: (l, { locale }) => {
        const qty = num(l.quantity);
        const unit = qty ? num(l.lineSubtotal) / qty : 0;
        return money(unit * rate, locale, true);
      },
    },
    {
      id: "totalCostMult",
      header: header("totalCostMult"),
      align: "end",
      cell: (l, { locale }) => money(num(l.lineSubtotal) * rate, locale, true),
    },
  ];
}

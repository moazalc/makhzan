import Link from "next/link";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Currency } from "@/lib/generated/prisma/enums";
import type { Column, CellContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatMoney, formatNumber, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { StatusBadge } from "@/components/ui/status-badge";
import { paymentDocTone } from "./status-tone";
import { invoiceHref } from "./href";
import { invoiceMoneyView } from "./money-view";
import type { ProductInvoiceLineRow } from "./service";

const header = (key: keyof typeof en.products.tabs.invoices.columns) => ({
  en: en.products.tabs.invoices.columns[key],
  ar: ar.products.tabs.invoices.columns[key],
});

// The cost columns say the same thing here as on the vendor invoice, so they
// borrow its headers rather than growing a second set that could drift.
const costHeader = (key: keyof typeof en.purchases.invoiceDetail.cols) => ({
  en: en.purchases.invoiceDetail.cols[key],
  ar: ar.purchases.invoiceDetail.cols[key],
});

const dict = (locale: "en" | "ar") => (locale === "ar" ? ar : en);

const statusLabel = (v: ProductInvoiceLineRow["invoice"]["status"], locale: "en" | "ar") =>
  dict(locale).invoices.list.status[v];

const directionLabel = (
  v: ProductInvoiceLineRow["invoice"]["direction"],
  locale: "en" | "ar",
) => dict(locale).products.tabs.invoices.direction[v];

/**
 * A credit note's amounts are STORED POSITIVE — the sign is implied by `type`
 * (see the note on InvoiceType in the schema). That is right for a document
 * that has to print as a document, and wrong for a history column someone
 * reads down: a return would read as another sale. So the sign is put back on
 * here, at the only layer where it means "this went the other way".
 */
const sign = (row: ProductInvoiceLineRow) => (row.invoice.type === "CREDIT_NOTE" ? -1 : 1);

const num = (d: { toString(): string }) => Number(d.toString());

/**
 * Net unit cost — `lineSubtotal / quantity`, so it is after the line discount
 * and before tax, and matches the vendor invoice's own table to the cent. The
 * typed `unitPrice` is deliberately not used: a line typed at 100 less 10% was
 * bought at 90, and quoting 100 back answers a question nobody asked.
 */
const unitOf = (row: ProductInvoiceLineRow) => {
  const qty = num(row.quantity);
  return qty ? num(row.lineSubtotal) / qty : 0;
};

function dateCell(d: Date, ctx: CellContext) {
  return <DateText value={d} ctx={ctx} />;
}

/**
 * One product's trading history, costed the way the vendor invoice costs it.
 *
 * Money is stated either in each document's OWN currency or, with the toggle
 * on, restated in base at the rate frozen on that document — never at today's.
 * The view is per ROW here rather than per page: this table mixes documents,
 * and each one carries its own currency and its own frozen rate.
 *
 * `landedRates` carries the landed-cost multiplier per invoice (absent = 1).
 * It is dimensionless — computed base-on-base — so it applies unchanged in
 * either view. On a sale, and on a purchase with no costs entered, the landed
 * pair reads exactly as the plain pair.
 */
export function productInvoiceColumns({
  baseCurrency,
  showBase,
  landedRates,
}: {
  baseCurrency: Currency;
  showBase: boolean;
  landedRates: Map<string, Prisma.Decimal>;
}): Column<ProductInvoiceLineRow>[] {
  const viewOf = (row: ProductInvoiceLineRow) =>
    invoiceMoneyView(row.invoice, baseCurrency, showBase);

  const rateOf = (row: ProductInvoiceLineRow) => {
    const rate = landedRates.get(row.invoice.id);
    return rate ? num(rate) : 1;
  };

  // Every money cell: restated by the row's own view, signed for a credit note,
  // and labelled with whichever currency the view is currently in.
  const money = (
    row: ProductInvoiceLineRow,
    amount: number,
    locale: "en" | "ar",
    strong = false,
  ) => {
    const view = viewOf(row);
    return (
      <span
        className={
          strong
            ? "whitespace-nowrap font-medium tabular-nums"
            : "whitespace-nowrap tabular-nums"
        }
      >
        {formatMoney(view.m(amount) * sign(row), view.currency, locale)}
      </span>
    );
  };

  const exportMoney = (row: ProductInvoiceLineRow, amount: number) =>
    viewOf(row).m(amount) * sign(row);

  return [
    {
      id: "reference",
      header: header("reference"),
      cell: (row, { locale }) => {
        const inv = row.invoice;
        return (
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href={invoiceHref(inv.direction, inv.id)}
              className="font-mono text-xs hover:underline"
            >
              {/* A DRAFT has no permanent number yet — its `ref` IS its handle. */}
              {inv.number ?? inv.ref}
            </Link>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              {directionLabel(inv.direction, locale)}
            </span>
            {inv.type === "CREDIT_NOTE" && (
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-medium text-destructive">
                {dict(locale).invoices.creditNote.badge}
              </span>
            )}
          </span>
        );
      },
      exportValue: (row) => row.invoice.number ?? row.invoice.ref,
    },
    {
      id: "party",
      header: header("party"),
      cell: (row) => (
        <Link
          href={`/third-parties/${row.invoice.customer.id}`}
          className="hover:underline"
        >
          {row.invoice.customer.name}
        </Link>
      ),
      exportValue: (row) => row.invoice.customer.name,
    },
    {
      id: "date",
      header: header("date"),
      sortable: true,
      cell: (row, { locale, calendar }) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {dateCell(row.invoice.date, { locale, calendar })}
        </span>
      ),
      exportValue: (row) => row.invoice.date,
      exportFormat: "date",
    },
    {
      id: "quantity",
      header: costHeader("qty"),
      align: "end",
      sortable: true,
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatNumber(row.quantity.mul(sign(row)), locale, {
            maximumFractionDigits: 3,
          })}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.quantity.mul(sign(row))),
      exportFormat: "number",
    },
    {
      id: "unitPrice",
      header: costHeader("cost"),
      align: "end",
      sortable: true,
      cell: (row, { locale }) => money(row, unitOf(row), locale),
      exportValue: (row) => exportMoney(row, unitOf(row)),
      exportFormat: "money",
    },
    {
      id: "lineTotal",
      header: costHeader("totalCost"),
      align: "end",
      sortable: true,
      cell: (row, { locale }) => money(row, num(row.lineSubtotal), locale),
      exportValue: (row) => exportMoney(row, num(row.lineSubtotal)),
      exportFormat: "money",
    },
    {
      // The same cost carrying the shipment's landed-cost multiplier — the
      // figure that actually reached `Product.costPriceBase` at receipt.
      id: "landedUnit",
      header: costHeader("costMult"),
      align: "end",
      cell: (row, { locale }) => money(row, unitOf(row) * rateOf(row), locale, true),
      exportValue: (row) => exportMoney(row, unitOf(row) * rateOf(row)),
      exportFormat: "money",
    },
    {
      id: "landedTotal",
      header: costHeader("totalCostMult"),
      align: "end",
      cell: (row, { locale }) =>
        money(row, num(row.lineSubtotal) * rateOf(row), locale, true),
      exportValue: (row) => exportMoney(row, num(row.lineSubtotal) * rateOf(row)),
      exportFormat: "money",
    },
    {
      // The whole document, repeated on each of its lines — the figure that
      // says whether this was a small order or one line of a big one.
      //
      // `totalBase` is read as STORED rather than restated through the view:
      // the rule in money-view.ts is that a figure with a base twin uses it,
      // because the twin is the historical answer and a recomputation can only
      // drift from it.
      id: "invoiceTotal",
      header: header("invoiceTotal"),
      align: "end",
      cell: (row, { locale }) => {
        const inv = row.invoice;
        const amount = showBase ? inv.totalBase : inv.total;
        return (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatMoney(
              amount.mul(sign(row)),
              showBase ? baseCurrency : inv.currency,
              locale,
            )}
          </span>
        );
      },
      exportValue: (row) =>
        decimalToNumber(
          (showBase ? row.invoice.totalBase : row.invoice.total).mul(sign(row)),
        ),
      exportFormat: "money",
    },
    {
      id: "status",
      header: header("status"),
      cell: (row, { locale }) => (
        <StatusBadge
          {...paymentDocTone(row.invoice.status)}
          label={statusLabel(row.invoice.status, locale)}
        />
      ),
      exportValue: (row, { locale }) => statusLabel(row.invoice.status, locale),
    },
  ];
}

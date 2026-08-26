import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney, formatNumber, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { StatusBadge } from "@/components/ui/status-badge";
import { paymentDocTone } from "./status-tone";
import { invoiceHref } from "./href";
import type { ProductInvoiceLineRow } from "./service";

const header = (key: keyof typeof en.products.tabs.invoices.columns) => ({
  en: en.products.tabs.invoices.columns[key],
  ar: ar.products.tabs.invoices.columns[key],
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
const signed = (row: ProductInvoiceLineRow) =>
  row.invoice.type === "CREDIT_NOTE" ? -1 : 1;

/**
 * The line's figures in the books' currency, using the rate FROZEN on the
 * document — never today's. A purchase invoice raised at 4.85 stays worth what
 * it was worth that day, which is what lets the row still explain itself after
 * the dinar moves. There is no stored base twin at line level, so it is derived
 * here; `Invoice.totalBase` (already stored) is used as-is for the document.
 */
const toBaseAmount = (row: ProductInvoiceLineRow, amount: typeof row.unitPrice) =>
  amount.mul(row.invoice.exchangeRate).mul(signed(row));

/** True when the document was written in a currency other than the books'. */
const isForeign = (row: ProductInvoiceLineRow, baseCurrency: string) =>
  row.invoice.currency !== baseCurrency;

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
}

/**
 * Base currency is the primary figure on every money column so the table sums:
 * a product's history mixes LYD sales with USD purchases, and an unconverted
 * column would be a stack of unrelated numbers. The document's own currency
 * rides underneath, muted, because what the vendor actually charged is the
 * thing someone checking a price wants to see.
 */
function moneyCell(
  row: ProductInvoiceLineRow,
  amount: typeof row.unitPrice,
  baseCurrency: string,
  locale: "en" | "ar",
) {
  return (
    <span className="whitespace-nowrap tabular-nums">
      {formatMoney(toBaseAmount(row, amount), baseCurrency, locale)}
      {isForeign(row, baseCurrency) && (
        <span className="block text-xs text-muted-foreground">
          {formatMoney(amount.mul(signed(row)), row.invoice.currency, locale)}
        </span>
      )}
    </span>
  );
}

export function productInvoiceColumns({
  baseCurrency,
}: {
  baseCurrency: string;
}): Column<ProductInvoiceLineRow>[] {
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
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {dateCell(row.invoice.date, locale)}
        </span>
      ),
      exportValue: (row) => row.invoice.date,
      exportFormat: "date",
    },
    {
      // The sell price on a sale, the cost on a purchase — the same field,
      // which is what makes one column honest for both directions.
      id: "unitPrice",
      header: header("unitPrice"),
      align: "end",
      sortable: true,
      cell: (row, { locale }) => moneyCell(row, row.unitPrice, baseCurrency, locale),
      exportValue: (row) => decimalToNumber(toBaseAmount(row, row.unitPrice)),
      exportFormat: "money",
    },
    {
      id: "quantity",
      header: header("quantity"),
      align: "end",
      sortable: true,
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatNumber(row.quantity.mul(signed(row)), locale, {
            maximumFractionDigits: 3,
          })}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.quantity.mul(signed(row))),
      exportFormat: "number",
    },
    {
      id: "lineTotal",
      header: header("lineTotal"),
      align: "end",
      sortable: true,
      cell: (row, { locale }) => moneyCell(row, row.lineTotal, baseCurrency, locale),
      exportValue: (row) => decimalToNumber(toBaseAmount(row, row.lineTotal)),
      exportFormat: "money",
    },
    {
      // The whole document, repeated on each of its lines — the figure that
      // answers "was this a small order or one line of a big one".
      id: "invoiceTotal",
      header: header("invoiceTotal"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums text-muted-foreground">
          {formatMoney(row.invoice.totalBase.mul(signed(row)), baseCurrency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.invoice.totalBase.mul(signed(row))),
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

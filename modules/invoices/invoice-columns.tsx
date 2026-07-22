import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InvoiceRow } from "./service";

const header = (key: keyof typeof en.invoices.list.columns) => ({
  en: en.invoices.list.columns[key],
  ar: ar.invoices.list.columns[key],
});

const statusLabel = (v: InvoiceRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).invoices.list.status[v];

const STATUS_STYLES: Record<InvoiceRow["status"], string> = {
  DRAFT: "bg-muted text-muted-foreground",
  VALIDATED: "bg-destructive/10 text-destructive",
  PARTIALLY_PAID: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  PAID: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  CANCELLED: "bg-muted text-muted-foreground line-through",
};

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
}

export const invoiceColumns: Column<InvoiceRow>[] = [
  {
    id: "number",
    header: header("number"),
    sortable: true,
    // Credit notes live in the same register — they must be recognisable at a
    // glance, since their total reads like an ordinary charge.
    cell: (row, { locale }) => (
      <span className="flex items-center gap-2">
        <Link href={`/invoices/${row.id}`} className="font-mono text-xs hover:underline">
          {row.number ?? row.ref}
        </Link>
        {row.type === "CREDIT_NOTE" && (
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-medium text-destructive">
            {(locale === "ar" ? ar : en).invoices.creditNote.badge}
          </span>
        )}
      </span>
    ),
  },
  {
    id: "customer",
    header: header("customer"),
    cell: (row) => row.customer.name,
  },
  {
    id: "total",
    header: header("total"),
    align: "end",
    sortable: true,
    cell: (row, { locale }) => (
      <span className="tabular-nums">{formatMoney(row.total, row.currency, locale)}</span>
    ),
  },
  {
    id: "paid",
    header: header("paid"),
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums text-muted-foreground">
        {formatMoney(row.paidAmount, row.currency, locale)}
      </span>
    ),
  },
  {
    id: "status",
    header: header("status"),
    cell: (row, { locale }) => (
      <span
        className={cn(
          "inline-flex rounded-full px-2 py-0.5 text-xs font-medium",
          STATUS_STYLES[row.status],
        )}
      >
        {statusLabel(row.status, locale)}
      </span>
    ),
  },
  {
    id: "date",
    header: header("date"),
    sortable: true,
    cell: (row, { locale }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {dateCell(row.date, locale)}
      </span>
    ),
  },
];

import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InvoiceRow } from "./service";
import { StatusBadge } from "@/components/ui/status-badge";
import { paymentDocTone } from "./status-tone";

const header = (key: keyof typeof en.purchases.list.columns) => ({
  en: en.purchases.list.columns[key],
  ar: ar.purchases.list.columns[key],
});

const statusLabel = (v: InvoiceRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).purchases.list.status[v];

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
}

export const vendorInvoiceColumns: Column<InvoiceRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    // Credit notes share this register; their total reads like an ordinary bill.
    cell: (row, { locale }) => (
      <span className="flex items-center gap-2">
        <Link href={`/invoices/purchases/${row.id}`} className="font-mono text-xs hover:underline">
          {row.ref}
        </Link>
        {row.type === "CREDIT_NOTE" && (
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-medium text-destructive">
            {(locale === "ar" ? ar : en).invoices.creditNote.badge}
          </span>
        )}
      </span>
    ),
    exportValue: (row) => row.ref,
  },
  {
    id: "vendorRef",
    header: header("vendorRef"),
    cell: (row) => (
      <span className="font-mono text-xs text-muted-foreground">{row.vendorRef ?? "—"}</span>
    ),
    exportValue: (row) => row.vendorRef,
  },
  {
    id: "vendor",
    header: header("vendor"),
    cell: (row) => row.customer.name,
    exportValue: (row) => row.customer.name,
  },
  {
    id: "total",
    header: header("total"),
    align: "end",
    sortable: true,
    cell: (row, { locale }) => (
      <span className="tabular-nums">{formatMoney(row.total, row.currency, locale)}</span>
    ),
    exportValue: (row) => decimalToNumber(row.total),
    exportFormat: "money",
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
    exportValue: (row) => decimalToNumber(row.paidAmount),
    exportFormat: "money",
  },
  {
    id: "status",
    header: header("status"),
    cell: (row, { locale }) => (
      <StatusBadge
        {...paymentDocTone(row.status)}
        label={statusLabel(row.status, locale)}
      />
    ),
    exportValue: (row, { locale }) => statusLabel(row.status, locale),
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
    exportValue: (row) => row.date,
    exportFormat: "date",
  },
];

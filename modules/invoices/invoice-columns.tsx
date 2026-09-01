import Link from "next/link";
import type { Column, CellContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatMoney, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InvoiceRow } from "./service";
import { StatusBadge } from "@/components/ui/status-badge";
import { paymentDocTone } from "./status-tone";

const header = (key: keyof typeof en.invoices.list.columns) => ({
  en: en.invoices.list.columns[key],
  ar: ar.invoices.list.columns[key],
});

const statusLabel = (v: InvoiceRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).invoices.list.status[v];

function dateCell(d: Date, ctx: CellContext) {
  return <DateText value={d} ctx={ctx} />;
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
    exportValue: (row) => row.number ?? row.ref,
  },
  {
    id: "customer",
    header: header("customer"),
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
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {dateCell(row.date, { locale, calendar })}
      </span>
    ),
    exportValue: (row) => row.date,
    exportFormat: "date",
  },
];

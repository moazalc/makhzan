import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { OrderListRow } from "./service";

const header = (key: keyof typeof en.invoices.orders.columns) => ({
  en: en.invoices.orders.columns[key],
  ar: ar.invoices.orders.columns[key],
});

const statusLabel = (v: OrderListRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).invoices.orders.status[v];

// Tailwind classes per status — muted for terminal states, accent for live ones.
const STATUS_STYLES: Record<OrderListRow["status"], string> = {
  DRAFT: "bg-muted text-muted-foreground",
  CONFIRMED: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  DELIVERED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  CANCELLED: "bg-destructive/10 text-destructive",
};

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
}

export const orderColumns: Column<OrderListRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => (
      <Link href={`/invoices/orders/${row.id}`} className="font-mono text-xs hover:underline">
        {row.ref}
      </Link>
    ),
  },
  {
    id: "customer",
    header: header("customer"),
    cell: (row) => row.customer.name,
  },
  {
    id: "items",
    header: header("items"),
    align: "end",
    cell: (row) => <span className="tabular-nums">{row.itemCount}</span>,
  },
  {
    id: "total",
    header: header("total"),
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums">{formatMoney(row.total, row.currency, locale)}</span>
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

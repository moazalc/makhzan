import Link from "next/link";
import type { Column, CellContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { OrderListRow } from "./service";
import { StatusBadge } from "@/components/ui/status-badge";
import { orderTone } from "./status-tone";

const header = (key: keyof typeof en.purchases.orders.columns) => ({
  en: en.purchases.orders.columns[key],
  ar: ar.purchases.orders.columns[key],
});

const statusLabel = (v: OrderListRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).purchases.orders.status[v];

function dateCell(d: Date, ctx: CellContext) {
  return <DateText value={d} ctx={ctx} />;
}

export const purchaseOrderColumns: Column<OrderListRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => (
      <Link href={`/invoices/purchases/orders/${row.id}`} className="font-mono text-xs hover:underline">
        {row.ref}
      </Link>
    ),
  },
  {
    id: "vendor",
    header: header("vendor"),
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
      <StatusBadge
        {...orderTone(row.status)}
        label={statusLabel(row.status, locale)}
      />
    ),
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
  },
];

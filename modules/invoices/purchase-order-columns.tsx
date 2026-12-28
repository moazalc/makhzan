import Link from "next/link";
import type { Column, DateContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { worthAtDocument } from "@/lib/main-money";
import { MoneyPair } from "@/components/ui/money-pair";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { OrderListRow } from "./service";
import { StatusBadge } from "@/components/ui/status-badge";
import { orderTone } from "./status-tone";
import { cn } from "@/lib/utils";

const header = (key: keyof typeof en.purchases.orders.columns) => ({
  en: en.purchases.orders.columns[key],
  ar: ar.purchases.orders.columns[key],
});

const statusLabel = (v: OrderListRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).purchases.orders.status[v];

function dateCell(d: Date, ctx: DateContext) {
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
    cell: (row) => (
      <Link href={`/third-parties/${row.customerId}`} className="hover:underline">
        {row.customer.name}
      </Link>
    ),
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
    cell: (row, ctx) => (
      <MoneyPair amount={row.total} currency={row.currency} main={worthAtDocument(row.total, row)} ctx={ctx} />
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
    // How much has come in. Only said once there is something to receive:
    // a draft or cancelled order is expecting nothing.
    id: "received",
    header: header("received"),
    cell: (row, { locale }) => {
      if (row.status !== "CONFIRMED" && row.receiving !== "partial" && row.receiving !== "full") {
        return <span className="text-muted-foreground">—</span>;
      }
      const state = row.receiving ?? "none";
      return (
        <span
          className={cn(
            "whitespace-nowrap text-sm",
            state === "full" ? "text-success" : state === "partial" ? "text-warning" : "text-muted-foreground",
          )}
        >
          {(locale === "ar" ? ar : en).purchases.orderDetail.progress[state]}
        </span>
      );
    },
  },
  {
    id: "invoice",
    header: header("invoice"),
    cell: (row) =>
      row.invoice ? (
        <Link href={`/invoices/purchases/${row.invoice.id}`} className="font-mono text-xs hover:underline">
          {row.invoice.vendorRef ?? row.invoice.ref}
        </Link>
      ) : (
        <span className="text-muted-foreground">—</span>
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

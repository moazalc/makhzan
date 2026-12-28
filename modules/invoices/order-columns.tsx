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

const header = (key: keyof typeof en.invoices.orders.columns) => ({
  en: en.invoices.orders.columns[key],
  ar: ar.invoices.orders.columns[key],
});

const statusLabel = (v: OrderListRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).invoices.orders.status[v];

function dateCell(d: Date, ctx: DateContext) {
  return <DateText value={d} ctx={ctx} />;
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
    cell: (row, { locale }) => {
      // A confirmed order with no invoice is holding stock and billing
      // nothing; how long it has sat is the point — the dashboard's rule.
      const waiting =
        row.status === "CONFIRMED" && !row.invoice
          ? Math.max(0, Math.floor((Date.now() - row.date.getTime()) / 86_400_000))
          : null;
      return (
        <span className="flex items-center gap-2 whitespace-nowrap">
          <StatusBadge {...orderTone(row.status)} label={statusLabel(row.status, locale)} />
          {waiting !== null && waiting > 0 && (
            <span className={waiting >= 7 ? "text-sm text-warning" : "text-sm text-muted-foreground"}>
              {(locale === "ar" ? ar : en).invoices.orders.waiting.replace("{n}", String(waiting))}
            </span>
          )}
        </span>
      );
    },
  },
  {
    id: "invoice",
    header: header("invoice"),
    cell: (row) =>
      row.invoice ? (
        <Link href={`/invoices/${row.invoice.id}`} className="font-mono text-xs hover:underline">
          {row.invoice.number ?? row.invoice.ref}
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

import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ReceiptListRow } from "./service";

const header = (key: keyof typeof en.purchases.receipts.columns) => ({
  en: en.purchases.receipts.columns[key],
  ar: ar.purchases.receipts.columns[key],
});

const statusLabel = (v: ReceiptListRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).purchases.receipts.status[v];

const STATUS_STYLES: Record<ReceiptListRow["status"], string> = {
  DRAFT: "bg-muted text-muted-foreground",
  VALIDATED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
};

export const receiptColumns: Column<ReceiptListRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => (
      <Link
        href={`/invoices/purchases/receipts/${row.id}`}
        className="font-mono text-xs hover:underline"
      >
        {row.ref}
      </Link>
    ),
  },
  {
    id: "order",
    header: header("order"),
    cell: (row) => (
      <Link
        href={`/invoices/purchases/orders/${row.order.id}`}
        className="font-mono text-xs text-muted-foreground hover:underline"
      >
        {row.order.ref}
      </Link>
    ),
  },
  {
    id: "vendor",
    header: header("vendor"),
    cell: (row) => row.order.customer.name,
  },
  {
    id: "items",
    header: header("items"),
    align: "end",
    cell: (row) => <span className="tabular-nums">{row.itemCount}</span>,
  },
  {
    id: "qty",
    header: header("qty"),
    align: "end",
    cell: (row) => <span className="tabular-nums">{Number(row.totalQty)}</span>,
  },
  {
    id: "value",
    header: header("value"),
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums">
        {formatMoney(row.totalValue, row.order.currency, locale)}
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
    id: "receivedAt",
    header: header("date"),
    sortable: true,
    cell: (row, { locale }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {row.receivedAt
          ? new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
              dateStyle: "medium",
            }).format(row.receivedAt)
          : "—"}
      </span>
    ),
  },
];

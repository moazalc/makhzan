import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ReceiptListRow } from "./service";
import { StatusBadge } from "@/components/ui/status-badge";
import { receiptTone } from "./status-tone";

const header = (key: keyof typeof en.purchases.receipts.columns) => ({
  en: en.purchases.receipts.columns[key],
  ar: ar.purchases.receipts.columns[key],
});

const statusLabel = (v: ReceiptListRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).purchases.receipts.status[v];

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
    cell: (row) => (
      <Link href={`/third-parties/${row.order.customer.id}`} className="hover:underline">
        {row.order.customer.name}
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
        {formatMoney(row.totalValue, row.baseCurrency, locale)}
      </span>
    ),
  },
  {
    id: "status",
    header: header("status"),
    cell: (row, { locale }) => (
      <StatusBadge
        {...receiptTone(row.status)}
        label={statusLabel(row.status, locale)}
      />
    ),
  },
  {
    id: "receivedAt",
    header: header("date"),
    sortable: true,
    cell: (row, ctx) => (
      <DateText value={row.receivedAt} ctx={ctx} className="whitespace-nowrap text-muted-foreground" />
    ),
  },
];

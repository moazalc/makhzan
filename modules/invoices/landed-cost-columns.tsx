import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { decimalToNumber, formatMoney } from "@/lib/format";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { LandedCostListRow } from "./service";

const header = (key: keyof typeof en.purchases.landedCosts.columns) => ({
  en: en.purchases.landedCosts.columns[key],
  ar: ar.purchases.landedCosts.columns[key],
});

const statusLabel = (v: LandedCostListRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).purchases.landedCosts.status[v];

const TONE: Record<LandedCostListRow["status"], StatusTone> = {
  UNPAID: "danger",
  PARTIAL: "warning",
  PAID: "success",
};

/**
 * The "all shipments" list (spec §3.5.8). Money columns are BASE currency —
 * a landed-cost document has no currency of its own since Phase 3.5, which is
 * exactly what makes this list summable across shipments.
 */
export function landedCostColumns(baseCurrency: string): Column<LandedCostListRow>[] {
  return [
    {
      id: "ref",
      header: header("ref"),
      sortable: true,
      cell: (row) => (
        <Link
          href={`/invoices/purchases/landed-costs/${row.id}`}
          className="font-mono text-xs hover:underline"
        >
          {row.ref}
        </Link>
      ),
      exportValue: (row) => row.ref,
    },
    {
      id: "date",
      header: header("date"),
      sortable: true,
      cell: (row, { locale }) =>
        new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(
          row.date,
        ),
      exportValue: (row) => row.date,
      exportFormat: "date",
    },
    {
      id: "containerNo",
      // The column someone actually scans for — a shipment is remembered by its
      // حاوية number long after its ref is forgotten.
      header: header("containerNo"),
      cell: (row) => (
        <span className="font-mono text-xs">{row.containerNo ?? "—"}</span>
      ),
      exportValue: (row) => row.containerNo,
    },
    {
      id: "invoice",
      header: header("invoice"),
      cell: (row) => (
        <Link
          href={`/invoices/purchases/${row.invoiceId}`}
          className="font-mono text-xs text-muted-foreground hover:underline"
        >
          {row.invoiceRef}
        </Link>
      ),
      exportValue: (row) => row.invoiceRef,
    },
    {
      id: "vendor",
      header: header("vendor"),
      cell: (row) => (
        <Link href={`/third-parties/${row.vendorId}`} className="hover:underline">
          {row.vendorName}
        </Link>
      ),
      exportValue: (row) => row.vendorName,
    },
    {
      id: "lines",
      header: header("lines"),
      align: "end",
      cell: (row) => row.lineCount,
      exportValue: (row) => row.lineCount,
      exportFormat: "number",
    },
    {
      id: "total",
      header: header("total"),
      sortable: true,
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatMoney(row.total, baseCurrency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.total),
      exportFormat: "money",
    },
    {
      id: "paid",
      header: header("paid"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums text-muted-foreground">
          {formatMoney(row.paidAmount, baseCurrency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.paidAmount),
      exportFormat: "money",
    },
    {
      id: "remaining",
      header: header("remaining"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatMoney(row.remaining, baseCurrency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.remaining),
      exportFormat: "money",
    },
    {
      id: "status",
      header: header("status"),
      cell: (row, { locale }) => (
        <StatusBadge tone={TONE[row.status]} label={statusLabel(row.status, locale)} />
      ),
      exportValue: (row, { locale }) => statusLabel(row.status, locale),
    },
  ];
}

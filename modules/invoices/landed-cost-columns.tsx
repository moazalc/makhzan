import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { decimalToNumber, formatMoney } from "@/lib/format";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { LandedCostListRow, LandedCostSummary } from "./service";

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

// ---------------------------------------------------------------------------
// The same documents, on the invoice they belong to.
//
// Separate from `landedCostColumns` above because the two answer different
// questions: that list is "which shipment was this?" across every invoice, so
// it carries the vendor and the invoice ref. Here both are already the page,
// and what is worth the width instead is WHAT was charged — the freight and
// customs rows, each with the figure that was actually agreed.
//
// It replaces a hand-built stack of divs. The figures were the point of that
// block and they were the hardest thing in it to compare: a total, a paid
// amount and a remaining amount, each in a different place on every row.
// ---------------------------------------------------------------------------

export type InvoiceLandedCostRow = LandedCostSummary["rows"][number];

const invoiceHeader = (key: keyof typeof en.purchases.landedCosts.columns) => ({
  en: en.purchases.landedCosts.columns[key],
  ar: ar.purchases.landedCosts.columns[key],
});

export function invoiceLandedCostColumns({
  baseCurrency,
  locale,
  /** Rendered in the last column: the Pay dialog and the edit link. */
  actions,
}: {
  baseCurrency: string;
  locale: "en" | "ar";
  actions?: (row: InvoiceLandedCostRow) => React.ReactNode;
}): Column<InvoiceLandedCostRow>[] {
  const lc = (locale === "ar" ? ar : en).purchases.landedCosts;
  const money = (v: string, l: "en" | "ar") => formatMoney(v, baseCurrency, l);

  const columns: Column<InvoiceLandedCostRow>[] = [
    {
      id: "ref",
      header: invoiceHeader("ref"),
      cell: (row) => (
        <div className="flex flex-col">
          <Link
            href={`/invoices/purchases/landed-costs/${row.id}`}
            className="font-mono text-xs hover:underline"
          >
            {row.ref}
          </Link>
          {row.containerNo && (
            // A shipment is remembered by its حاوية number long after its ref
            // is forgotten, so it rides with the ref rather than costing a column.
            <span className="font-mono text-xs text-muted-foreground">
              {lc.containerNo}: {row.containerNo}
            </span>
          )}
        </div>
      ),
      exportValue: (row) => row.ref,
    },
    {
      id: "lines",
      header: invoiceHeader("lines"),
      cell: (row, { locale: l }) => (
        <ul className="space-y-0.5">
          {row.lines.map((line) => (
            <li key={line.id} className="flex flex-wrap items-baseline gap-x-2 text-xs">
              <span>
                {line.label} · {line.categoryName}
              </span>
              {/* A converted row shows its original quote AND rate — the number
                  that was agreed, not just the result it produced. */}
              {line.currency !== baseCurrency && (
                <span className="text-muted-foreground tabular-nums">
                  {formatMoney(line.amount, line.currency, l)} × {Number(line.exchangeRate)}
                </span>
              )}
            </li>
          ))}
        </ul>
      ),
      exportValue: (row) => row.lines.map((l) => `${l.label} · ${l.categoryName}`).join("; "),
    },
    {
      id: "status",
      header: invoiceHeader("status"),
      cell: (row, { locale: l }) => (
        <StatusBadge tone={TONE[row.status]} label={statusLabel(row.status, l)} />
      ),
      exportValue: (row) => statusLabel(row.status, locale),
    },
    {
      id: "total",
      header: invoiceHeader("total"),
      align: "end",
      cell: (row, { locale: l }) => (
        <span className="whitespace-nowrap font-medium tabular-nums">
          {money(row.total, l)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.total),
      exportFormat: "money",
    },
    {
      id: "paid",
      header: invoiceHeader("paid"),
      align: "end",
      cell: (row, { locale: l }) => (
        <span className="whitespace-nowrap tabular-nums text-muted-foreground">
          {money(row.paidAmount, l)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.paidAmount),
      exportFormat: "money",
    },
    {
      id: "remaining",
      header: invoiceHeader("remaining"),
      align: "end",
      cell: (row, { locale: l }) => (
        <span className="whitespace-nowrap tabular-nums">{money(row.remaining, l)}</span>
      ),
      exportValue: (row) => decimalToNumber(row.remaining),
      exportFormat: "money",
    },
  ];

  // No `exportValue`, so the export skips it — the same way every other actions
  // column opts out.
  if (actions) {
    columns.push({
      id: "actions",
      header: { en: "", ar: "" },
      align: "end",
      cell: (row) => <span className="flex items-center justify-end gap-1">{actions(row)}</span>,
    });
  }

  return columns;
}

import Link from "next/link";
import type { Column, CellContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InvoiceRow } from "./service";
import { creditNoteDisplayStatus } from "./credit-note-status";
import { StatusBadge } from "@/components/ui/status-badge";
import { paymentDocTone } from "./status-tone";

const dash = "—";

function dateCell(d: Date, ctx: CellContext) {
  return <DateText value={d} ctx={ctx} />;
}

function statusCell(row: InvoiceRow, locale: "en" | "ar") {
  const s = creditNoteDisplayStatus(row);
  return (
    <StatusBadge
      {...paymentDocTone(s)}
      label={(locale === "ar" ? ar : en).invoices.list.status[s]}
    />
  );
}

const creditsHeader = {
  en: en.invoices.creditNote.credits,
  ar: ar.invoices.creditNote.credits,
};
const refundedHeader = {
  en: en.invoices.creditNote.refunded,
  ar: ar.invoices.creditNote.refunded,
};

// --- Customer (SALE) credit notes -------------------------------------------
const salesHeader = (key: keyof typeof en.invoices.list.columns) => ({
  en: en.invoices.list.columns[key],
  ar: ar.invoices.list.columns[key],
});

export const creditNoteColumns: Column<InvoiceRow>[] = [
  {
    id: "number",
    header: salesHeader("number"),
    sortable: true,
    cell: (row) => (
      <Link href={`/invoices/${row.id}`} className="font-mono text-xs hover:underline">
        {row.number ?? row.ref}
      </Link>
    ),
  },
  {
    id: "customer",
    header: salesHeader("customer"),
    cell: (row) => (
      <Link href={`/third-parties/${row.customerId}`} className="hover:underline">
        {row.customer.name}
      </Link>
    ),
  },
  {
    id: "credits",
    header: creditsHeader,
    cell: (row) =>
      row.credits ? (
        <Link
          href={`/invoices/${row.credits.id}`}
          className="font-mono text-xs text-muted-foreground hover:underline"
        >
          {row.credits.number ?? row.credits.ref}
        </Link>
      ) : (
        dash
      ),
  },
  {
    id: "total",
    header: salesHeader("total"),
    align: "end",
    sortable: true,
    cell: (row, { locale }) => (
      <span className="tabular-nums">{formatMoney(row.total, row.currency, locale)}</span>
    ),
  },
  {
    id: "refunded",
    header: refundedHeader,
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums text-muted-foreground">
        {formatMoney(row.refundedAmount, row.currency, locale)}
      </span>
    ),
  },
  {
    id: "status",
    header: salesHeader("status"),
    cell: (row, { locale }) => statusCell(row, locale),
  },
  {
    id: "date",
    header: salesHeader("date"),
    sortable: true,
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-muted-foreground">{dateCell(row.date, { locale, calendar })}</span>
    ),
  },
];

// --- Vendor (PURCHASE) credit notes -----------------------------------------
const purchaseHeader = (key: keyof typeof en.purchases.list.columns) => ({
  en: en.purchases.list.columns[key],
  ar: ar.purchases.list.columns[key],
});

export const vendorCreditNoteColumns: Column<InvoiceRow>[] = [
  {
    id: "ref",
    header: purchaseHeader("ref"),
    sortable: true,
    cell: (row) => (
      <Link
        href={`/invoices/purchases/${row.id}`}
        className="font-mono text-xs hover:underline"
      >
        {row.ref}
      </Link>
    ),
  },
  {
    id: "vendorRef",
    header: purchaseHeader("vendorRef"),
    cell: (row) => (
      <span className="font-mono text-xs text-muted-foreground">{row.vendorRef ?? dash}</span>
    ),
  },
  {
    id: "vendor",
    header: purchaseHeader("vendor"),
    cell: (row) => (
      <Link href={`/third-parties/${row.customerId}`} className="hover:underline">
        {row.customer.name}
      </Link>
    ),
  },
  {
    id: "credits",
    header: creditsHeader,
    cell: (row) =>
      row.credits ? (
        <Link
          href={`/invoices/purchases/${row.credits.id}`}
          className="font-mono text-xs text-muted-foreground hover:underline"
        >
          {row.credits.vendorRef ?? row.credits.ref}
        </Link>
      ) : (
        dash
      ),
  },
  {
    id: "total",
    header: purchaseHeader("total"),
    align: "end",
    sortable: true,
    cell: (row, { locale }) => (
      <span className="tabular-nums">{formatMoney(row.total, row.currency, locale)}</span>
    ),
  },
  {
    id: "status",
    header: purchaseHeader("status"),
    cell: (row, { locale }) => statusCell(row, locale),
  },
  {
    id: "date",
    header: purchaseHeader("date"),
    sortable: true,
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-muted-foreground">{dateCell(row.date, { locale, calendar })}</span>
    ),
  },
];

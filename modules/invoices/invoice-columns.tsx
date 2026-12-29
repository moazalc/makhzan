import Link from "next/link";
import { ReceiptText } from "lucide-react";
import type { Column, DateContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { worthInMain } from "@/lib/main-money";
import { MoneyPair } from "@/components/ui/money-pair";
import { decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InvoiceRow } from "./service";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import { fill } from "@/components/dashboard/format";
import type { DueState } from "./party-aging";
import { cn } from "@/lib/utils";
import { StatusBadge } from "@/components/ui/status-badge";
import { paymentDocTone } from "./status-tone";

const header = (key: keyof typeof en.invoices.list.columns) => ({
  en: en.invoices.list.columns[key],
  ar: ar.invoices.list.columns[key],
});

const statusLabel = (v: InvoiceRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).invoices.list.status[v];

function dateCell(d: Date, ctx: DateContext) {
  return <DateText value={d} ctx={ctx} />;
}

/**
 * A row may carry its due state, worked out by the page against the grace
 * period (which a column cannot know). Without it the Due column shows the
 * bare date.
 */
type Row = InvoiceRow & { due?: DueState };

export const invoiceColumns: Column<Row>[] = [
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
    cell: (row) => (
      <Link href={`/third-parties/${row.customerId}`} className="hover:underline">
        {row.customer.name}
      </Link>
    ),
    exportValue: (row) => row.customer.name,
  },
  {
    id: "total",
    header: header("total"),
    align: "end",
    sortable: true,
    cell: (row, ctx) => <MoneyPair amount={row.total} currency={row.currency} main={row.totalMain} ctx={ctx} />,
    exportValue: (row) => decimalToNumber(row.total),
    exportFormat: "money",
  },
  {
    // What is still owed, not what came in: "paid 1,000" does not say whether
    // that settles it. Credit notes count against it, as on the invoice page.
    id: "remaining",
    header: header("remaining"),
    align: "end",
    cell: (row, ctx) => {
      if (row.status === "DRAFT" || row.status === "CANCELLED") {
        return <span className="text-muted-foreground">—</span>;
      }
      const left = invoiceRemaining(row);
      return (
        <MoneyPair
          amount={left}
          currency={row.currency}
          main={worthInMain(left, ctx.perMain[row.currency])}
          ctx={ctx}
          className={cn(
            left.isZero() ? "text-muted-foreground" : row.due?.kind === "late" && "font-medium text-destructive",
          )}
        />
      );
    },
    exportValue: (row) => decimalToNumber(invoiceRemaining(row)),
    exportFormat: "money",
  },
  {
    // Where the money went: each account once, then one voucher button per
    // payment — the سند is what a customer asks for, and it is one click from
    // the list rather than three.
    id: "paidTo",
    header: header("paidTo"),
    cell: (row, { locale }) => {
      if (row.allocations.length === 0) return <span className="text-muted-foreground">—</span>;
      const t = (locale === "ar" ? ar : en).invoices.list.columns;
      return (
        <span className="flex flex-col gap-1">
          <span className="text-sm">{paidToAccounts(row, locale).join("، ")}</span>
          <span className="flex flex-wrap gap-1">
            {row.allocations.map((a) => a.cashTxn && (
              <Link
                key={a.id}
                href={`/banking/transactions/${a.cashTxnId}/voucher`}
                target="_blank"
                rel="noreferrer"
                title={fill(t.voucher, { ref: a.cashTxn.ref ?? "" })}
                className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-ring hover:text-foreground"
              >
                <ReceiptText className="size-3" aria-hidden />
                {a.cashTxn.ref ?? "—"}
              </Link>
            ))}
          </span>
        </span>
      );
    },
    exportValue: (row, { locale }) => paidToAccounts(row, locale).join(", ") || null,
  },
  {
    id: "due",
    header: header("due"),
    cell: (row, ctx) => {
      if (!row.dueDate || row.status === "DRAFT") return <span className="text-muted-foreground">—</span>;
      const late = row.due?.kind === "late" ? row.due.days : null;
      return (
        <span className="whitespace-nowrap">
          <span className={cn(late === null && "text-muted-foreground")}>{dateCell(row.dueDate, ctx)}</span>
          {late !== null && (
            <span className="ms-2 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
              {fill((ctx.locale === "ar" ? ar : en).invoices.sale.daysLate, { n: String(late) })}
            </span>
          )}
        </span>
      );
    },
    exportValue: (row) => row.dueDate ?? "",
    exportFormat: "date",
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

/** The accounts an invoice was paid into, each named once, in payment order. */
function paidToAccounts(row: Row, locale: "en" | "ar"): string[] {
  const names = row.allocations.flatMap(({ cashTxn }) =>
    cashTxn ? [locale === "en" ? (cashTxn.account.nameEn ?? cashTxn.account.name) : cashTxn.account.name] : [],
  );
  return [...new Set(names)];
}

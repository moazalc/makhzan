import Link from "next/link";
import type { Column, DateContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { worthInMain } from "@/lib/main-money";
import { MoneyPair } from "@/components/ui/money-pair";
import { decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InvoiceRow } from "./service";
import { StatusBadge } from "@/components/ui/status-badge";
import { paymentDocTone } from "./status-tone";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import { fill } from "@/components/dashboard/format";
import type { DueState } from "./party-aging";
import { cn } from "@/lib/utils";

const header = (key: keyof typeof en.purchases.list.columns) => ({
  en: en.purchases.list.columns[key],
  ar: ar.purchases.list.columns[key],
});

const statusLabel = (v: InvoiceRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).purchases.list.status[v];

function dateCell(d: Date, ctx: DateContext) {
  return <DateText value={d} ctx={ctx} />;
}

/** One container on a bill, and the cost documents that named it. */
export type BillContainer = { no: string; ids: string[] };

/**
 * The containers a bill arrived in, deduped and in cost-document order.
 *
 * A purchase carries `landedCosts[]`, not one landed cost, and each one names
 * an OPTIONAL container: freight and customs on the same container are two
 * documents, and a cost can be entered before the container number is known.
 * So the register's cell is 0..n numbers, not a field. Each keeps the ids of
 * every document that named it, because that is what decides where it links.
 */
export function containerNumbers(row: {
  landedCosts: { id: string; containerNo: string | null }[];
}): BillContainer[] {
  const byNumber = new Map<string, BillContainer>();
  for (const { id, containerNo } of row.landedCosts) {
    if (containerNo === null) continue;
    const seen = byNumber.get(containerNo);
    if (seen) seen.ids.push(id);
    else byNumber.set(containerNo, { no: containerNo, ids: [id] });
  }
  return [...byNumber.values()];
}

/**
 * Where a container number points.
 *
 * One cost document is that document. SEVERAL is a shipment with no single
 * document to open — freight and customs are two bills for one container — so
 * rather than pick one of them arbitrarily the link opens the landed-cost
 * register searched by the container, which already matches on `containerNo`,
 * and the reader sees every cost against it.
 */
export function containerHref(container: BillContainer): string {
  if (container.ids.length === 1) return `/invoices/purchases/landed-costs/${container.ids[0]}`;
  return `/invoices/purchases/landed-costs?${new URLSearchParams({ q: container.no })}`;
}

/**
 * A row may carry its due state, worked out by the page against the grace
 * period (which a column cannot know). Without it — the party page's tab —
 * the Due column shows the bare date.
 */
type Row = InvoiceRow & { due?: DueState };

export const vendorInvoiceColumns: Column<Row>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    // Credit notes share this register; their total reads like an ordinary bill.
    cell: (row, { locale }) => (
      <span className="flex items-center gap-2">
        <Link href={`/invoices/purchases/${row.id}`} className="font-mono text-xs hover:underline">
          {row.ref}
        </Link>
        {row.type === "CREDIT_NOTE" && (
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-medium text-destructive">
            {(locale === "ar" ? ar : en).invoices.creditNote.badge}
          </span>
        )}
      </span>
    ),
    exportValue: (row) => row.ref,
  },
  {
    id: "vendorRef",
    header: header("vendorRef"),
    cell: (row) => (
      <span className="font-mono text-xs text-muted-foreground">{row.vendorRef ?? "—"}</span>
    ),
    exportValue: (row) => row.vendorRef,
  },
  {
    id: "containerNo",
    header: header("containerNo"),
    // Stacked rather than truncated to a "+n": the register is read down the
    // shipment column, and showing one of a bill's two containers would read
    // as a bill with one container. Each is a link, so a multi-container bill
    // opens the shipment you meant instead of the invoice the row points at —
    // the row's own navigation already stands aside for an anchor.
    cell: (row) => {
      const containers = containerNumbers(row);
      if (containers.length === 0)
        return <span className="font-mono text-xs text-muted-foreground">—</span>;
      return (
        <span className="flex flex-col items-start gap-0.5 whitespace-nowrap">
          {containers.map((container) => (
            <Link
              key={container.no}
              href={containerHref(container)}
              className="font-mono text-xs hover:underline"
            >
              {container.no}
            </Link>
          ))}
        </span>
      );
    },
    // A spreadsheet cell cannot stack, so the sheet gets them on one line.
    exportValue: (row) => containerNumbers(row).map((c) => c.no).join(", "),
  },
  {
    id: "vendor",
    header: header("vendor"),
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
    // What is still to pay, not what went out — the sales register's rule.
    // Credit notes count against it, as on the bill's own page.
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

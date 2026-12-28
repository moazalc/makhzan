import Link from "next/link";
import type { ThirdParty } from "@/lib/generated/prisma/client";
import { Badge } from "@/components/ui/badge";
import type { Column } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { moneyText } from "@/components/ui/money-pair";
import { formatMoney } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { Locale } from "@/lib/i18n/config";
import { ThirdPartyRowActions } from "./components/third-party-row-actions";
import type { PartyFigures } from "./service";

// Column labels reuse the dictionaries so headers/enum labels stay in one place.
const dict: Record<Locale, typeof en.thirdParties> = {
  en: en.thirdParties,
  ar: ar.thirdParties,
};
const header = (key: keyof typeof en.thirdParties.columns) => ({
  en: en.thirdParties.columns[key],
  ar: ar.thirdParties.columns[key],
});

/**
 * A row of the address book (2026-09-22 redesign): the party, plus the money
 * beside it — what they owe, what we owe, what is late, when they last
 * traded — worked out by the page for the rows on screen (listPartyFigures).
 * Without `figures` the money columns read empty.
 */
export type ThirdPartyListRow = ThirdParty & { figures?: PartyFigures };

const DAY_MS = 86_400_000;
export const kindLabel = (row: ThirdParty, locale: Locale) =>
  row.kind === "COMPANY" ? dict[locale].kind.company : dict[locale].kind.individual;

function balanceLines(row: ThirdPartyListRow, locale: Locale, money: (v: string, currency: string) => string) {
  const f = row.figures;
  if (!f) return [];
  return [
    ...f.receivable.map((b) => ({
      key: `r-${b.currency}`,
      text: fill(dict[locale].list.owesYou, { amount: money(b.balance, b.currency) }),
      owed: true,
    })),
    ...f.payable.map((b) => ({
      key: `p-${b.currency}`,
      text: fill(dict[locale].list.youOwe, { amount: money(b.balance, b.currency) }),
      owed: false,
    })),
  ];
}

export const thirdPartyColumns: Column<ThirdPartyListRow>[] = [
  {
    id: "name",
    header: header("name"),
    sortable: true,
    // Code, type and city under the name: nobody reads them down a column, and
    // they were three of the list's seven.
    cell: (row, { locale }) => (
      <div>
        <Link href={`/third-parties/${row.id}`} className="font-medium hover:underline">
          {row.displayName ?? row.name}
        </Link>
        <div className="text-xs text-muted-foreground">
          <span className="font-mono">{row.code}</span> · {kindLabel(row, locale)}
          {row.city && <> · {row.city}</>}
        </div>
      </div>
    ),
    exportValue: (row) => row.displayName ?? row.name,
  },
  {
    id: "roles",
    header: header("roles"),
    cell: (row, { locale }) => (
      <div className="flex gap-1">
        {row.isCustomer && <Badge>{dict[locale].role.customer}</Badge>}
        {row.isVendor && <Badge variant="outline">{dict[locale].role.vendor}</Badge>}
      </div>
    ),
    // Both roles are possible, so the export joins them rather than picking one.
    exportValue: (row, { locale }) =>
      [row.isCustomer ? dict[locale].role.customer : null, row.isVendor ? dict[locale].role.vendor : null]
        .filter(Boolean)
        .join(" / "),
  },
  {
    // The number you ring — a mobile first, it is the one that gets answered.
    id: "contact",
    header: header("contact"),
    cell: (row) => {
      const number = row.mobile ?? row.phone;
      return number ? (
        <a href={`tel:${number}`} className="whitespace-nowrap tabular-nums hover:underline">
          <bdi dir="ltr">{number}</bdi>
        </a>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
    },
    exportValue: (row) => row.mobile ?? row.phone,
  },
  {
    id: "balance",
    header: header("balance"),
    align: "end",
    cell: (row, ctx) => {
      const lines = balanceLines(row, ctx.locale, (v, c) => moneyText(v, c, ctx));
      if (lines.length === 0) return <span className="text-muted-foreground">—</span>;
      return (
        <div className="whitespace-nowrap tabular-nums">
          {lines.map((l) => (
            <div key={l.key} className={l.owed ? "font-medium" : "text-muted-foreground"}>
              {l.text}
            </div>
          ))}
        </div>
      );
    },
    exportValue: (row, { locale }) => balanceLines(row, locale, (v, c) => formatMoney(v, c, locale)).map((l) => l.text).join(" / "),
  },
  {
    id: "late",
    header: header("late"),
    cell: (row, { locale }) => {
      const late = row.figures?.late;
      if (!late) return <span className="text-muted-foreground">—</span>;
      const days = Math.max(0, Math.floor((Date.now() - late.oldestDue.getTime()) / DAY_MS));
      return (
        <Link
          href={`/invoices?customerId=${row.id}&view=late`}
          className="whitespace-nowrap rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive hover:underline"
        >
          {fill(dict[locale].list.lateInvoices, { n: String(late.count), days: String(days) })}
        </Link>
      );
    },
    exportValue: (row) => row.figures?.late?.count ?? 0,
  },
  {
    id: "lastInvoice",
    header: header("lastInvoice"),
    cell: (row, ctx) =>
      row.figures?.lastInvoiceAt ? (
        <DateText
          value={row.figures.lastInvoiceAt}
          ctx={ctx}
          className="whitespace-nowrap text-muted-foreground"
        />
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    exportValue: (row) => row.figures?.lastInvoiceAt ?? "",
    exportFormat: "date",
  },
  {
    id: "actions",
    header: header("actions"),
    align: "end",
    cell: (row) => <ThirdPartyRowActions id={row.id} status={row.status} />,
  },
];

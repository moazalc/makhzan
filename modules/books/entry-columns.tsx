import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatMoney, formatNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { EntryDetail, EntryRow } from "./queries";
import { sourceLabel } from "./filters";
import { inCurrency, usd } from "./format";
import type { SourceLink } from "./sources";

const manualLabel = (locale: "en" | "ar") => (locale === "ar" ? ar : en).books.manual.manualSource;
const reversalLabel = (locale: "en" | "ar") => (locale === "ar" ? ar : en).books.manual.reversalSource;

/** The label of an entry with no source document, chosen from its kind; null when it has none. */
export function sourcelessLabel(kind: string | null | undefined, locale: "en" | "ar"): string | null {
  if (kind === "MANUAL") return manualLabel(locale);
  if (kind === "REVERSAL") return reversalLabel(locale);
  return null;
}

const header = (key: keyof typeof en.books.entry) => ({ en: en.books.entry[key], ar: ar.books.entry[key] });

/** The document an entry came from: its type, then its reference as a link when it has a page. */
export function SourceCell({
  type,
  link,
  locale,
  kind: entryKind,
}: {
  type: string | null;
  link: SourceLink | null;
  locale: "en" | "ar";
  /** A manual entry, or the reversal of one, has no source; it reads "Manual entry" / "Manual entry reversal" instead of an empty cell (Decision 17). */
  kind?: string;
}) {
  const own = !type ? sourcelessLabel(entryKind, locale) : null;
  if (own) return <span className="text-muted-foreground">{own}</span>;
  if (!type || !link) return <span className="text-muted-foreground">—</span>;
  const kind = sourceLabel(type)[locale];
  const ref = link.label === type ? null : link.label;
  return (
    <span className="whitespace-nowrap">
      <span className="text-muted-foreground">{kind}</span>
      {ref &&
        (link.href ? (
          <Link href={link.href} className="ms-2 font-mono text-xs text-primary hover:underline">
            {ref}
          </Link>
        ) : (
          <span className="ms-2 font-mono text-xs">{ref}</span>
        ))}
    </span>
  );
}

export const entryColumns = (main: string): Column<EntryRow>[] => [
  {
    id: "number",
    header: { en: "Entry", ar: "القيد" },
    sortable: true,
    cell: (row) => (
      <Link href={`/books/journal/${row.id}`} className="font-mono text-xs text-primary hover:underline">
        {row.number}
      </Link>
    ),
    exportValue: (row) => row.number,
  },
  {
    id: "date",
    header: header("date"),
    sortable: true,
    cell: (row, ctx) => (
      <span className="whitespace-nowrap text-muted-foreground">
        <DateText value={row.date} ctx={ctx} />
      </span>
    ),
    exportValue: (row) => row.date,
    exportFormat: "date",
  },
  {
    id: "kind",
    header: header("kind"),
    cell: (row, { locale }) => (locale === "ar" ? ar : en).books.kind[row.kind],
    exportValue: (row, { locale }) => (locale === "ar" ? ar : en).books.kind[row.kind],
  },
  {
    id: "source",
    header: header("source"),
    cell: (row, { locale }) => <SourceCell type={row.sourceType} link={row.source} locale={locale} kind={row.kind} />,
    exportValue: (row, { locale }) =>
      !row.sourceType
        ? sourcelessLabel(row.kind, locale)
        : [sourceLabel(row.sourceType)[locale], row.source?.label !== row.sourceType ? row.source?.label : null].filter(Boolean).join(" "),
  },
  {
    id: "reason",
    header: header("reason"),
    cell: (row) => row.reason ?? "",
    exportValue: (row) => row.reason,
  },
  {
    id: "total",
    header: { en: `Total (${main})`, ar: `الإجمالي (${main})` },
    align: "end",
    cell: (row, { locale }) => usd(row.totalMain, locale),
    exportValue: (row) => Number(row.totalMain.toFixed(2)),
    exportFormat: "money",
  },
];

type EntryLine = EntryDetail["lines"][number];

/** An entry's lines on its own page. */
export const entryLineColumns = (main: string): Column<EntryLine>[] => [
  {
    id: "account",
    header: header("account"),
    cell: (line, { locale }) => (
      <Link href={`/books/accounts/${line.account.id}`} className="text-primary hover:underline">
        <span className="me-2 font-mono text-xs">{line.account.code}</span>
        {locale === "ar" ? line.account.name : (line.account.nameEn ?? line.account.name)}
      </Link>
    ),
  },
  {
    id: "debit",
    header: inCurrency(header("debit"), main),
    align: "end",
    cell: (line, { locale }) => (line.debitMain.gt(0) ? usd(line.debitMain, locale) : ""),
  },
  {
    id: "credit",
    header: inCurrency(header("credit"), main),
    align: "end",
    cell: (line, { locale }) => (line.creditMain.gt(0) ? usd(line.creditMain, locale) : ""),
  },
  {
    id: "held",
    header: header("held"),
    align: "end",
    cell: (line, { locale }) => formatMoney(line.amount, line.currency, locale),
  },
  {
    id: "rate",
    header: header("rate"),
    align: "end",
    cell: (line, { locale, mainCurrency }) => (line.currency === mainCurrency ? "" : formatNumber(line.rate, locale, { maximumFractionDigits: 6 })),
  },
  {
    id: "tags",
    header: header("tags"),
    cell: (line) => {
      const tags: { href: string; label: string }[] = [];
      if (line.counterparty) tags.push({ href: `/third-parties/${line.counterparty.id}`, label: line.counterparty.name });
      if (line.product) tags.push({ href: `/products/${line.product.id}`, label: line.product.ref });
      if (line.warehouse) tags.push({ href: `/products/warehouses/${line.warehouse.id}`, label: line.warehouse.name });
      if (line.bankAccount) tags.push({ href: `/banking/${line.bankAccount.id}`, label: line.bankAccount.name });
      if (line.employee) tags.push({ href: `/banking/employees/${line.employee.id}`, label: line.employee.name });
      return (
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {tags.map((t) => (
            <Link key={t.href} href={t.href} className="text-primary hover:underline">
              {t.label}
            </Link>
          ))}
        </span>
      );
    },
  },
];

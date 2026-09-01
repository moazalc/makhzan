import Link from "next/link";
import type { Column, CellContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { SettlementRow } from "./settlements";

const header = (key: keyof typeof en.banking.settlement.columns) => ({
  en: en.banking.settlement.columns[key],
  ar: ar.banking.settlement.columns[key],
});

const directions = {
  en: { RECEIVABLE: en.banking.settlement.receivable, PAYABLE: en.banking.settlement.payable },
  ar: { RECEIVABLE: ar.banking.settlement.receivable, PAYABLE: ar.banking.settlement.payable },
};

function dateCell(d: Date, ctx: CellContext) {
  return <DateText value={d} ctx={ctx} />;
}

/**
 * A settlement's two legs, each read as "which party, on which side".
 *
 * The direction is on the row rather than implied, because a settlement between
 * the same two names means completely different things depending on it, and the
 * list is where someone scans for the one they half-remember.
 */
function leg(name: string, direction: "RECEIVABLE" | "PAYABLE", locale: "en" | "ar") {
  return (
    <span className="flex flex-col">
      <span>{name}</span>
      <span className="text-xs text-muted-foreground">{directions[locale][direction]}</span>
    </span>
  );
}

export const settlementColumns: Column<SettlementRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => (
      <Link
        href={`/banking/settlements/${row.id}`}
        className="font-mono text-xs text-primary hover:underline"
      >
        {row.ref}
      </Link>
    ),
    exportValue: (row) => row.ref,
  },
  {
    id: "from",
    header: header("from"),
    cell: (row, { locale }) =>
      leg(row.fromParty.displayName ?? row.fromParty.name, row.fromDirection, locale),
    exportValue: (row) => row.fromParty.displayName ?? row.fromParty.name,
  },
  {
    id: "to",
    header: header("to"),
    cell: (row, { locale }) =>
      leg(row.toParty.displayName ?? row.toParty.name, row.toDirection, locale),
    exportValue: (row) => row.toParty.displayName ?? row.toParty.name,
  },
  {
    id: "amount",
    header: header("amount"),
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums">{formatMoney(row.fromAmount, row.fromCurrency, locale)}</span>
    ),
    exportValue: (row) => Number(row.fromAmount),
    exportFormat: "money",
  },
  {
    id: "received",
    header: header("received"),
    align: "end",
    // Only worth a second figure when the currencies differ; otherwise it is
    // the same number twice.
    cell: (row, { locale }) =>
      row.fromCurrency === row.toCurrency ? null : (
        <span className="tabular-nums">{formatMoney(row.toAmount, row.toCurrency, locale)}</span>
      ),
    exportValue: (row) => Number(row.toAmount),
    exportFormat: "money",
  },
  {
    id: "valueDate",
    header: header("date"),
    sortable: true,
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {dateCell(row.valueDate, { locale, calendar })}
      </span>
    ),
    exportValue: (row) => row.valueDate,
    exportFormat: "date",
  },
];

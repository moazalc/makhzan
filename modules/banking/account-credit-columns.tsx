import type { Column, CellContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { Badge } from "@/components/ui/badge";
import { formatMoney, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { CreditEntryRow } from "./service";

// Columns for the per-account الآجل tab — credit-ledger entries this account's
// cash movements settled.
const txnCols = { en: en.banking.txn.columns, ar: ar.banking.txn.columns };
const entryType = { en: en.banking.creditEntryType, ar: ar.banking.creditEntryType };
const directions = { en: en.banking.credit.directions, ar: ar.banking.credit.directions };

function dateCell(d: Date, ctx: CellContext) {
  return <DateText value={d} ctx={ctx} />;
}

export const accountCreditColumns: Column<CreditEntryRow>[] = [
  {
    id: "date",
    header: { en: txnCols.en.date, ar: txnCols.ar.date },
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {dateCell(row.valueDate, { locale, calendar })}
      </span>
    ),
    exportValue: (row) => row.valueDate,
    exportFormat: "date",
  },
  {
    id: "counterparty",
    header: { en: txnCols.en.counterparty, ar: txnCols.ar.counterparty },
    cell: (row) => row.counterparty.name,
    exportValue: (row) => row.counterparty.name,
  },
  {
    id: "type",
    header: { en: txnCols.en.type, ar: txnCols.ar.type },
    cell: (row, { locale }) => entryType[locale][row.type],
    exportValue: (row, { locale }) => entryType[locale][row.type],
  },
  {
    id: "direction",
    header: { en: "Direction", ar: "الاتجاه" },
    cell: (row, { locale }) => (
      <Badge variant="outline" className="text-[10px]">
        {directions[locale][row.direction]}
      </Badge>
    ),
    exportValue: (row, { locale }) => directions[locale][row.direction],
  },
  {
    id: "amount",
    header: { en: txnCols.en.amount, ar: txnCols.ar.amount },
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums font-medium">
        {formatMoney(row.amountDelta, row.currency, locale)}
      </span>
    ),
    exportValue: (row) => decimalToNumber(row.amountDelta),
    exportFormat: "money",
  },
  {
    id: "balance",
    header: { en: txnCols.en.balance, ar: txnCols.ar.balance },
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums text-muted-foreground">
        {formatMoney(row.balanceAfter, row.currency, locale)}
      </span>
    ),
    exportValue: (row) => decimalToNumber(row.balanceAfter),
    exportFormat: "money",
  },
];

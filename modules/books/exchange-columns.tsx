import type { Column } from "@/components/data-table/types";
import { decimalToNumber, formatDate, formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { cn } from "@/lib/utils";
import { sourceLabel } from "./source-labels";
import type { ExchangeRow } from "./exchange-report";

const header = (key: keyof typeof en.reports.exchange.columns) => ({
  en: en.reports.exchange.columns[key],
  ar: ar.reports.exchange.columns[key],
});

export function exchangeColumns(currency: string): Column<ExchangeRow>[] {
  return [
    { id: "label", header: header("label"), cell: (r) => r.label, exportValue: (r) => r.label },
    {
      id: "date",
      header: header("date"),
      cell: (r, ctx) => (r.date ? formatDate(r.date, ctx) : ""),
      exportValue: (r) => r.date,
      exportFormat: "date",
    },
    {
      id: "what",
      header: header("what"),
      cell: (r, { locale }) => (r.sourceType ? sourceLabel(r.sourceType)[locale] : ""),
      exportValue: (r, { locale }) => (r.sourceType ? sourceLabel(r.sourceType)[locale] : ""),
    },
    {
      id: "gain",
      header: header("gain"),
      align: "end",
      cell: (r, { locale }) => (
        <span className={cn(Number(r.gain) > 0 && "text-success", Number(r.gain) < 0 && "text-destructive")}>
          {formatMoney(r.gain, currency, locale)}
        </span>
      ),
      exportValue: (r) => decimalToNumber(r.gain),
      exportFormat: "money",
    },
  ];
}

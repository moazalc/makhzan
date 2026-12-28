import type { Column } from "@/components/data-table/types";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { Locale } from "@/lib/i18n/config";
import { formatNumber } from "@/lib/format";
import { DateText } from "@/components/ui/date-text";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ExchangeRateRow } from "./service";
import { CorrectRateDialog } from "./components/correct-rate-dialog";

const dict: Record<Locale, typeof en.money> = { en: en.money, ar: ar.money };

/**
 * Rate history. Rendered through StaticTable, not DataTable: it is a fixed
 * in-page history of a few dozen rows, with no search or paging to justify.
 */
export function exchangeRateColumns(
  baseCurrency: string,
  canManage = false,
): Column<ExchangeRateRow>[] {
  const columns: Column<ExchangeRateRow>[] = [
    {
      id: "effectiveFrom",
      header: { en: "Effective from", ar: "ساري من" },
      // With the time: a day can hold several rates.
      cell: (row, ctx) => <DateText value={row.effectiveFrom} ctx={ctx} timeStyle="short" />,
    },
    {
      id: "currency",
      header: { en: "Currency", ar: "العملة" },
      cell: (row) => row.currency,
    },
    {
      id: "rateToBase",
      header: { en: "Rate", ar: "السعر" },
      align: "end",
      // Six decimals, not two: a rate is not money, and rounding 9.4375 to 9.44
      // in the one table whose job is to show the rate would be absurd.
      cell: (row, { locale }) => {
        const rate = (value: string) => formatNumber(value, locale, { maximumFractionDigits: 6 });
        const t = dict[locale].rates;
        return (
          <span className="flex flex-col items-end">
            {/* A corrected rate is struck through: it is history, and no
                lookup uses it any more. */}
            <span className={row.correctedTo ? "text-muted-foreground line-through" : undefined}>
              1 {row.currency} = {rate(row.rateToBase)} {baseCurrency}
            </span>
            {/* From when the dollar also had a bank rate. Nothing uses it now. */}
            {row.type === "BANK" && (
              <span className="text-xs text-muted-foreground">{t.typeBank}</span>
            )}
            {row.correctedTo && (
              <span className="text-xs text-muted-foreground">
                {t.correctedTo.replace("{rate}", rate(row.correctedTo))}
              </span>
            )}
            {row.corrects && (
              <span className="text-xs text-muted-foreground">
                {t.correctionOf.replace("{rate}", rate(row.corrects))}
              </span>
            )}
          </span>
        );
      },
    },
    {
      id: "note",
      header: { en: "Note", ar: "ملاحظة" },
      cell: (row) => row.note ?? "—",
    },
    {
      id: "userName",
      header: { en: "Entered by", ar: "أدخلها" },
      // No chip on a system entry: an initials bubble reading "?" beside
      // "System entry" is noise, not information.
      cell: (row, { locale }) =>
        row.userName ? (
          <span className="flex items-center gap-2">
            <UserAvatar id={row.userId} name={row.userName} imagePath={row.userImagePath} />
            {row.userName}
          </span>
        ) : (
          dict[locale].rates.systemEntry
        ),
    },
  ];
  if (!canManage) return columns;
  return [
    ...columns,
    {
      id: "correct",
      header: { en: "", ar: "" },
      align: "end",
      // A corrected row is history; its correction carries the button.
      cell: (row) =>
        row.correctedTo || row.type === "BANK" ? null : <CorrectRateDialog rateId={row.id} entered={row.rateToBase} />,
    },
  ];
}

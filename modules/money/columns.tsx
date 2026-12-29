import { isolateLtr } from "@/lib/bidi";
import type { Column } from "@/components/data-table/types";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { Locale } from "@/lib/i18n/config";
import { quoteRate } from "@/lib/cross-rate";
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
  mainCurrency: string,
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
      id: "type",
      header: { en: en.money.rates.fields.type, ar: ar.money.rates.fields.type },
      cell: (row, { locale }) => dict[locale].rates[row.type === "BANK" ? "typeBank" : "typeCash"],
    },
    {
      id: "rate",
      header: { en: "Rate", ar: "السعر" },
      align: "end",
      // Whichever way round reads as the bigger number, at six decimals, not two: a
      // rate is not money, and this is the one table whose job is to show it.
      cell: (row, { locale }) => {
        const rate = (value: string) => quoteRate(row.currency, mainCurrency, Number(value), locale, 6);
        const t = dict[locale].rates;
        return (
          <span className="flex flex-col items-end">
            {/* A corrected rate is struck through: it is history, and no
                lookup uses it any more. */}
            <span className={row.correctedTo ? "text-muted-foreground line-through" : undefined}>
              <bdi dir="ltr">{rate(row.rateToMain)}</bdi>
            </span>
            {row.correctedTo && (
              <span className="text-xs text-muted-foreground">
                {t.correctedTo.replace("{rate}", isolateLtr(rate(row.correctedTo)))}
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
        row.correctedTo ? null : (
          <CorrectRateDialog
            rateId={row.id}
            currency={row.currency}
            mainCurrency={mainCurrency}
            entered={row.rateToMain}
          />
        ),
    },
  ];
}

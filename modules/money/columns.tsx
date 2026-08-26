import type { Column } from "@/components/data-table/types";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { Locale } from "@/lib/i18n/config";
import { formatNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ExchangeRateRow } from "./service";

const dict: Record<Locale, typeof en.money> = { en: en.money, ar: ar.money };

/**
 * Rate history. Rendered through StaticTable, not DataTable: it is a fixed
 * in-page history of a few dozen rows, with no search or paging to justify.
 */
export function exchangeRateColumns(baseCurrency: string): Column<ExchangeRateRow>[] {
  return [
    {
      id: "effectiveFrom",
      header: { en: "Effective from", ar: "ساري من" },
      cell: (row) => row.effectiveFrom,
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
      cell: (row, { locale }) =>
        `1 ${row.currency} = ${formatNumber(row.rateToBase, locale, { maximumFractionDigits: 6 })} ${baseCurrency}`,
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
            <UserAvatar
              id={row.userId}
              name={row.userName}
              imagePath={row.userImagePath}
            />
            {row.userName}
          </span>
        ) : (
          dict[locale].rates.systemEntry
        ),
    },
  ];
}

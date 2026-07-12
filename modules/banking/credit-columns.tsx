import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { CreditBalanceRow } from "./service";

const header = (key: keyof typeof en.banking.credit.columns) => ({
  en: en.banking.credit.columns[key],
  ar: ar.banking.credit.columns[key],
});

const dirLabel = (v: CreditBalanceRow["direction"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).banking.credit.directions[v];

export const creditColumns: Column<CreditBalanceRow>[] = [
  {
    id: "counterparty",
    header: header("counterparty"),
    cell: (row) => (
      <Link
        href={`/third-parties/${row.counterparty.id}`}
        className="font-medium hover:underline"
      >
        {row.counterparty.name}
      </Link>
    ),
  },
  {
    id: "direction",
    header: header("direction"),
    cell: (row, { locale }) => (
      <Badge variant={row.direction === "RECEIVABLE" ? "secondary" : "outline"}>
        {dirLabel(row.direction, locale)}
      </Badge>
    ),
  },
  {
    id: "currency",
    header: header("currency"),
    cell: (row) => <span className="font-mono text-xs">{row.currency}</span>,
  },
  {
    id: "balance",
    header: header("balance"),
    align: "end",
    cell: (row, { locale }) => (
      <span
        className={cn(
          "tabular-nums font-medium",
          row.direction === "RECEIVABLE"
            ? "text-emerald-600 dark:text-emerald-500"
            : "text-destructive",
        )}
      >
        {formatMoney(row.balance, row.currency, locale)}
      </span>
    ),
  },
];

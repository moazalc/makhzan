import Link from "next/link";
import type { BankAccount } from "@/lib/generated/prisma/client";
import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { AccountRowActions } from "./components/account-row-actions";
import { AccountSwatch } from "./components/account-swatch";

const header = (key: keyof typeof en.banking.columns) => ({
  en: en.banking.columns[key],
  ar: ar.banking.columns[key],
});

const typeLabel = (v: BankAccount["type"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).banking.accountType[v];

const defaultLabel = { en: en.banking.default, ar: ar.banking.default };

export const accountColumns: Column<BankAccount>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => <span className="font-mono text-xs">{row.ref}</span>,
  },
  {
    id: "name",
    header: header("name"),
    sortable: true,
    cell: (row, { locale }) => (
      <span className="inline-flex items-center gap-2">
        <AccountSwatch color={row.color} locale={locale} />
        <Link href={`/banking/${row.id}`} className="font-medium hover:underline">
          {row.name}
        </Link>
        {row.isDefault && (
          <Badge variant="secondary" className="text-[10px]">
            {defaultLabel[locale]}
          </Badge>
        )}
      </span>
    ),
  },
  {
    id: "type",
    header: header("type"),
    cell: (row, { locale }) => (
      <span className="text-muted-foreground">{typeLabel(row.type, locale)}</span>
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
    sortable: true,
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums font-medium">
        {formatMoney(row.balance, row.currency, locale)}
      </span>
    ),
  },
  {
    id: "actions",
    header: header("actions"),
    align: "end",
    cell: (row) => <AccountRowActions id={row.id} status={row.status} />,
  },
];

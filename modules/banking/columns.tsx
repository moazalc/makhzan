import Link from "next/link";
import type { BankAccount } from "@/lib/generated/prisma/client";
import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { DateText } from "@/components/ui/date-text";
import { formatMoney } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { AccountRowActions } from "./components/account-row-actions";
import { AccountSwatch } from "./components/account-swatch";

const header = (key: keyof typeof en.banking.columns) => ({
  en: en.banking.columns[key],
  ar: ar.banking.columns[key],
});

const dict = { en, ar };

/**
 * An account row as the list shows it (2026-09-22 redesign): the stored
 * account, plus what moved through it this month and when it last moved —
 * worked out by the page for the rows on screen (see accountFlowsThisMonth).
 */
export type AccountListRow = BankAccount & {
  flow?: { inflow: string; outflow: string; lastAt: Date | null };
};

const isLow = (row: BankAccount) => row.minThreshold != null && row.balance.lessThan(row.minThreshold);

export const accountColumns: Column<AccountListRow>[] = [
  {
    id: "name",
    header: header("name"),
    sortable: true,
    // Ref and type sit under the name: nobody reads them down a column, and
    // they were two of the list's six columns.
    cell: (row, { locale }) => (
      <span className="flex items-start gap-2">
        <AccountSwatch color={row.color} locale={locale} className="mt-1.5" />
        <span>
          <span className="flex items-center gap-2">
            <Link href={`/banking/${row.id}`} className="font-medium hover:underline">
              {row.name}
            </Link>
            {row.isDefault && (
              <Badge variant="secondary" className="text-[10px]">
                {dict[locale].banking.default}
              </Badge>
            )}
          </span>
          <span className="block text-xs text-muted-foreground">
            <span className="font-mono">{row.ref}</span> · {dict[locale].banking.accountType[row.type]}
          </span>
        </span>
      </span>
    ),
  },
  {
    id: "balance",
    header: header("balance"),
    sortable: true,
    align: "end",
    // A till about to run dry says so on its own row — the threshold used to
    // show only as a badge on the account's own page.
    cell: (row, { locale }) => {
      const low = isLow(row);
      return (
        <span className="tabular-nums">
          <span className={cn("font-medium", low && "text-destructive")}>
            {formatMoney(row.balance, row.currency, locale)}
          </span>
          {low && (
            <span className="block text-xs text-destructive">
              {fill(dict[locale].banking.overview.alertBelow, {
                amount: formatMoney(row.minThreshold!, row.currency, locale),
              })}
            </span>
          )}
        </span>
      );
    },
  },
  {
    id: "inMonth",
    header: header("inMonth"),
    align: "end",
    cell: (row, { locale }) =>
      row.flow && Number(row.flow.inflow) > 0 ? (
        <span className="tabular-nums text-success">+{formatMoney(row.flow.inflow, row.currency, locale)}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "outMonth",
    header: header("outMonth"),
    align: "end",
    cell: (row, { locale }) =>
      row.flow && Number(row.flow.outflow) > 0 ? (
        <span className="tabular-nums">−{formatMoney(row.flow.outflow, row.currency, locale)}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "lastMovement",
    header: header("lastMovement"),
    cell: (row, ctx) =>
      row.flow?.lastAt ? (
        <DateText value={row.flow.lastAt} ctx={ctx} className="whitespace-nowrap text-muted-foreground" />
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "actions",
    header: header("actions"),
    align: "end",
    cell: (row) => <AccountRowActions id={row.id} status={row.status} />,
  },
];

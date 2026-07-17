import Link from "next/link";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/config";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { TransactionRow } from "../service";

// The cash-ledger rows a single doc (expense/loan/transfer) generated, shown on
// its detail page. A plain table — these lists are short — reusing the same
// type labels and signed-amount styling as the account ledger.
export function LedgerHistory({
  rows,
  locale,
}: {
  rows: TransactionRow[];
  locale: Locale;
}) {
  const t = (locale === "ar" ? ar : en).banking;
  const fmtDate = (d: Date) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d);

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-medium text-muted-foreground">{t.txn.history}</h2>
      {rows.length === 0 ? (
        <p className="rounded-lg ring-1 ring-foreground/10 p-4 text-sm text-muted-foreground">
          {t.txn.empty}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-foreground/10 text-start text-xs text-muted-foreground">
                <th className="p-3 text-start font-medium">{t.txn.columns.date}</th>
                <th className="p-3 text-start font-medium">{t.txn.columns.type}</th>
                <th className="p-3 text-start font-medium">{t.txn.columns.account}</th>
                <th className="p-3 text-end font-medium">{t.txn.columns.amount}</th>
                <th className="p-3 text-end font-medium">{t.txn.columns.balance}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const positive = row.amountDelta.greaterThanOrEqualTo(0);
                return (
                  <tr key={row.id} className="border-b border-foreground/5 last:border-0">
                    <td className="whitespace-nowrap p-3 text-muted-foreground">
                      {fmtDate(row.valueDate)}
                    </td>
                    <td className="p-3">{t.txnType[row.type]}</td>
                    <td className="p-3">
                      <Link href={`/banking/${row.account.id}`} className="hover:underline">
                        {row.account.name}
                      </Link>
                    </td>
                    <td
                      className={cn(
                        "p-3 text-end tabular-nums font-medium",
                        positive
                          ? "text-emerald-600 dark:text-emerald-500"
                          : "text-destructive",
                      )}
                    >
                      {positive ? "+" : "−"}
                      {formatMoney(row.amountDelta.abs(), row.account.currency, locale)}
                    </td>
                    <td className="p-3 text-end tabular-nums text-muted-foreground">
                      {formatMoney(row.balanceAfter, row.account.currency, locale)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

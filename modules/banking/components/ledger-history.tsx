import Link from "next/link";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { TransactionRow } from "../service";

// The cash-ledger rows a single doc (expense/loan/transfer) generated, shown on
// its detail page. A plain table — these lists are short — reusing the same
// type labels and signed-amount styling as the account ledger.
//
// Deliberately NO balance column. The stored `balanceAfter` is an insertion-order
// value and must not be displayed (see the schema comment on the field), and a
// computed running balance would be meaningless here: these rows are one
// document's payments and may span several accounts, so there is no single
// ledger for a balance to run along.
export function LedgerHistory({
  rows,
  locale,
  calendar,
}: {
  rows: TransactionRow[];
  locale: Locale;
  calendar: Calendar;
}) {
  const t = (locale === "ar" ? ar : en).banking;
  const fmtDate = (d: Date) => formatDate(d, { locale, calendar });

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-medium text-muted-foreground">{t.txn.history}</h2>
      {rows.length === 0 ? (
        <p className="rounded-lg bg-card p-4 ring-1 ring-border text-sm text-muted-foreground">
          {t.txn.empty}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg bg-card ring-1 ring-border">
          <table className="data-grid w-full text-base">
            <thead className="bg-muted text-foreground">
              <tr>
                <th className="px-4 py-3 text-start text-base font-semibold">{t.txn.columns.date}</th>
                <th className="px-4 py-3 text-start text-base font-semibold">{t.txn.columns.type}</th>
                <th className="px-4 py-3 text-start text-base font-semibold">{t.txn.columns.account}</th>
                <th className="px-4 py-3 text-end text-base font-semibold">{t.txn.columns.amount}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const positive = row.amountDelta.greaterThanOrEqualTo(0);
                return (
                  <tr key={row.id} className="border-t border-border">
                    <td className="whitespace-nowrap px-4 py-3.5 text-muted-foreground">
                      {fmtDate(row.valueDate)}
                    </td>
                    <td className="px-4 py-3.5">{t.txnType[row.type]}</td>
                    <td className="px-4 py-3.5">
                      <Link href={`/banking/${row.account.id}`} className="hover:underline">
                        {row.account.name}
                      </Link>
                    </td>
                    <td
                      className={cn(
                        "px-4 py-3.5 text-end tabular-nums font-medium",
                        positive
                          ? "text-success"
                          : "text-destructive",
                      )}
                    >
                      {positive ? "+" : "−"}
                      {formatMoney(row.amountDelta.abs(), row.account.currency, locale)}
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

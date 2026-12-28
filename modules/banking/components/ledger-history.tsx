import { MoneyPair } from "@/components/ui/money-pair";
import Link from "next/link";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CellContext } from "@/components/data-table/types";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { TransactionRow } from "../service";
import { TABLE, TABLE_FRAME, TABLE_HEAD, TD, TH, TR } from "@/components/data-table/table-chrome";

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
  ctx,
}: {
  rows: TransactionRow[];
  ctx: CellContext;
}) {
  const { locale, calendar } = ctx;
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
        <div className={TABLE_FRAME}>
          <table className={TABLE}>
            <thead className={TABLE_HEAD}>
              <tr>
                <th className={TH}>{t.txn.columns.date}</th>
                <th className={TH}>{t.txn.columns.type}</th>
                <th className={TH}>{t.txn.columns.account}</th>
                <th className={cn(TH, "text-end")}>{t.txn.columns.amount}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const positive = row.amountDelta.greaterThanOrEqualTo(0);
                return (
                  <tr key={row.id} className={TR}>
                    <td className={cn(TD, "whitespace-nowrap text-muted-foreground")}>
                      {fmtDate(row.valueDate)}
                    </td>
                    <td className={TD}>{t.txnType[row.type]}</td>
                    <td className={TD}>
                      <Link href={`/banking/${row.account.id}`} className="hover:underline">
                        {row.account.name}
                      </Link>
                    </td>
                    <td
                      className={cn(
                        TD, "text-end tabular-nums font-medium",
                        positive
                          ? "text-success"
                          : "text-destructive",
                      )}
                    >
                      <MoneyPair
                        amount={row.amountDelta.abs()}
                        currency={row.account.currency}
                        main={row.amountDeltaMain?.abs() ?? null}
                        ctx={ctx}
                        lead="own"
                        sign={positive ? "+" : "−"}
                        className="items-end"
                      />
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

import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import { formatMoney, formatNumber } from "@/lib/format";
import type { ExpenseSummary } from "@/modules/banking/reports";

// ---------------------------------------------------------------------------
// Expenses, beside gross margin.
//
// Here because "profits" does not survive contact with a page showing margin
// alone — the next question is always "where are my expenses?" — and answering
// it on the same screen is cheaper and safer than a second report that resolves
// its period slightly differently.
//
// The derived line is the delicate part. It is named "gross margin less
// recorded expenses" and carries its own caveat, permanently, in both
// languages. Makhzan is single-entry with no chart of accounts, so there is no
// accrual, no depreciation and no provision behind it. A line labelled "net
// profit" is one somebody eventually reconciles a tax return against, and the
// naming is the only thing standing between this panel and that.
// ---------------------------------------------------------------------------

export async function ExpensePanel({
  summary,
  marginBase,
  locale,
}: {
  summary: ExpenseSummary;
  /** The period's gross margin, or null when it could not be computed. */
  marginBase: string | null;
  locale: Locale;
}) {
  const dict = await getDictionary(locale);
  const t = dict.reports.salesMargin.expenses;
  const net = summary.marginLessExpenses(marginBase);

  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-medium">{t.title}</h2>

      {summary.rows.length === 0 ? (
        // A zero is a real answer, and saying so reads very differently from
        // an absent section — which looks like the app forgot to load it.
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <dl className="divide-y">
          {summary.rows.map((row) => (
            <div key={row.id} className="flex items-baseline justify-between gap-4 py-1.5">
              <dt className="text-sm">
                {row.label}
                <span className="ms-2 text-xs text-muted-foreground">
                  {formatNumber(row.count, locale)} · {t.count}
                </span>
              </dt>
              <dd className="text-sm tabular-nums">
                {formatMoney(row.amountBase, summary.baseCurrency, locale)}
              </dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-4 py-1.5 font-medium">
            <dt className="text-sm">{t.total}</dt>
            <dd className="text-sm tabular-nums">
              {formatMoney(summary.totalBase, summary.baseCurrency, locale)}
            </dd>
          </div>
        </dl>
      )}

      <div className="mt-4 border-t pt-3">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-sm font-medium">{t.net}</span>
          <span className="text-base font-semibold tabular-nums">
            {/* Null margin in, nothing out. Subtracting expenses from a margin
                that could not be computed would invent an authoritative-looking
                number out of a gap. */}
            {net === null ? "—" : formatMoney(net, summary.baseCurrency, locale)}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">{t.caveat}</p>
      </div>
    </section>
  );
}

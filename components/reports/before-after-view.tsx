import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { BeforeAfter } from "@/modules/reports/before-after";

// ---------------------------------------------------------------------------
// The switch to dollars, before and after — one view for the screen and the
// print sheet, so the paper the client signs off on is the page they read.
//
// Synchronous and given its strings: the print route renders it under the
// document's language, not the reader's. `print` swaps the app's theme tokens
// (which follow dark mode) for plain greys that survive a white sheet; the
// figures and their order are the same either way.
//
// Every unknown is a dash. `formatMoney` already renders null as "—", and a
// percentage goes through the same rule — nothing here turns an unknown into 0.
// ---------------------------------------------------------------------------

export function BeforeAfterView({
  data,
  locale,
  dict,
  print = false,
}: {
  data: BeforeAfter;
  locale: Locale;
  dict: Dictionary;
  print?: boolean;
}) {
  const t = dict.reports.beforeAfter;
  const lyd = data.baseCurrency;
  const usd = data.measureCurrency;
  const money = (value: string | null, currency: string) => formatMoney(value, currency, locale);
  const pct = (value: string | null) => (value === null ? "—" : `${formatNumber(value, locale)}%`);
  const muted = print ? "text-neutral-700" : "text-muted-foreground";
  const note = print
    ? "border-s-2 border-neutral-400 ps-2 text-[9pt] text-neutral-700"
    : "rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm";
  const tableClass = print ? "doc-table mt-4" : "w-full text-sm tabular-nums";
  const cell = print ? "" : "border-b px-3 py-2";
  const num = print ? "num" : "border-b px-3 py-2 text-end";
  const head = print ? "" : "border-b px-3 py-2 text-start font-medium text-muted-foreground";
  const headNum = print ? "num" : "border-b px-3 py-2 text-end font-medium text-muted-foreground";

  // Keyed by the row's id ("2026-05"), shown by its label.
  const row = (label: string, side: BeforeAfter["total"], className?: string, key: string = label) => (
    <tr key={key} className={className}>
      <td className={cell}>{label}</td>
      <td className={num}>{money(side.lyd.revenue, lyd)}</td>
      <td className={num}>{money(side.usd.revenue, usd)}</td>
      <td className={num}>{money(side.lyd.margin, lyd)}</td>
      <td className={num}>{pct(side.lyd.marginPct)}</td>
      <td className={num}>{money(side.usd.margin, usd)}</td>
      <td className={num}>{pct(side.usd.marginPct)}</td>
    </tr>
  );

  return (
    <div className={cn("space-y-4", print && "mt-3")}>
      <p className={cn(print ? "text-[10pt]" : "max-w-3xl text-sm", muted)}>{t.explanation}</p>

      {data.months.length === 0 ? (
        <p className={cn("py-10 text-center", muted)}>{dict.reports.empty_rows}</p>
      ) : (
        <div className={print ? undefined : "overflow-x-auto rounded-lg border"}>
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={head} />
                <th className={headNum}>{t.before}</th>
                <th className={headNum}>{t.after}</th>
                <th className={headNum} colSpan={2}>
                  {t.before}
                </th>
                <th className={headNum} colSpan={2}>
                  {t.after}
                </th>
              </tr>
              <tr>
                <th className={head}>{t.month}</th>
                <th className={headNum}>{t.sales.replace("{currency}", lyd)}</th>
                <th className={headNum}>{t.sales.replace("{currency}", usd)}</th>
                <th className={headNum}>{t.margin.replace("{currency}", lyd)}</th>
                <th className={headNum}>{t.marginPct}</th>
                <th className={headNum}>{t.margin.replace("{currency}", usd)}</th>
                <th className={headNum}>{t.marginPct}</th>
              </tr>
            </thead>
            <tbody>
              {data.months.map((month) => row(month.label, month, undefined, month.month))}
              {/* The last row of the body, not a <tfoot>: on paper a tfoot
                  repeats on every page, and a total at the foot of page 1
                  states something untrue. */}
              {row(dict.reports.totals, data.total, print ? "doc-total-row" : "font-semibold")}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {data.expenses && (
          <Block title={t.expenses} print={print}>
            <Pair label={t.expensesTotal} before={money(data.expenses.lyd, lyd)} after={money(data.expenses.usd, usd)} muted={muted} />
            <Pair
              label={t.marginLess}
              before={money(data.expenses.marginLessLyd, lyd)}
              after={money(data.expenses.marginLessUsd, usd)}
              muted={muted}
            />
          </Block>
        )}

        {data.stock && (
          <Block title={t.stock} print={print}>
            <Pair
              label={t.stockAtCost.replace("{currency}", lyd)}
              before={money(data.stock.lyd, lyd)}
              muted={muted}
            />
            <Pair label={t.stockAtCost.replace("{currency}", usd)} after={money(data.stock.usd, usd)} muted={muted} />
            <Pair label={t.stockUsdInLyd} after={money(data.stock.usdInLydToday, lyd)} muted={muted} />
            <p className={cn("text-xs", muted)}>
              {data.stock.cashRateToday === null
                ? t.noCashRate
                : t.cashRate
                    .replace("{rate}", formatNumber(data.stock.cashRateToday, locale, { maximumFractionDigits: 6 }))
                    .replace("{date}", data.stock.cashRateDate ?? "—")}
            </p>
          </Block>
        )}
      </div>

      {(data.coverage.lyd.total > 0 || data.coverage.usd.total > 0) && (
        <p role="note" className={note}>
          {t.coverage
            .replace("{lydCosted}", String(data.coverage.lyd.costed))
            .replace("{lydTotal}", String(data.coverage.lyd.total))
            .replace("{usdCosted}", String(data.coverage.usd.costed))
            .replace("{usdTotal}", String(data.coverage.usd.total))}
        </p>
      )}
      {data.unmeasured.documents > 0 && (
        <p role="note" className={note}>
          {dict.reports.unmeasured.replace("{n}", String(data.unmeasured.documents))}
        </p>
      )}
      {data.unmeasured.expenses > 0 && (
        <p role="note" className={note}>
          {t.unmeasuredExpenses.replace("{n}", String(data.unmeasured.expenses))}
        </p>
      )}
      {data.uncosted && (data.uncosted.lyd > 0 || data.uncosted.usd > 0) && (
        <p role="note" className={note}>
          {t.uncosted.replace("{lyd}", String(data.uncosted.lyd)).replace("{usd}", String(data.uncosted.usd))}
        </p>
      )}
    </div>
  );
}

function Block({ title, print, children }: { title: string; print: boolean; children: React.ReactNode }) {
  return (
    <section className={print ? "break-inside-avoid border border-neutral-300 p-3" : "space-y-2 rounded-lg border p-4"}>
      <h2 className={print ? "mb-2 text-[10pt] font-semibold" : "text-sm font-medium"}>{title}</h2>
      <dl className="space-y-1.5">{children}</dl>
    </section>
  );
}

/** One line of a block: what it is, the before figure, the after figure — either may be absent. */
function Pair({ label, before, after, muted }: { label: string; before?: string; after?: string; muted: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
      <dt className={cn("text-sm", muted)}>{label}</dt>
      <dd className="flex gap-4 text-sm font-medium tabular-nums">
        {before !== undefined && <span>{before}</span>}
        {after !== undefined && <span>{after}</span>}
      </dd>
    </div>
  );
}

import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
import { formatMoney } from "@/lib/format";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { settlementColumns } from "../settlement-columns";
import type { SettlementRow } from "../settlements";

/**
 * The payments tab, on both the sale and the purchase side.
 *
 * It used to be two stacked lists — credit notes above, payments below, each a
 * date at one end and a figure at the other. They are one table now, because a
 * settled document is read as a single history: what came in, what was credited
 * back, what was refunded, and what that leaves open. The footer is the reason
 * the merge was worth doing — two tables cannot be footed together, and
 * "settled vs remaining" is the figure anyone opening this tab is after.
 */
export async function InvoiceSettlements({
  rows,
  direction,
  currency,
  baseCurrency,
  showBase,
  showRates,
  settled,
  remaining,
  ratesToggle,
  undoDiscountsOf,
}: {
  rows: SettlementRow[];
  direction: "SALE" | "PURCHASE";
  /** The currency the page is stating its money in right now. */
  currency: string;
  baseCurrency: string;
  showBase: boolean;
  showRates: boolean;
  /** Everything that has come off the total, as the header counts it. */
  settled: number;
  remaining: number;
  /**
   * The rate/base checkbox, passed in rather than rendered here: it is a Client
   * Component and this one is not, and only the page knows whether the document
   * is in a currency where a rate column means anything.
   */
  ratesToggle?: React.ReactNode;
  /** The invoice whose late discounts the viewer may undo, if they may. */
  undoDiscountsOf?: string;
}) {
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.settlement;
  const columns = settlementColumns({ direction, currency, baseCurrency, showBase, showRates, undoDiscountsOf });

  // The footer's figures belong under the amount column, wherever it has ended
  // up: the rate columns are appended AFTER it, so counting from the left is
  // what keeps the totals lined up with the numbers they total.
  const amountAt = columns.findIndex((c) => c.id === "amount");
  const trailing = columns.length - amountAt - 1;
  const money = (v: number) => formatMoney(v, currency, locale);

  const footRow = (label: string, value: number, emphasis?: boolean) => (
    <tr>
      <StaticTableFootCell colSpan={amountAt} emphasis={emphasis}>
        {label}
      </StaticTableFootCell>
      <StaticTableFootCell align="end" emphasis={emphasis}>
        {money(value)}
      </StaticTableFootCell>
      {trailing > 0 && <StaticTableFootCell colSpan={trailing} />}
    </tr>
  );

  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t.title}</h2>
        {ratesToggle}
      </div>
      <StaticTable
        columns={columns}
        rows={rows}
        getRowId={(r) => `${r.kind}-${r.id}`}
        emptyLabel={t.empty}
        footer={
          <>
            {footRow(t.settled, settled)}
            {footRow(t.remaining, remaining, true)}
          </>
        }
      />
    </section>
  );
}

import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
import { SectionCard } from "@/components/layout/detail";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatMoney, formatNumber } from "@/lib/format";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import { statementColumns } from "../statement-columns";
import type { PartyStatement, StatementBlock, StatementSummary } from "../statement";

/**
 * The statement of account, on screen.
 *
 * One block per (currency, direction), each a self-contained table with its own
 * opening row, running balance and closing figure. The blocks are never merged
 * and their balances are never added together — see the note on `getPartyStatement`.
 */
export function PartyStatementView({
  statement,
  showRates,
  locale,
  dict,
}: {
  statement: PartyStatement;
  showRates: boolean;
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.thirdParties.statement;

  if (statement.blocks.length === 0) {
    return (
      <SectionCard title={t.title}>
        <p className="py-8 text-center text-muted-foreground">{t.empty}</p>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-6">
      {statement.blocks.map((block) => (
        <StatementBlockCard
          key={`${block.currency}-${block.direction}`}
          block={block}
          // With no `from`, the statement runs from the beginning and every
          // opening balance is zero by definition — stating it is noise above
          // a table whose first row already carries the real figure.
          showOpening={statement.from !== null}
          showRates={showRates}
          baseCurrency={statement.summary.baseCurrency}
          locale={locale}
          t={t}
        />
      ))}
      <StatementSummaryCard summary={statement.summary} locale={locale} t={t} />
    </div>
  );
}

function StatementBlockCard({
  block,
  showOpening,
  showRates,
  baseCurrency,
  locale,
  t,
}: {
  block: StatementBlock;
  showOpening: boolean;
  showRates: boolean;
  baseCurrency: string;
  locale: Locale;
  t: Dictionary["thirdParties"]["statement"];
}) {
  const columns = statementColumns({
    currency: block.currency,
    baseCurrency,
    showRates,
  });
  // Debit and credit sit at these offsets from the end: balance is last, and the
  // rate/base pair (when shown) sits between them and credit.
  const leadingSpan = columns.length - (showRates ? 5 : 3);
  const trailingSpan = showRates ? 2 : 0;

  return (
    <SectionCard
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span>{block.currency}</span>
          <StatusBadge
            tone={block.direction === "RECEIVABLE" ? "success" : "warning"}
            label={
              block.direction === "RECEIVABLE" ? t.direction.RECEIVABLE : t.direction.PAYABLE
            }
          />
        </span>
      }
    >
      {/* Above the table, not faked as a row inside it: it is a starting
          position rather than a movement, and a synthetic row would read as
          sortable and exportable like the real ones. But it has to come FIRST —
          the balance column is unreadable if you can't see where it started
          until after the closing figure. */}
      {showOpening && (
        <p className="mb-3 font-medium">
          {t.openingBalance}:{" "}
          <span className="tabular-nums">
            {formatMoney(block.opening, block.currency, locale)}
          </span>
        </p>
      )}

      <StaticTable
        columns={columns}
        rows={block.lines}
        getRowId={(row) => row.id}
        emptyLabel={t.noMovement}
        footer={
          <>
            {/* Totals reconcile with the closing balance by construction:
                closing = opening + every delta above. */}
            <tr>
              <StatementFootLabel colSpan={leadingSpan}>{t.totals}</StatementFootLabel>
              <StaticTableFootCell align="end">
                {formatNumber(block.totalDebit, locale)}
              </StaticTableFootCell>
              <StaticTableFootCell align="end">
                {formatNumber(block.totalCredit, locale)}
              </StaticTableFootCell>
              {trailingSpan > 0 && <StaticTableFootCell colSpan={trailingSpan} />}
              <StaticTableFootCell />
            </tr>
            <tr>
              <StatementFootLabel colSpan={columns.length - 1} emphasis>
                {t.closingBalance}
              </StatementFootLabel>
              <StaticTableFootCell align="end" emphasis>
                {formatMoney(block.closing, block.currency, locale)}
              </StaticTableFootCell>
            </tr>
          </>
        }
      />
    </SectionCard>
  );
}

function StatementFootLabel({
  colSpan,
  emphasis,
  children,
}: {
  colSpan: number;
  emphasis?: boolean;
  children: React.ReactNode;
}) {
  return (
    <StaticTableFootCell colSpan={colSpan} emphasis={emphasis}>
      {children}
    </StaticTableFootCell>
  );
}

/**
 * The one place currencies meet — and it says so.
 *
 * Every figure here is computed at read time from today's rates and is not
 * stored anywhere. The rate and the date are printed next to it precisely so
 * nobody mistakes it for a fact about what is owed; the per-currency closing
 * balances above are the real numbers. Receivable and payable are totalled
 * separately: netting them would assert an offset nobody has agreed to.
 */
function StatementSummaryCard({
  summary,
  locale,
  t,
}: {
  summary: StatementSummary;
  locale: Locale;
  t: Dictionary["thirdParties"]["statement"];
}) {
  const sides = [
    { key: "RECEIVABLE" as const, positions: summary.receivable, base: summary.receivableBase },
    { key: "PAYABLE" as const, positions: summary.payable, base: summary.payableBase },
  ].filter((side) => side.positions.length > 0);

  const asOf = summary.asOf.toLocaleDateString(locale === "ar" ? "ar" : "en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  return (
    <SectionCard title={t.summary}>
      <div className="space-y-5">
        {sides.map((side) => (
          <div key={side.key} className="space-y-2">
            <p className="font-medium">{t.direction[side.key]}</p>
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              {side.positions.map((position) => (
                <span key={position.currency} className="tabular-nums">
                  {formatMoney(position.balance, position.currency, locale)}
                </span>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {t.indicativeTotal}: ≈{" "}
              <span className="tabular-nums">
                {formatMoney(side.base, summary.baseCurrency, locale)}
              </span>
            </p>
          </div>
        ))}

        <p className="border-t pt-3 text-sm text-muted-foreground">
          {t.indicativeNote.replace("{date}", asOf)}
        </p>

        {summary.missingRates.length > 0 && (
          <p className="text-sm text-amber-700 dark:text-amber-500">
            {t.missingRates.replace("{currencies}", summary.missingRates.join(", "))}
          </p>
        )}
      </div>
    </SectionCard>
  );
}

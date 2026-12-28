import { worthInMain } from "@/lib/main-money";
import type { CreditDirection } from "@/lib/generated/prisma/client";
import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
import { SectionCard } from "@/components/layout/detail";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import { statementColumns } from "../statement-columns";
import type { PartyStatement, StatementBlock, StatementSummary } from "../statement";
import { NetBalance } from "./net-balance";

/**
 * Red for what we owe, green for what is owed to us — the same pairing the
 * credit-balances list uses (`modules/banking/credit-columns.tsx`), so a figure
 * does not change meaning between the two screens.
 *
 * Keyed on DIRECTION, never on the sign of the figure. Balances no longer go
 * negative — an overflow crosses to the other block instead — so the two now
 * agree; but legacy rows can still carry one, and there colouring by sign would
 * flip a debt green and say the opposite of what happened.
 *
 * Colour only ever reinforces the direction LABEL next to it. On its own it
 * would be a coin flip for a red/green-colourblind reader, and this UI is
 * bilingual besides.
 */
function directionTone(direction: CreditDirection) {
  return direction === "RECEIVABLE" ? "text-success" : "text-destructive";
}

/**
 * A block's closing figure: coloured by its side on a SPLIT block, and on a
 * one-table (NET) block named with the side its sign falls on.
 */
function ClosingFigure({
  block,
  locale,
  className,
}: {
  block: StatementBlock;
  locale: Locale;
  className?: string;
}) {
  if (block.direction === "NET") {
    return <NetBalance balance={block.closing} currency={block.currency} locale={locale} className={className} />;
  }
  return (
    <span className={cn(directionTone(block.direction), className)}>
      {formatMoney(block.closing, block.currency, locale)}
    </span>
  );
}

/**
 * The statement of account, on screen.
 *
 * One block per currency (the one-table layout) or per (currency, direction),
 * each a self-contained table with its own opening row, running balance and
 * closing figure. Currencies are never added together — see the note on
 * `getPartyStatement`.
 */
export function PartyStatementView({
  statement,
  showRates,
  showLinks = false,
  showNotes = false,
  partyHref,
  perMain,
  locale,
  calendar,
  dict,
}: {
  statement: PartyStatement;
  showRates: boolean;
  /** The internal view: which account settled a row, and the paperclip. */
  showLinks?: boolean;
  /** Each row's note under its description. */
  showNotes?: boolean;
  /** Today's rates, for what an old balance in another currency is worth now. */
  perMain: Record<string, string | null>;
  /** This party's own route — the paperclip links back into its Documents tab. */
  partyHref?: string;
  locale: Locale;
  calendar: Calendar;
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
          showLinks={showLinks}
          showNotes={showNotes}
          partyHref={partyHref}
          mainCurrency={statement.summary.mainCurrency}
          perMain={perMain[block.currency] ?? null}
          locale={locale}
          t={t}
        />
      ))}
      <IndicativeTotals summary={statement.summary} locale={locale} calendar={calendar} t={t} />
    </div>
  );
}

/**
 * The converted total, as a footnote — and only for a party whose balances are
 * in more than one currency. With one currency the blocks above already state
 * the figure, and a card restating it "≈" in dinars is a second number for the
 * same fact. The current position itself lives on the Overview tab.
 */
function IndicativeTotals({
  summary,
  locale,
  calendar,
  t,
}: {
  summary: StatementSummary;
  locale: Locale;
  calendar: Calendar;
  t: Dictionary["thirdParties"]["statement"];
}) {
  const currencies = new Set(
    [...summary.receivable, ...summary.payable].map((position) => position.currency),
  );
  if (currencies.size < 2) return null;
  const sides = [
    { key: "RECEIVABLE" as const, positions: summary.receivable, main: summary.receivableMain },
    { key: "PAYABLE" as const, positions: summary.payable, main: summary.payableMain },
  ].filter((side) => side.positions.length > 0);

  return (
    <div className="space-y-1 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
      {sides.map((side) => (
        <p key={side.key}>
          <span className={cn("font-medium", directionTone(side.key))}>
            {t.direction[side.key]}
          </span>{" "}
          · {t.indicativeTotal}: ≈{" "}
          <span className="font-medium tabular-nums text-foreground">
            {formatMoney(side.main, summary.mainCurrency, locale)}
          </span>
        </p>
      ))}
      <p className="text-xs">{t.indicativeNote.replace("{date}", formatDate(summary.asOf, { locale, calendar }))}</p>
      {summary.missingRates.length > 0 && (
        <p className="text-xs text-warning">
          {t.missingRates.replace("{currencies}", summary.missingRates.join(", "))}
        </p>
      )}
    </div>
  );
}

function StatementBlockCard({
  block,
  showOpening,
  showRates,
  showLinks,
  showNotes,
  partyHref,
  mainCurrency,
  perMain,
  locale,
  t,
}: {
  block: StatementBlock;
  showOpening: boolean;
  showRates: boolean;
  showLinks: boolean;
  showNotes: boolean;
  partyHref?: string;
  mainCurrency: string;
  /** "1 main = N of this block's currency" today; null when unknown. */
  perMain: string | null;
  locale: Locale;
  t: Dictionary["thirdParties"]["statement"];
}) {
  // A block already in the main currency has no rate and no second value.
  const withRates = showRates && block.currency !== mainCurrency;
  const columns = statementColumns({
    currency: block.currency,
    direction: block.direction,
    mainCurrency,
    showRates: withRates,
    showLinks,
    showNotes,
    partyHref,
  });
  // Debit and credit sit at these offsets from the end: balance is last, and the
  // rate/base pair (when shown) sits between them and credit. Counting back from
  // the END is what makes this survive columns being added on the LEFT — the
  // "Settled via" column lands there for exactly that reason, and this line
  // needed no change when it did.
  const leadingSpan = columns.length - (withRates ? 5 : 3);
  const trailingSpan = withRates ? 2 : 0;

  return (
    <SectionCard
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span>{block.currency}</span>
          {/* A one-table block holds both sides; its balance says which way it falls. */}
          {block.direction !== "NET" && (
            <StatusBadge
              tone={block.direction === "RECEIVABLE" ? "success" : "warning"}
              label={
                block.direction === "RECEIVABLE" ? t.direction.RECEIVABLE : t.direction.PAYABLE
              }
            />
          )}
        </span>
      }
      // The closing balance, in the heading, before the table.
      //
      // It is the one figure most readers open a statement for, and it used to
      // be reachable only by scrolling past every movement to the <tfoot>. It
      // stays in the footer as well — deliberately duplicated: opening →
      // movements → closing is the reconciliation the block exists to show, and
      // the footer figure is the end of that argument. This one is the answer
      // up front for someone who did not come to audit the period.
      actions={
        <div className="text-end">
          <p className="text-sm text-muted-foreground">{t.closingBalance}</p>
          <p className="text-xl font-semibold tabular-nums">
            <ClosingFigure block={block} locale={locale} />
          </p>
          {block.currency !== mainCurrency && (
            <p className="text-sm tabular-nums text-muted-foreground">
              ≈ {formatMoney(worthInMain(block.closing.abs(), perMain), mainCurrency, locale)}
            </p>
          )}
        </div>
      }
    >
      {/* The period's story in one line, above the rows that prove it:
          opening + charges − payments = closing. Above the table rather than
          faked as a row inside it — a starting position is not a movement, and
          a synthetic row would read as sortable and exportable like the real
          ones. Which of debit/credit is the CHARGE depends on the side. */}
      <PeriodStrip
        block={block}
        showOpening={showOpening}
        locale={locale}
        t={t}
      />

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
                <ClosingFigure block={block} locale={locale} />
              </StaticTableFootCell>
            </tr>
          </>
        }
      />
    </SectionCard>
  );
}

export function PeriodStrip({
  block,
  showOpening,
  locale,
  t,
}: {
  block: StatementBlock;
  showOpening: boolean;
  locale: Locale;
  t: Dictionary["thirdParties"]["statement"];
}) {
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, block.currency, locale);
  // A one-table block is plain debit and credit, and its opening and closing
  // name their side. A split block reads as charges and payments on its side.
  const net = block.direction === "NET";
  const receivable = block.direction === "RECEIVABLE";
  const cells = [
    // With no `from`, the opening is zero by definition — see PartyStatementView.
    ...(showOpening
      ? [
          {
            key: "opening",
            label: t.strip.opening,
            value: net ? (
              <NetBalance balance={block.opening} currency={block.currency} locale={locale} />
            ) : (
              money(block.opening)
            ),
          },
        ]
      : []),
    net
      ? { key: "debits", label: t.strip.debits, value: money(block.totalDebit) }
      : {
          key: "charges",
          label: t.strip.charges,
          value: money(receivable ? block.totalDebit : block.totalCredit),
        },
    net
      ? { key: "credits", label: t.strip.credits, value: money(block.totalCredit) }
      : {
          key: "payments",
          label: t.strip.payments,
          value: money(receivable ? block.totalCredit : block.totalDebit),
        },
    {
      key: "closing",
      label: t.strip.closing,
      value: <ClosingFigure block={block} locale={locale} />,
    },
  ];
  return (
    <dl
      className={cn(
        "mb-4 grid gap-px overflow-hidden rounded-lg border bg-border",
        showOpening ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-1 sm:grid-cols-3",
      )}
    >
      {cells.map((cell) => (
        <div key={cell.key} className="bg-card px-3 py-2">
          <dt className="text-xs text-muted-foreground">{cell.label}</dt>
          <dd className="text-base font-semibold tabular-nums">
            {cell.value}
          </dd>
        </div>
      ))}
    </dl>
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
export function StatementSummaryCard({
  summary,
  title,
  emptyLabel,
  locale,
  calendar,
  t,
}: {
  summary: StatementSummary;
  /** Overridden on the details tab, where "Summary" alone says too little. */
  title?: string;
  /**
   * Shown instead of the sides when there is nothing outstanding. Only the
   * details tab passes it: there, an absent card would be indistinguishable
   * from a missing feature, whereas on the statement tab the blocks above have
   * already told the story.
   */
  emptyLabel?: string;
  locale: Locale;
  calendar: Calendar;
  t: Dictionary["thirdParties"]["statement"];
}) {
  const sides = [
    { key: "RECEIVABLE" as const, positions: summary.receivable, main: summary.receivableMain },
    { key: "PAYABLE" as const, positions: summary.payable, main: summary.payableMain },
  ].filter((side) => side.positions.length > 0);

  const asOf = formatDate(summary.asOf, { locale, calendar });

  if (sides.length === 0 && emptyLabel) {
    return (
      <SectionCard title={title ?? t.summary}>
        <p className="py-2 text-muted-foreground">{emptyLabel}</p>
      </SectionCard>
    );
  }

  return (
    <SectionCard title={title ?? t.summary}>
      <div className="space-y-5">
        {sides.map((side) => (
          <div key={side.key} className="space-y-2">
            {/* The label is the primary signal and the colour agrees with it —
                "Owes you" green, "You owe" red — so the figure means the same
                thing here as it does on the credit-balances list. */}
            <p className={cn("font-medium", directionTone(side.key))}>
              {t.direction[side.key]}
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              {side.positions.map((position) => (
                <span
                  key={position.currency}
                  className={cn(
                    "text-lg font-semibold tabular-nums",
                    directionTone(side.key),
                  )}
                >
                  {formatMoney(position.balance, position.currency, locale)}
                </span>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {t.indicativeTotal}: ≈{" "}
              <span className="tabular-nums">
                {formatMoney(side.main, summary.mainCurrency, locale)}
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

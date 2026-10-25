import { DocumentSheet, PartyBlock } from "@/components/document/document-sheet";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { DocumentOrg, DocumentParty } from "@/components/document/document-sheet";
import type { PartyStatement, StatementBlock, StatementSummary } from "../statement";
import { defaultPrint, type DocumentPrint, type PrintView } from "@/lib/print/config";
import type { Prisma } from "@/lib/generated/prisma/client";
import { netSide } from "./net-balance";

/**
 * The statement of account, on paper (كشف حساب).
 *
 * Deliberately NOT `PartyStatementView` in a print wrapper. That component is
 * built from `SectionCard` and `StaticTable`, which carry app theme tokens
 * (`bg-muted`, `border-border`) that follow the viewer's dark mode — onto a
 * white sheet those render as grey slabs or vanish. Paper gets its own markup,
 * the same way the invoice document does, and the two share their meaning
 * rather than their CSS: one block per currency (or per currency and side, on
 * the split layout), a running balance accumulated in value-date order, and no
 * figure that adds currencies together except the clearly-labelled indicative
 * total.
 *
 * The rate columns are OFF here regardless of the screen toggle. They exist for
 * internal reconciliation; a copy handed to a customer showing the rate we
 * booked every line at invites an argument about a rate that was already agreed
 * when the transaction happened.
 *
 * The "Settled via" column and the paperclip are absent here for the same
 * reason and more strongly: which of OUR accounts a payment landed in, and what
 * we filed behind it, are facts about us. The customer's copy states that they
 * paid and when. This table is hand-rolled rather than built from
 * `statementColumns`, so that exclusion is structural — a column added to the
 * screen cannot leak onto paper by default.
 */
export function StatementDocument({
  statement,
  party,
  org,
  locale,
  calendar,
  dict,
  print = defaultPrint("statement"),
  showNotes = false,
}: {
  statement: PartyStatement;
  party: DocumentParty & { code: string; displayName: string | null };
  org: DocumentOrg | null;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
  print?: DocumentPrint;
  /** Each row's note under its description, as on the screen it was printed from. */
  showNotes?: boolean;
}) {
  const t = dict.thirdParties.statement;
  const date = (value: Date) =>
    formatDate(value, { locale, calendar });

  // With no `from` the statement runs from the beginning, so every opening
  // balance is zero by definition and the period reads as "as at" one date
  // rather than as a range — the same suppression the screen makes.
  const bounded = statement.from !== null;

  return (
    // A statement is the one document here that routinely runs past one sheet.
    <DocumentSheet flow size={print.view.paper} stamp={print.stamp}>
      <DocumentHeader
        org={org}
        title={t.title}
        subtitle={
          bounded
            ? `${date(statement.from!)} — ${date(statement.to)}`
            : `${t.print.asAt} ${date(statement.to)}`
        }
        taxIdLabel={dict.invoices.print.taxId}
        locale={locale}
      />

      {/* No meta table opposite this block, unlike the invoice: a statement's
          only metadata is the period, and that is already the subtitle beside
          the title. Printing it twice on the same sheet reads as an error. */}
      <section className="py-4">
        <PartyBlock
          label={t.print.statementFor}
          name={party.displayName ?? party.name}
          code={party.code}
          party={party}
          locale={locale}
        />
      </section>

      {statement.blocks.length === 0 ? (
        <p className="py-8 text-center text-neutral-500">{t.empty}</p>
      ) : (
        statement.blocks.map((block) => (
          <BlockTable
            key={`${block.currency}-${block.direction}`}
            block={block}
            showOpening={bounded}
            showNotes={showNotes}
            view={print.view}
            locale={locale}
            calendar={calendar}
            t={t}
          />
        ))
      )}

      {statement.blocks.length > 0 && (
        <SummarySection summary={statement.summary} locale={locale} calendar={calendar} t={t} />
      )}

      <DocumentFooter
        org={org}
        note={<p>{t.print.preparedOn.replace("{date}", date(new Date()))}</p>}
      />
    </DocumentSheet>
  );
}

/**
 * One (currency, direction) block.
 *
 * `doc-table` is what makes this survive a page break: the print stylesheet
 * repeats its `<thead>` on every page and keeps a row from being split in half.
 * A statement is the one document here that routinely runs past one sheet, so
 * that is not a nicety — without it page 3 is a wall of unlabelled numbers.
 */
function BlockTable({
  block,
  showOpening,
  showNotes,
  view,
  locale,
  calendar,
  t,
}: {
  block: StatementBlock;
  showOpening: boolean;
  showNotes: boolean;
  view: PrintView;
  locale: Locale;
  calendar: Calendar;
  t: Dictionary["thirdParties"]["statement"];
}) {
  const money = (value: Parameters<typeof formatMoney>[0]) =>
    formatMoney(value, block.currency, locale);
  // On a one-table block a balance prints without its sign and names its side:
  // "12,806.00 you owe". Paper has no colour to say it.
  const balance = (value: Prisma.Decimal) => {
    if (block.direction !== "NET") return money(value);
    const side = netSide(value);
    return side ? `${money(value.abs())} ${t.balanceSide[side]}` : money(value);
  };
  const show = {
    date: view.col("date"),
    ref: view.col("ref"),
    debit: view.col("debit"),
    credit: view.col("credit"),
    balance: view.col("balance"),
  };
  // Columns before the money ones — what the totals' label row spans.
  const leadCols = 1 + Number(show.date) + Number(show.ref);
  const width = leadCols + Number(show.debit) + Number(show.credit) + Number(show.balance);

  return (
    <section className="mb-6">
      <h3 className="mb-1 flex items-baseline justify-between border-b border-black pb-1 text-[10.5pt] font-bold">
        <span>
          {block.direction === "NET"
            ? block.currency
            : `${block.currency} — ${t.direction[block.direction]}`}
        </span>
        {showOpening && (
          <span className="text-[9pt] font-normal">
            {t.openingBalance}: <span className="tabular-nums">{balance(block.opening)}</span>
          </span>
        )}
      </h3>

      <table className="doc-table text-[9pt]">
        <thead>
          <tr>
            {show.date && <th className="w-[24mm]">{t.columns.date}</th>}
            {show.ref && <th className="w-[28mm]">{t.columns.ref}</th>}
            <th>{t.columns.description}</th>
            {show.debit && <th className="num w-[24mm]">{t.sideColumns[block.direction].debit}</th>}
            {show.credit && <th className="num w-[24mm]">{t.sideColumns[block.direction].credit}</th>}
            {show.balance && <th className="num w-[30mm]">{t.columns.balance}</th>}
          </tr>
        </thead>
        <tbody>
          {block.lines.length === 0 ? (
            <tr>
              <td colSpan={width} className="py-3 text-center text-neutral-500">
                {t.noMovement}
              </td>
            </tr>
          ) : (
            block.lines.map((line) => (
              <tr key={line.id}>
                {show.date && (
                  <td className="whitespace-nowrap">
                    {formatDate(line.valueDate, { locale, calendar })}
                  </td>
                )}
                {/* No link on paper — the ref is the whole point, printed plain. */}
                {show.ref && <td className="doc-code">{line.ref ?? "—"}</td>}
                <td>
                  <bdi>{line.description || t.entryType[line.type]}</bdi>
                  {showNotes && line.note && (
                    <div className="text-[8pt] text-neutral-600">
                      <bdi>{line.note}</bdi>
                    </div>
                  )}
                </td>
                {show.debit && (
                  <td className="num">{line.debit ? formatNumber(line.debit, locale) : ""}</td>
                )}
                {show.credit && (
                  <td className="num">{line.credit ? formatNumber(line.credit, locale) : ""}</td>
                )}
                {show.balance && <td className="num">{balance(line.balance)}</td>}
              </tr>
            ))
          )}
          {/* The totals are the LAST ROWS OF THE BODY, not a <tfoot>.
              A browser repeats a <tfoot> on every page, and a "Closing balance"
              printed at the foot of page 1 — where the rows above it are only
              part of the period — states something untrue. Here they appear
              once, at the end, still inside the table and still aligned to its
              columns. They reconcile by construction: closing = opening + every
              delta above. */}
          {(show.debit || show.credit) && (
            <tr className="doc-total-row">
              <td colSpan={leadCols} className="font-normal text-neutral-600">
                {t.totals}
              </td>
              {show.debit && <td className="num font-normal">{formatNumber(block.totalDebit, locale)}</td>}
              {show.credit && <td className="num font-normal">{formatNumber(block.totalCredit, locale)}</td>}
              {show.balance && <td />}
            </tr>
          )}
          {/* The closing balance always prints: it is the statement's answer,
              whichever columns were chosen. */}
          <tr className="doc-total-row">
            <td colSpan={Math.max(width - 1, 1)}>{t.closingBalance}</td>
            <td className="num">{balance(block.closing)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

/**
 * The indicative total — the one figure on this sheet that adds currencies.
 *
 * It prints with the date its rates came from and, when a currency has no rate
 * on file, says so. A statement that silently drops a currency out of a total
 * is worse than one that admits the gap: the reader has no way to notice.
 */
function SummarySection({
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
  const sides = [
    { key: "RECEIVABLE" as const, positions: summary.receivable, base: summary.receivableBase },
    { key: "PAYABLE" as const, positions: summary.payable, base: summary.payableBase },
  ].filter((side) => side.positions.length > 0);

  if (sides.length === 0) return null;

  const asOf = formatDate(summary.asOf, { locale, calendar });

  return (
    <section className="mt-2 break-inside-avoid border-t-2 border-black pt-3">
      <p className="doc-label mb-2">{t.summary}</p>
      <table className="w-full text-[9.5pt]">
        <tbody>
          {sides.map((side) => (
            <tr key={side.key} className="align-top">
              <td className="py-1 font-semibold">{t.direction[side.key]}</td>
              <td className="doc-num py-1">
                {side.positions.map((position) => (
                  <span key={position.currency} className="ms-4 inline-block">
                    {formatMoney(position.balance, position.currency, locale)}
                  </span>
                ))}
              </td>
              <td className="doc-num w-[38mm] py-1 text-neutral-600">
                ≈ {formatMoney(side.base, summary.baseCurrency, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[8pt] text-neutral-600">
        {t.indicativeNote.replace("{date}", asOf)}
      </p>
      {summary.missingRates.length > 0 && (
        <p className="mt-1 text-[8pt] font-semibold text-neutral-700">
          {t.missingRates.replace("{currencies}", summary.missingRates.join(", "))}
        </p>
      )}
    </section>
  );
}

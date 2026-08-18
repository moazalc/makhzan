import { DocumentSheet, PartyBlock } from "@/components/document/document-sheet";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { formatMoney, formatNumber } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { DocumentOrg, DocumentParty } from "@/components/document/document-sheet";
import type { PartyStatement, StatementBlock, StatementSummary } from "../statement";

/**
 * The statement of account, on paper (كشف حساب).
 *
 * Deliberately NOT `PartyStatementView` in a print wrapper. That component is
 * built from `SectionCard` and `StaticTable`, which carry app theme tokens
 * (`bg-muted`, `border-border`) that follow the viewer's dark mode — onto a
 * white sheet those render as grey slabs or vanish. Paper gets its own markup,
 * the same way the invoice document does, and the two share their meaning
 * rather than their CSS: one block per (currency, direction), a running balance
 * accumulated in value-date order, and no figure that adds currencies together
 * except the clearly-labelled indicative total.
 *
 * The rate columns are OFF here regardless of the screen toggle. They exist for
 * internal reconciliation; a copy handed to a customer showing the rate we
 * booked every line at invites an argument about a rate that was already agreed
 * when the transaction happened.
 */
export function StatementDocument({
  statement,
  party,
  org,
  locale,
  dict,
}: {
  statement: PartyStatement;
  party: DocumentParty & { code: string; displayName: string | null };
  org: DocumentOrg | null;
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.thirdParties.statement;
  const date = (value: Date) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(value);

  // With no `from` the statement runs from the beginning, so every opening
  // balance is zero by definition and the period reads as "as at" one date
  // rather than as a range — the same suppression the screen makes.
  const bounded = statement.from !== null;

  return (
    // A statement is the one document here that routinely runs past one sheet.
    <DocumentSheet flow>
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
      <section className="py-5">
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
            locale={locale}
            t={t}
          />
        ))
      )}

      {statement.blocks.length > 0 && (
        <SummarySection summary={statement.summary} locale={locale} t={t} />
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
  locale,
  t,
}: {
  block: StatementBlock;
  showOpening: boolean;
  locale: Locale;
  t: Dictionary["thirdParties"]["statement"];
}) {
  const money = (value: Parameters<typeof formatMoney>[0]) =>
    formatMoney(value, block.currency, locale);

  return (
    <section className="mb-6">
      <h3 className="mb-1 flex items-baseline justify-between border-b border-black pb-1 text-[10pt] font-bold">
        <span>
          {block.currency} — {t.direction[block.direction]}
        </span>
        {showOpening && (
          <span className="text-[9pt] font-normal">
            {t.openingBalance}: <span className="tabular-nums">{money(block.opening)}</span>
          </span>
        )}
      </h3>

      <table className="doc-table w-full border-collapse text-[9pt]">
        <thead>
          <tr className="border-b border-neutral-400 text-[8pt] uppercase tracking-wider">
            <th className="w-[24mm] py-1 text-start font-semibold">{t.columns.date}</th>
            <th className="w-[28mm] py-1 text-start font-semibold">{t.columns.ref}</th>
            <th className="py-1 text-start font-semibold">{t.columns.description}</th>
            <th className="w-[24mm] py-1 text-end font-semibold">{t.columns.debit}</th>
            <th className="w-[24mm] py-1 text-end font-semibold">{t.columns.credit}</th>
            <th className="w-[30mm] py-1 text-end font-semibold">{t.columns.balance}</th>
          </tr>
        </thead>
        <tbody>
          {block.lines.length === 0 ? (
            <tr>
              <td colSpan={6} className="py-3 text-center text-neutral-500">
                {t.noMovement}
              </td>
            </tr>
          ) : (
            block.lines.map((line) => (
              <tr key={line.id} className="border-b border-neutral-200">
                <td className="py-1 align-top whitespace-nowrap">
                  {new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
                    dateStyle: "medium",
                  }).format(line.valueDate)}
                </td>
                {/* No link on paper — the ref is the whole point, printed plain. */}
                <td className="py-1 pe-2 align-top font-mono text-[8.5pt]">{line.ref ?? "—"}</td>
                <td className="py-1 pe-2 align-top">
                  {line.description || t.entryType[line.type]}
                </td>
                <td className="py-1 text-end align-top tabular-nums">
                  {line.debit ? formatNumber(line.debit, locale) : ""}
                </td>
                <td className="py-1 text-end align-top tabular-nums">
                  {line.credit ? formatNumber(line.credit, locale) : ""}
                </td>
                <td className="py-1 text-end align-top tabular-nums">{money(line.balance)}</td>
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
          <tr className="border-t border-neutral-400">
            <td colSpan={3} className="py-1 text-neutral-600">
              {t.totals}
            </td>
            <td className="py-1 text-end tabular-nums">
              {formatNumber(block.totalDebit, locale)}
            </td>
            <td className="py-1 text-end tabular-nums">
              {formatNumber(block.totalCredit, locale)}
            </td>
            <td />
          </tr>
          <tr className="border-t border-black font-bold">
            <td colSpan={5} className="py-1">
              {t.closingBalance}
            </td>
            <td className="py-1 text-end tabular-nums">{money(block.closing)}</td>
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

  if (sides.length === 0) return null;

  const asOf = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(summary.asOf);

  return (
    <section className="mt-2 break-inside-avoid border-t-2 border-black pt-3">
      <p className="mb-2 text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
        {t.summary}
      </p>
      <table className="w-full text-[9.5pt]">
        <tbody>
          {sides.map((side) => (
            <tr key={side.key} className="align-top">
              <td className="py-1 font-semibold">{t.direction[side.key]}</td>
              <td className="py-1 text-end tabular-nums">
                {side.positions.map((position) => (
                  <span key={position.currency} className="ms-4 inline-block">
                    {formatMoney(position.balance, position.currency, locale)}
                  </span>
                ))}
              </td>
              <td className="w-[38mm] py-1 text-end tabular-nums text-neutral-600">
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

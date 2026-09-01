import { AlertTriangle } from "lucide-react";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import type { ReportMeta } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// "Margin computed on 412 of 431 lines."
//
// The single most important line on the page. A cost that was never recorded is
// unknown, not zero — and a zero renders as a 100% margin, which is the most
// dangerous number this module could print. So uncosted lines keep their revenue,
// lose their margin cell, and are counted HERE, where the reader can see how much
// of the answer they are looking at.
//
// Rendered from `meta.coverage` rather than assembled in a dictionary string,
// because the print sheet renders the same data and the two must not be able to
// say different things.
// ---------------------------------------------------------------------------

export async function CoverageNote({
  coverage,
  locale,
}: {
  coverage: ReportMeta["coverage"];
  locale: Locale;
}) {
  if (!coverage || coverage.uncosted === 0) return null;

  const dict = await getDictionary(locale);
  const total = coverage.costed + coverage.uncosted;

  // Nothing costed at all is a different message: it is what every margin
  // report looks like over a period before delivery costs were recorded, and
  // saying "0 of 431" without explaining why reads as a broken report.
  const message =
    coverage.costed === 0
      ? dict.reports.coverageNone
      : dict.reports.coverage
          .replace("{costed}", String(coverage.costed))
          .replace("{total}", String(total))
          .replace("{uncosted}", String(coverage.uncosted));

  return (
    <p
      role="note"
      className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <span>{message}</span>
    </p>
  );
}

/**
 * The notes a POSITION report owes its reader.
 *
 * Both exist because a figure that looks complete and is not is worse than one
 * that says so:
 *
 *   * A balance is reported in ONE currency (R1), so the reader is told which
 *     others have something outstanding. Without it, somebody looking at the
 *     dinar view has no way to know a dollar debt exists at all.
 *
 *   * `dueDate` is nullable and often unset in practice, so those invoices are
 *     aged from their invoice date. That changes how every bucket should be
 *     read, which makes it a fact about the report rather than a footnote.
 */
export async function PositionNotes({
  meta,
  currency,
  locale,
}: {
  meta: ReportMeta;
  currency: string;
  locale: Locale;
}) {
  const dict = await getDictionary(locale);
  const t = dict.reports.aging;

  const others = (meta.currencies ?? []).filter((code) => code !== currency);
  const fallback = meta.agedFromInvoiceDate ?? 0;
  if (others.length === 0 && fallback === 0) return null;

  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {others.length > 0 && (
        <p>{t.otherCurrencies.replace("{currencies}", others.join("، "))}</p>
      )}
      {fallback > 0 && <p>{t.dueDateFallback.replace("{count}", String(fallback))}</p>}
    </div>
  );
}

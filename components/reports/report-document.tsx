import { DocumentSheet } from "@/components/document/document-sheet";
import { DocumentHeader } from "@/components/document/document-header";
import type { DocumentOrg } from "@/components/document/document-sheet";
import type { Column } from "@/components/data-table/types";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintableReport } from "@/modules/reports/print-data";
import { defaultPrint, type DocumentPrint } from "@/lib/print/config";

// ---------------------------------------------------------------------------
// Any report, on paper. One component for all of them, like the screen.
//
// A SEPARATE component from the screen view rather than a wrapper around it,
// for the reason the invoice and statement documents already give: the screen
// carries app theme tokens (`bg-muted`, `text-success`, `border-border`) that
// follow the viewer's dark mode, and on a white sheet those render as grey
// slabs or vanish entirely.
//
// The way that separation is ENFORCED here is worth stating, because it is
// structural rather than a rule someone has to remember: this renders each cell
// from the column's `exportValue`, never its `cell`. `cell` returns markup —
// links, badges, coloured deltas. `exportValue` returns a plain value. So a
// column that gains a colour on screen cannot leak it onto paper, and a column
// with no `exportValue` (a pure-UI one) is simply absent, exactly as it is from
// the spreadsheet.
//
// A4 LANDSCAPE, because report tables are the wide ones — the same reasoning
// that turned the count sheet and the reorder report sideways.
// ---------------------------------------------------------------------------

export function ReportDocument({
  printable,
  locale,
  calendar,
  dict,
  print = defaultPrint("report"),
}: {
  printable: PrintableReport;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
  print?: DocumentPrint;
}) {
  const { report, params, result, org, generatedAt } = printable;
  const t = dict.reports;
  const columns = report.columns(params) as Column<unknown>[];
  // A position keeps its own currency; every other report is measured in dollars.
  const currency = String(params.extra.currency ?? params.measureCurrency);

  const stamp = formatDate(generatedAt, { locale, calendar, timeStyle: "short" });

  const render = (column: Column<unknown>, row: unknown): string => {
    const value = column.exportValue?.(row, { locale, calendar }) ?? null;
    if (value === null || value === undefined || value === "") return "—";
    if (value instanceof Date) return formatDate(value, { locale, calendar });
    if (typeof value === "number") {
      return column.exportFormat === "money"
        ? formatMoney(value, currency, locale)
        : formatNumber(value, locale, { maximumFractionDigits: 3 });
    }
    return String(value);
  };

  const printable_columns = columns.filter((column) => column.exportValue);

  return (
    <DocumentSheet flow size={print.view.paper} stamp={print.stamp}>
      <DocumentHeader
        org={org as DocumentOrg | null}
        title={report.title[locale]}
        // The period is not decoration: a report sheet with no period on it is
        // a page of numbers nobody can place.
        subtitle={`${params.period.label[locale]} · ${stamp}`}
        taxIdLabel={dict.invoices.print.taxId}
        locale={locale}
      />

      {/* The coverage caveat prints. It is the reason the margin column has
          blanks in it, and the printed copy is the one that ends up in an
          argument — so it must not be a screen-only reassurance. */}
      {result.meta.coverage && result.meta.coverage.uncosted > 0 && (
        <p className="mt-3 border-s-2 border-neutral-400 ps-2 text-[9pt] text-neutral-700">
          {result.meta.coverage.costed === 0
            ? t.coverageNone
            : t.coverage
                .replace("{costed}", String(result.meta.coverage.costed))
                .replace(
                  "{total}",
                  String(result.meta.coverage.costed + result.meta.coverage.uncosted),
                )
                .replace("{uncosted}", String(result.meta.coverage.uncosted))}
        </p>
      )}

      {/* Documents left out of the dollar figures print too, for the same
          reason the coverage caveat does. */}
      {result.meta.unmeasured ? (
        <p className="mt-3 border-s-2 border-neutral-400 ps-2 text-[9pt] text-neutral-700">
          {t.unmeasured.replace("{n}", String(result.meta.unmeasured))}
        </p>
      ) : null}

      {result.asides?.map((aside) => (
        <p key={aside.label.en} className="mt-2 text-[9pt] text-neutral-700">
          <span className="font-semibold">{aside.label[locale]}: </span>
          {printable_columns
            .slice(1)
            .map((column) => `${column.header[locale]} ${render(column, aside.row)}`)
            .join(" · ")}
        </p>
      ))}

      {result.rows.length === 0 ? (
        <p className="py-10 text-center text-neutral-500">{t.empty_rows}</p>
      ) : (
        <table className="doc-table mt-4">
          <thead>
            <tr>
              {printable_columns.map((column) => (
                <th key={column.id} className={column.align === "end" ? "num" : undefined}>
                  {column.header[locale]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, index) => (
              <tr key={report.rowId?.(row) ?? index}>
                {printable_columns.map((column) => (
                  <td key={column.id} className={column.align === "end" ? "num" : undefined}>
                    {/* Every user-typed string inside <bdi>: a part called
                        "بروالتي امامي رام 1500" mixes scripts, and without
                        isolation the Latin runs reorder on paper. */}
                    <bdi>{render(column, row)}</bdi>
                  </td>
                ))}
              </tr>
            ))}
            {/* The last row of the BODY, not a <tfoot>: Chromium repeats a
                tfoot on every page, and a total at the foot of page 1 of a
                long report states something untrue. */}
            {result.totals ? (
              <tr className="doc-total-row">
                {printable_columns.map((column, index) => (
                  <td key={column.id} className={column.align === "end" ? "num" : undefined}>
                    {index === 0 ? t.totals : render(column, result.totals)}
                  </td>
                ))}
              </tr>
            ) : null}
          </tbody>
        </table>
      )}
    </DocumentSheet>
  );
}

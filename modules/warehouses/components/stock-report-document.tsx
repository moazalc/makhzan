import { DocumentSheet, type DocumentOrg } from "@/components/document/document-sheet";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { SignatureBlock } from "@/components/document/signature-block";
import { formatDate } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintableCountSheet, PrintableReorderReport } from "../service";
import { defaultPrint, type DocumentPrint } from "@/lib/print/config";

/**
 * The brand as this locale names it, or an em dash. Both reports show it, so
 * the choice lives in one place — an English sheet falling back to the Arabic
 * name is right, the reverse would be a column of transliterations.
 */
const brandOf = (
  row: { manufacturer: string | null; manufacturerEn: string | null },
  locale: Locale,
) => (locale === "en" ? (row.manufacturerEn ?? row.manufacturer) : row.manufacturer) ?? "—";

/**
 * The physical count sheet (كشف جرد).
 *
 * The counted column is deliberately EMPTY and wide enough to write in. The
 * system quantity is opt-in (`showOnHand`) because a sheet that prints it is a
 * sheet people tick instead of counting — the number anchors them, and the
 * discrepancy the count exists to find never surfaces. Off by default; the
 * reconciliation pass turns it on.
 *
 * `flow` because a real catalogue runs to many pages, and `doc-table` so the
 * header repeats on every one of them.
 */
export function CountSheetDocument({
  doc,
  org,
  locale,
  calendar,
  dict,
  print = defaultPrint("countSheet"),
}: {
  doc: PrintableCountSheet;
  org: DocumentOrg | null;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
  print?: DocumentPrint;
}) {
  const t = dict.warehouses.countSheet;
  const { view } = print;
  const c = (key: string) => view.col(key);
  const date = (d: Date) =>
    formatDate(d, { locale, calendar });

  return (
    <DocumentSheet flow size={view.paper} stamp={print.stamp}>
      <DocumentHeader
        org={org}
        title={t.title}
        reference={doc.warehouse?.ref ?? null}
        subtitle={doc.warehouse?.name ?? t.allWarehouses}
        taxIdLabel={dict.invoices.print.taxId}
        locale={locale}
      />

      <p className="doc-muted py-3">
        {t.printedOn.replace("{date}", date(doc.generatedAt))} · {t.itemCount.replace("{n}", String(doc.rows.length))}
      </p>

      {/* `doc-table-plain` opts out of row banding. The counted column is a
          blank box somebody writes in with a pen on a warehouse floor, and
          shading every other one of them fights the only thing this sheet is
          for. The row rules alone are enough to track across four columns. */}
      <table className="doc-table doc-table-plain">
        <thead>
          <tr>
            {c("code") && <th className="w-[24mm]">{t.cols.code}</th>}
            <th>{t.cols.description}</th>
            {/* The numbers stamped on the box. A counter matching a shelf to a
                line does it by the part's OWN markings, not by our ref — these
                are what makes the sheet usable without a screen. */}
            {c("alternativeNumber") && <th className="w-[24mm]">{t.cols.alternativeNumber}</th>}
            {c("oemNumber") && <th className="w-[24mm]">{t.cols.oemNumber}</th>}
            {c("manufacturer") && <th className="w-[24mm]">{t.cols.manufacturer}</th>}
            {c("unit") && <th className="w-[14mm]">{t.cols.unit}</th>}
            {c("system") && <th className="num w-[18mm]">{t.cols.system}</th>}
            {c("counted") && <th className="num w-[28mm]">{t.cols.counted}</th>}
          </tr>
        </thead>
        <tbody>
          {doc.rows.map((row) => (
            <tr key={row.id}>
              {c("code") && <td className="doc-code">{row.ref}</td>}
              <td>
                <bdi>{row.label}</bdi>
              </td>
              {c("alternativeNumber") && <td className="doc-code"><bdi dir="ltr">{row.alternativeNumber ?? "—"}</bdi></td>}
              {c("oemNumber") && <td className="doc-code"><bdi dir="ltr">{row.oemNumber ?? "—"}</bdi></td>}
              {c("manufacturer") && (
                <td className="text-neutral-600">
                  <bdi>{brandOf(row, locale)}</bdi>
                </td>
              )}
              {c("unit") && <td className="text-neutral-600">{row.unit ?? "—"}</td>}
              {c("system") && <td className="num">{Number(row.onHand)}</td>}
              {/* The blank box. A bottom rule rather than a full cell border:
                  a grid of boxes prints heavy and wastes toner on every sheet. */}
              {c("counted") && (
                <td className="align-bottom">
                  <div className="h-4 border-b border-neutral-400" />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>

      {view.signature && (
        <SignatureBlock org={org} labels={[t.countedBy, t.checkedBy, t.date]} stampLabel={t.stamp} />
      )}
      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}

/**
 * The reorder report — what has fallen to or below its threshold, worst first.
 *
 * No signature block: nobody signs a shopping list. It carries its generation
 * timestamp instead, because a stock report is only true at an instant and a
 * copy found on a desk a fortnight later must say so.
 */
export function ReorderReportDocument({
  doc,
  org,
  locale,
  calendar,
  dict,
  print = defaultPrint("reorder"),
}: {
  doc: PrintableReorderReport;
  org: DocumentOrg | null;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
  print?: DocumentPrint;
}) {
  const t = dict.warehouses.reorderReport;
  const c = (key: string) => print.view.col(key);
  const stamp = formatDate(doc.generatedAt, { locale, calendar, timeStyle: "short" });

  return (
    <DocumentSheet flow size={print.view.paper} stamp={print.stamp}>
      <DocumentHeader
        org={org}
        title={t.title}
        subtitle={t.printedOn.replace("{date}", stamp)}
        taxIdLabel={dict.invoices.print.taxId}
        locale={locale}
      />

      {doc.rows.length === 0 ? (
        <p className="py-10 text-center text-neutral-500">{t.empty}</p>
      ) : (
        <table className="doc-table mt-4">
          <thead>
            <tr>
              {c("code") && <th className="w-[24mm]">{t.cols.code}</th>}
              <th>{t.cols.description}</th>
              {/* A reorder report is what somebody takes to a supplier, and a
                  supplier does not stock our references — these three are how
                  the line gets quoted against. */}
              {c("alternativeNumber") && <th className="w-[24mm]">{t.cols.alternativeNumber}</th>}
              {c("oemNumber") && <th className="w-[24mm]">{t.cols.oemNumber}</th>}
              {c("manufacturer") && <th className="w-[24mm]">{t.cols.manufacturer}</th>}
              {c("onHand") && <th className="num w-[18mm]">{t.cols.onHand}</th>}
              {c("minStock") && <th className="num w-[18mm]">{t.cols.minStock}</th>}
              {c("shortfall") && <th className="num w-[20mm]">{t.cols.shortfall}</th>}
            </tr>
          </thead>
          <tbody>
            {doc.rows.map((row) => (
              <tr key={row.id}>
                {c("code") && <td className="doc-code">{row.ref}</td>}
                <td>
                  <bdi>{row.label}</bdi>
                </td>
                {c("alternativeNumber") && <td className="doc-code"><bdi dir="ltr">{row.alternativeNumber ?? "—"}</bdi></td>}
                {c("oemNumber") && <td className="doc-code"><bdi dir="ltr">{row.oemNumber ?? "—"}</bdi></td>}
                {c("manufacturer") && (
                  <td className="text-neutral-600">
                    <bdi>{brandOf(row, locale)}</bdi>
                  </td>
                )}
                {c("onHand") && <td className="num">{Number(row.onHand)}</td>}
                {c("minStock") && <td className="num text-neutral-600">{Number(row.minStock)}</td>}
                {c("shortfall") && <td className="num font-semibold">{Number(row.shortfall)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}

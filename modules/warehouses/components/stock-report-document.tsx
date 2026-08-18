import { DocumentSheet, type DocumentOrg } from "@/components/document/document-sheet";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { SignatureBlock } from "@/components/document/signature-block";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintableCountSheet, PrintableReorderReport } from "../service";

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
  showOnHand,
  locale,
  dict,
}: {
  doc: PrintableCountSheet;
  org: DocumentOrg | null;
  showOnHand: boolean;
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.warehouses.countSheet;
  const date = (d: Date) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d);

  return (
    <DocumentSheet flow>
      <DocumentHeader
        org={org}
        title={t.title}
        reference={doc.warehouse?.ref ?? null}
        subtitle={doc.warehouse?.name ?? t.allWarehouses}
        taxIdLabel={dict.invoices.print.taxId}
        locale={locale}
      />

      <p className="py-3 text-[9pt] text-neutral-600">
        {t.printedOn.replace("{date}", date(doc.generatedAt))} · {t.itemCount.replace("{n}", String(doc.rows.length))}
      </p>

      <table className="doc-table w-full border-collapse text-[9.5pt]">
        <thead>
          <tr className="border-y border-black text-[8pt] uppercase tracking-wider">
            <th className="w-[26mm] py-1.5 text-start font-semibold">{t.cols.code}</th>
            <th className="py-1.5 text-start font-semibold">{t.cols.description}</th>
            <th className="w-[16mm] py-1.5 text-start font-semibold">{t.cols.unit}</th>
            {showOnHand && (
              <th className="w-[22mm] py-1.5 text-end font-semibold">{t.cols.system}</th>
            )}
            <th className="w-[30mm] py-1.5 text-end font-semibold">{t.cols.counted}</th>
          </tr>
        </thead>
        <tbody>
          {doc.rows.map((row) => (
            <tr key={row.id} className="border-b border-neutral-300">
              <td className="py-2 pe-2 align-top font-mono text-[8.5pt]">{row.ref}</td>
              <td className="py-2 pe-2 align-top">{row.label}</td>
              <td className="py-2 pe-2 align-top text-neutral-600">{row.unit ?? "—"}</td>
              {showOnHand && (
                <td className="py-2 text-end align-top tabular-nums">{Number(row.onHand)}</td>
              )}
              {/* The blank box. A bottom rule rather than a full cell border:
                  a grid of boxes prints heavy and wastes toner on every sheet. */}
              <td className="py-2 align-bottom">
                <div className="h-4 border-b border-neutral-400" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <SignatureBlock org={org} labels={[t.countedBy, t.checkedBy, t.date]} stampLabel={t.stamp} />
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
  dict,
}: {
  doc: PrintableReorderReport;
  org: DocumentOrg | null;
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.warehouses.reorderReport;
  const stamp = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(doc.generatedAt);

  return (
    <DocumentSheet flow>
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
        <table className="doc-table mt-4 w-full border-collapse text-[9.5pt]">
          <thead>
            <tr className="border-y border-black text-[8pt] uppercase tracking-wider">
              <th className="w-[26mm] py-1.5 text-start font-semibold">{t.cols.code}</th>
              <th className="py-1.5 text-start font-semibold">{t.cols.description}</th>
              <th className="w-[22mm] py-1.5 text-end font-semibold">{t.cols.onHand}</th>
              <th className="w-[22mm] py-1.5 text-end font-semibold">{t.cols.minStock}</th>
              <th className="w-[24mm] py-1.5 text-end font-semibold">{t.cols.shortfall}</th>
            </tr>
          </thead>
          <tbody>
            {doc.rows.map((row) => (
              <tr key={row.id} className="border-b border-neutral-300">
                <td className="py-1.5 pe-2 align-top font-mono text-[8.5pt]">{row.ref}</td>
                <td className="py-1.5 pe-2 align-top">{row.label}</td>
                <td className="py-1.5 text-end align-top tabular-nums">{Number(row.onHand)}</td>
                <td className="py-1.5 text-end align-top tabular-nums text-neutral-600">
                  {Number(row.minStock)}
                </td>
                <td className="py-1.5 text-end align-top font-semibold tabular-nums">
                  {Number(row.shortfall)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}

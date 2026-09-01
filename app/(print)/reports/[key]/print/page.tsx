import { notFound } from "next/navigation";
import { DocumentToolbar } from "@/components/document/document-toolbar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { guardPage } from "@/lib/rbac/guard";
import { getReport } from "@/modules/reports/registry";
import { getPrintableReport } from "@/modules/reports/print-data";
import { ReportDocument } from "@/components/reports/report-document";
import { reportQuery } from "@/modules/reports/engine";

/**
 * ONE print route for every report, exactly as there is one screen route.
 *
 * The sheet is produced by the SAME `run` from the SAME URL the screen was
 * rendered from, so the paper in somebody's hand is the page they were looking
 * at. A second query shaped like the first is how that quietly stops being
 * true, and a printed report is the copy that ends up in an argument.
 *
 * `guardPage` with every permission the report needs, print routes included —
 * a print URL is exactly the kind of link that gets forwarded to somebody who
 * cannot open it, and they deserve a real 403 rather than an error boundary
 * offering a pointless "try again".
 */
export default async function ReportPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { key } = await params;
  const report = getReport(key);
  if (!report) notFound();

  await guardPage(...report.permissions);

  const raw = await searchParams;
  const printable = await getPrintableReport(key, raw);
  if (!printable) notFound();

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);

  // Back to the report the print was launched from, parameters and all — not
  // to the hub, which is not where the reader was.
  const query = reportQuery(report, printable.params).toString();

  return (
    <>
      <DocumentToolbar
        backHref={query ? `/reports/${key}?${query}` : `/reports/${key}`}
        labels={{ back: dict.invoices.print.back, print: dict.invoices.print.print }}
      />
      <ReportDocument printable={printable} locale={locale} calendar={calendar} dict={dict} />
    </>
  );
}

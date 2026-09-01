import Link from "next/link";
import { Printer, Table } from "lucide-react";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";

/**
 * Print and download, for any report.
 *
 * Both carry the SAME query string the screen was rendered from, which is the
 * entire reason neither can disagree with the page: each re-parses it and calls
 * the same `run`. Rebuilding the parameters here — or letting either fall back
 * to its own defaults — is how a downloaded file quietly stops matching the
 * screen it came from, which is the worst place for a discrepancy to live.
 */
export async function ReportActions({
  reportKey,
  query,
  locale,
}: {
  reportKey: string;
  query: string;
  locale: Locale;
}) {
  const dict = await getDictionary(locale);
  const suffix = query ? `?${query}` : "";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link
        href={`/reports/${reportKey}/print${suffix}`}
        className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm hover:bg-accent"
      >
        <Printer className="size-4" aria-hidden />
        {dict.invoices.print.print}
      </Link>
      {/* A plain <a>, not <Link>: this is a file download from a route
          handler, and client-side navigation to it would try to render a
          spreadsheet as a page. */}
      <a
        href={`/api/export/report-${reportKey}${suffix}`}
        className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm hover:bg-accent"
      >
        <Table className="size-4" aria-hidden />
        {dict.dataTable.export.label}
      </a>
    </div>
  );
}

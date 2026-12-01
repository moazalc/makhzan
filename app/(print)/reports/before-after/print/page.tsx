import { guardPage } from "@/lib/rbac/guard";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate } from "@/lib/format";
import { DocumentSheet, type DocumentOrg } from "@/components/document/document-sheet";
import { DocumentHeader } from "@/components/document/document-header";
import { PrintRoute } from "@/components/print/print-route";
import { BeforeAfterView } from "@/components/reports/before-after-view";
import {
  beforeAfterQuery,
  getPrintableBeforeAfter,
  resolveBeforeAfterPeriod,
} from "@/modules/reports/before-after";

type Query = Record<string, string | string[] | undefined>;

/**
 * The before/after page on paper — the sheet the client is handed before
 * go-live. The same view as the screen, from the same runs, on the document
 * sheet that every report prints on; guarded like the screen, because a print
 * URL is exactly the kind of link that gets forwarded.
 */
export default async function BeforeAfterPrintPage({ searchParams }: { searchParams: Promise<Query> }) {
  await guardPage("reports:sales", "invoices:read");

  const raw = await searchParams;
  const period = await resolveBeforeAfterPeriod(raw);
  const { data, org, generatedAt } = await getPrintableBeforeAfter(period);

  // Back to the page the print was launched from, period and all.
  const query = beforeAfterQuery(raw);
  const uiDict = await getDictionary(await getLocale());

  return (
    <PrintRoute
      type="report"
      searchParams={raw}
      backHref={query ? `/reports/before-after?${query}` : "/reports/before-after"}
      heading={() => uiDict.reports.beforeAfter.title}
      fileName="before-after"
      render={({ view, locale, calendar, dict, stamp }) => (
        <DocumentSheet flow size={view.paper} stamp={stamp}>
          <DocumentHeader
            org={org as DocumentOrg | null}
            title={dict.reports.beforeAfter.title}
            // A sheet with no period on it is a page of numbers nobody can place.
            subtitle={`${period.label[locale]} · ${formatDate(generatedAt, { locale, calendar, timeStyle: "short" })}`}
            taxIdLabel={dict.invoices.print.taxId}
            locale={locale}
          />
          <BeforeAfterView data={data} locale={locale} dict={dict} print />
        </DocumentSheet>
      )}
    />
  );
}

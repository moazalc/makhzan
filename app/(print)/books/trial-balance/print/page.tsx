import { guardPage } from "@/lib/rbac/guard";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { DocumentSheet, type DocumentOrg } from "@/components/document/document-sheet";
import { DocumentHeader } from "@/components/document/document-header";
import { PrintRoute } from "@/components/print/print-route";
import { TrialBalanceView } from "@/components/books/trial-balance-view";
import { loadTrialBalance } from "@/modules/books/list";

type Query = Record<string, string | string[] | undefined>;

/** The trial balance on paper (books 3a, plan Decision 13). Guarded like the screen. */
export default async function TrialBalancePrintPage({ searchParams }: { searchParams: Promise<Query> }) {
  await guardPage("books:read");
  const raw = await searchParams;
  const tb = await loadTrialBalance(raw);
  // The letterhead, read directly as every report print does: printing the books must not need organization:read.
  const org = await prisma.organization.findUnique({ where: { id: "org" } });
  const generatedAt = new Date();
  const uiDict = await getDictionary(await getLocale());
  const query = `from=${tb.range.from}&to=${tb.range.to}`;

  return (
    <PrintRoute
      type="report"
      searchParams={raw}
      backHref={`/books/trial-balance?${query}`}
      heading={() => uiDict.books.trialBalance.title}
      fileName="trial-balance"
      render={({ view, locale, calendar, dict, stamp }) => (
        <DocumentSheet flow size={view.paper} stamp={stamp}>
          <DocumentHeader
            org={org as DocumentOrg | null}
            title={dict.books.trialBalance.title}
            subtitle={`${tb.range.from} – ${tb.range.to} · ${formatDate(generatedAt, { locale, calendar, timeStyle: "short" })}`}
            taxIdLabel={dict.invoices.print.taxId}
            locale={locale}
          />
          <TrialBalanceView tb={tb} locale={locale} dict={dict} print />
        </DocumentSheet>
      )}
    />
  );
}

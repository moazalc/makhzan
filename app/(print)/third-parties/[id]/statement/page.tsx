import { notFound } from "next/navigation";
import { DocumentToolbar } from "@/components/document/document-toolbar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { guardPage } from "@/lib/rbac/guard";
import { StatementDocument } from "@/modules/third-parties/components/statement-document";
import { getPrintableStatement } from "@/modules/third-parties/queries";
import {
  parseStatementUrl,
  statementQuery,
  statementSearchParams,
} from "@/modules/third-parties/statement-params";

/**
 * The printable statement of account.
 *
 * The filters are read with the SAME parser the screen tab and the export use
 * (`statement-params.ts`), so the link the toolbar's Print button carries
 * reproduces exactly what was on screen — that equivalence is the whole point
 * of the document.
 *
 * `guardPage` rather than letting the service throw: a user without the
 * permissions gets a real 403 page instead of an error boundary offering a
 * pointless "try again". One variadic call rather than two — it is an AND, and
 * this way the log names every missing key instead of only the first.
 * `app/(print)/layout.tsx` has already sent anyone signed out to the login page.
 */
export default async function StatementPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("third-parties:read", "banking:read");

  const { id } = await params;
  const url = parseStatementUrl(await searchParams);
  const data = await getPrintableStatement(statementQuery(id, url));
  if (!data) notFound();

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);
  const t = dict.thirdParties.statement;

  // Back to the statement tab the print was launched from, filters and all —
  // not to the party's details tab, which is not where the reader was.
  const query = statementSearchParams(url);
  query.set("tab", "statement");

  return (
    <>
      <DocumentToolbar
        backHref={`/third-parties/${id}?${query.toString()}`}
        labels={{ back: t.print.back, print: t.print.print }}
      />
      <StatementDocument
        statement={data.statement}
        party={data.party}
        org={data.org}
        locale={locale}
        calendar={calendar}
        dict={dict}
      />
    </>
  );
}

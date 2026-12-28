import { getMainCurrency } from "@/lib/fx";
import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { guardPage } from "@/lib/rbac/guard";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { buttonVariants } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { entryColumns } from "@/modules/books/entry-columns";
import { loadJournal } from "@/modules/books/list";
import { ENTRY_SORTABLE } from "@/modules/books/queries";

export default async function JournalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("books:read");
  const raw = await searchParams;
  const params = parseListParams(raw, { sortable: ENTRY_SORTABLE, defaultSort: { field: "date", dir: "desc" } });
  const { filters, rows, total } = await loadJournal(raw, params);
  const t = (await getDictionary(await getLocale())).books;
  const canManual = can(await getCurrentUser(), "journal:manual");

  return (
    <Page>
      <PageHeader
        title={t.journal.title}
        subtitle={t.journal.subtitle}
        actions={
          canManual ? (
            <Link href="/books/journal/new" className={buttonVariants({ size: "sm" })}>
              <Plus />
              {t.manual.new}
            </Link>
          ) : undefined
        }
      />
      <JournalModeNote text={t.modeOff} />
      <DataTable
        columns={entryColumns(await getMainCurrency())}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/books/journal/${row.id}`}
        filters={filters}
        export={{ resource: "books-journal" }}
      />
    </Page>
  );
}

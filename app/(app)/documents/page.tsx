import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  dateBounds,
  parseFilters,
  selectedValues,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { formatBytes } from "@/lib/storage/config";
import type {
  AttachableType,
  AttachmentKindKey,
  AttachmentModule,
} from "@/lib/attachments/entities";
import { getDocuments, getDocumentFilterOptions } from "@/modules/documents/queries";
import { DOCUMENTS_SORTABLE } from "@/modules/documents/service";
import { documentColumns } from "@/modules/documents/columns";
import { documentFilters } from "@/modules/documents/filters";

// Every uploaded file in the app, in one table.
//
// NO `guardPage()` — the one list page in the app without one, and deliberately.
// `guardPage` takes permission keys, and this page has none: there is no
// `documents:read` and lib/attachments/entities.ts explains at length why there
// must never be one. The page instead shows only files whose parent record the
// viewer can already read, so someone with no attachable permissions at all
// gets an empty table rather than a 403 — see modules/documents/service.ts.
export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;

  const params = parseListParams(raw, {
    sortable: DOCUMENTS_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  // The filter options depend on who is asking (the record types they may read,
  // and who has uploaded files of those types), so they must be fetched before
  // the URL can be parsed against them — the same order the audit log uses.
  const options = await getDocumentFilterOptions();
  const defs = documentFilters(options);
  const filters = parseFilters(raw, defs);
  const at = dateBounds(filters.at);

  const { rows, total, totalSize } = await getDocuments({
    ...params,
    module: selectedValues<AttachmentModule>(filters.module),
    entityType: selectedValues<AttachableType>(filters.type),
    kind: selectedValues<AttachmentKindKey>(filters.kind),
    uploadedById: selectedValues(filters.uploader)?.[0],
    from: at.from,
    to: at.to,
  });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).documents;

  // Describes the CURRENT filter, not the whole table — narrowing to one module
  // turns the header into that module's storage figure.
  const summary = (total === 1 ? t.summaryOne : t.summary)
    .replace("{count}", total.toLocaleString(locale === "ar" ? "ar" : "en"))
    .replace("{size}", formatBytes(totalSize));

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} meta={summary} />

      <DataTable
        columns={documentColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        filters={defs}
        getRowId={(row) => row.id}
      />
    </Page>
  );
}

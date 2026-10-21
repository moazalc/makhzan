import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { getVendorCreditNotes, getVendorOptions } from "@/modules/invoices/queries";
import { creditNoteFilters, vendorFilter } from "@/modules/invoices/filters";
import type { ReturnMoneyStatus } from "@/modules/invoices/credit-note-status";
import { INVOICE_SORTABLE } from "@/modules/invoices/service";
import { vendorCreditNoteColumns } from "@/modules/invoices/credit-note-columns";
import { guardPage } from "@/lib/rbac/guard";

export default async function VendorCreditNotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: INVOICE_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const filterDefs = [vendorFilter(await getVendorOptions()), ...creditNoteFilters];
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);
  const { rows, total } = await getVendorCreditNotes({
    ...params,
    returnStatus: selectedValues<ReturnMoneyStatus>(filters.status),
    dateFrom: from,
    dateTo: to,
    customerId: filters.customerId.values[0],
  });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).invoices.creditNote;

  return (
    <Page>
      <PageHeader
        title={t.listTitle}
        subtitle={t.listSubtitlePurchase}
      />

      <DataTable
        columns={vendorCreditNoteColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/invoices/purchases/${row.id}`}
        filters={filterDefs}
      />
    </Page>
  );
}

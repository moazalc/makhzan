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
import { getGoodsReceipts, getVendorOptions } from "@/modules/invoices/queries";
import { receiptFilters, vendorFilter } from "@/modules/invoices/filters";
import type { ReceiptStatus } from "@/lib/generated/prisma/client";
import { RECEIPT_SORTABLE } from "@/modules/invoices/service";
import { receiptColumns } from "@/modules/invoices/receipt-columns";
import { guardPage } from "@/lib/rbac/guard";

// Goods receipts are created from a purchase order, never from here — this is a
// read-only register, so the toolbar carries no "new" action.
export default async function GoodsReceiptsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: RECEIPT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const filterDefs = [vendorFilter(await getVendorOptions()), ...receiptFilters];
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);
  const { rows, total } = await getGoodsReceipts({
    ...params,
    status: selectedValues<ReceiptStatus>(filters.status),
    dateFrom: from,
    dateTo: to,
    customerId: filters.customerId.values[0],
  });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.receipts;

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
      />

      <DataTable
        columns={receiptColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/invoices/purchases/receipts/${row.id}`}
        filters={filterDefs}
      />
    </Page>
  );
}

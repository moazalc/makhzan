import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { getGoodsReceipts } from "@/modules/invoices/queries";
import { receiptFilters } from "@/modules/invoices/filters";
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

  const filters = parseFilters(raw, receiptFilters);
  const { from, to } = dateBounds(filters.date);
  const { rows, total } = await getGoodsReceipts({
    ...params,
    status: selectedValues<ReceiptStatus>(filters.status),
    dateFrom: from,
    dateTo: to,
  });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.receipts;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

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
        filters={receiptFilters}
      />
    </div>
  );
}

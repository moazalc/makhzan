import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { DataTable } from "@/components/data-table/data-table";
import { getGoodsReceipts } from "@/modules/invoices/queries";
import { RECEIPT_SORTABLE } from "@/modules/invoices/service";
import { receiptColumns } from "@/modules/invoices/receipt-columns";

// Goods receipts are created from a purchase order, never from here — this is a
// read-only register, so the toolbar carries no "new" action.
export default async function GoodsReceiptsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: RECEIPT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const { rows, total } = await getGoodsReceipts(params);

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
      />
    </div>
  );
}

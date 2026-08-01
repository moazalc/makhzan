import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { getVendorInvoices } from "@/modules/invoices/queries";
import { invoiceFilters } from "@/modules/invoices/filters";
import type { InvoiceStatus } from "@/lib/generated/prisma/client";
import { INVOICE_SORTABLE } from "@/modules/invoices/service";
import { vendorInvoiceColumns } from "@/modules/invoices/vendor-invoice-columns";
import { guardPage } from "@/lib/rbac/guard";

export default async function VendorInvoicesPage({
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

  const filters = parseFilters(raw, invoiceFilters);
  const { from, to } = dateBounds(filters.date);
  const { rows, total } = await getVendorInvoices({
    ...params,
    status: selectedValues<InvoiceStatus>(filters.status),
    dateFrom: from,
    dateTo: to,
  });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.list;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={vendorInvoiceColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/invoices/purchases/${row.id}`}
        filters={invoiceFilters}
        export={{ resource: "purchase-invoices" }}
      />
    </div>
  );
}

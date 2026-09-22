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
import { getInvoices } from "@/modules/invoices/queries";
import { invoiceFilters } from "@/modules/invoices/filters";
import type { InvoiceStatus } from "@/lib/generated/prisma/client";
import { INVOICE_SORTABLE } from "@/modules/invoices/service";
import { invoiceColumns } from "@/modules/invoices/invoice-columns";
import { guardPage } from "@/lib/rbac/guard";

export default async function InvoicesPage({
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
  const { rows, total } = await getInvoices({
    ...params,
    status: selectedValues<InvoiceStatus>(filters.status),
    dateFrom: from,
    dateTo: to,
    // Set by drill-downs (the sales report's rows); there is no control for it.
    customerId: typeof raw.customerId === "string" ? raw.customerId : undefined,
  });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).invoices.list;

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
      />

      <DataTable
        columns={invoiceColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/invoices/${row.id}`}
        filters={invoiceFilters}
        export={{ resource: "invoices" }}
      />
    </Page>
  );
}

import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { ViewChips, viewHref } from "@/components/data-table/view-chips";
import { Page, PageHeader } from "@/components/layout/page";
import {
  getVendorInvoiceViewCounts,
  getVendorInvoices,
  getVendorOptions,
} from "@/modules/invoices/queries";
import { invoiceFilters, vendorFilter } from "@/modules/invoices/filters";
import type { InvoiceStatus } from "@/lib/generated/prisma/client";
import { INVOICE_SORTABLE, INVOICE_VIEWS, type InvoiceView } from "@/modules/invoices/service";
import { vendorInvoiceColumns } from "@/modules/invoices/vendor-invoice-columns";
import { dueState } from "@/modules/invoices/party-aging";
import { getSettings } from "@/modules/settings/service";
import { guardPage } from "@/lib/rbac/guard";

// ---------------------------------------------------------------------------
// The vendor invoice register (2026-09-22 redesign), the mirror of the sales
// one: chips for drafts to validate, bills still to pay and the OVERDUE ones,
// with counts; a vendor filter; "still to pay" and "due" where "paid" was.
// ---------------------------------------------------------------------------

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
  const rawView = typeof raw.view === "string" ? raw.view : null;
  const view = (INVOICE_VIEWS as readonly string[]).includes(rawView ?? "") ? (rawView as InvoiceView) : null;

  const vendors = await getVendorOptions();
  const filterDefs = [vendorFilter(vendors), ...invoiceFilters];
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);
  // The report drill-downs link here with `customerId`; an archived vendor is
  // not in the filter's options, but its bills should still be what shows.
  const customerId =
    filters.customerId.values[0] ?? (typeof raw.customerId === "string" ? raw.customerId : undefined);

  const [{ rows, total }, counts, settings] = await Promise.all([
    getVendorInvoices({
      ...params,
      status: selectedValues<InvoiceStatus>(filters.status),
      dateFrom: from,
      dateTo: to,
      customerId,
      view: view ?? undefined,
    }),
    getVendorInvoiceViewCounts({ customerId }),
    getSettings(),
  ]);

  // Overdue is judged here, against the grace period, so the column and the
  // chip say the same thing about the same row.
  const now = new Date();
  const listRows = rows.map((row) => ({
    ...row,
    due:
      row.status === "VALIDATED" || row.status === "PARTIALLY_PAID"
        ? dueState(row.dueDate?.toISOString() ?? null, settings.overdueInvoiceAlertDays, now)
        : undefined,
  }));

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.list;
  const path = "/invoices/purchases";
  const chips = [
    { key: "all", label: t.views.all, href: viewHref(path, raw, null), active: view === null },
    ...INVOICE_VIEWS.map((v) => ({
      key: v,
      label: t.views[v],
      href: viewHref(path, raw, v),
      active: view === v,
      count: counts[v],
      alert: v === "late",
    })),
  ];

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <ViewChips chips={chips} />
      <DataTable
        columns={vendorInvoiceColumns}
        rows={listRows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/invoices/purchases/${row.id}`}
        filters={filterDefs}
        export={{ resource: "purchase-invoices" }}
      />
    </Page>
  );
}

import { getCellContext } from "@/components/data-table/context";
import { MainTotal } from "@/components/ui/money-pair";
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
  getCustomerOptions,
  getInvoiceViewCounts,
  getInvoices,
} from "@/modules/invoices/queries";
import {
  invoiceFilters,
  partyFilter,
  saleInvoiceExtraFilters,
  saleInvoiceExtraParams,
} from "@/modules/invoices/filters";
import { getAccountOptions } from "@/modules/banking/queries";
import { Prisma, type InvoiceStatus } from "@/lib/generated/prisma/client";
import { INVOICE_SORTABLE, SALE_INVOICE_VIEWS, type InvoiceView } from "@/modules/invoices/service";
import { invoiceColumns } from "@/modules/invoices/invoice-columns";
import { dueState } from "@/modules/invoices/party-aging";
import { getSettings } from "@/modules/settings/service";
import { guardPage } from "@/lib/rbac/guard";

// ---------------------------------------------------------------------------
// The sales invoice register (2026-09-22 redesign): chips for what the list is
// mostly opened for — drafts to finish, unpaid, LATE — with counts, a customer
// filter, and "still owed" and "due" where "paid" used to be.
// ---------------------------------------------------------------------------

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
  const rawView = typeof raw.view === "string" ? raw.view : null;
  const view = (SALE_INVOICE_VIEWS as readonly string[]).includes(rawView ?? "") ? (rawView as InvoiceView) : null;

  const [customers, accounts] = await Promise.all([getCustomerOptions(), getAccountOptions()]);
  const filterDefs = [partyFilter(customers), ...invoiceFilters, ...saleInvoiceExtraFilters(accounts)];
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);
  const customerId = filters.customerId.values[0];

  const [{ rows, total, totals }, counts, settings] = await Promise.all([
    getInvoices({
      ...params,
      status: selectedValues<InvoiceStatus>(filters.status),
      dateFrom: from,
      dateTo: to,
      customerId,
      view: view ?? undefined,
      ...saleInvoiceExtraParams(filters),
    }),
    getInvoiceViewCounts({ customerId }),
    getSettings(),
  ]);

  // Late is judged here, against the grace period, so the column and the
  // "Late" chip say the same thing about the same row.
  const now = new Date();
  const listRows = rows.map((row) => ({
    ...row,
    due:
      row.status === "VALIDATED" || row.status === "PARTIALLY_PAID"
        ? dueState(row.dueDate?.toISOString() ?? null, settings.overdueInvoiceAlertDays, now)
        : undefined,
  }));

  const ctx = await getCellContext();
  const { locale } = ctx;
  const t = (await getDictionary(locale)).invoices.list;
  const chips = [
    { key: "all", label: t.views.all, href: viewHref("/invoices", raw, null), active: view === null },
    ...SALE_INVOICE_VIEWS.map((v) => ({
      key: v,
      label: t.views[v],
      href: viewHref("/invoices", raw, v),
      active: view === v,
      count: counts[v],
      alert: v === "late",
    })),
  ];

  const mainTotal = totals.reduce<Prisma.Decimal | null>(
    (sum, r) => (sum && r.totalMain ? sum.plus(r.totalMain) : null),
    new Prisma.Decimal(0),
  );

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <ViewChips chips={chips} />
      <DataTable
        columns={invoiceColumns}
        rows={listRows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/invoices/${row.id}`}
        filters={filterDefs}
        export={{ resource: "invoices" }}
        totals={{
          total: <MainTotal lines={totals} main={mainTotal} ctx={ctx} />,
          remaining: <MainTotal lines={totals.map((r) => ({ currency: r.currency, total: r.remaining }))} ctx={ctx} />,
        }}
      />
    </Page>
  );
}

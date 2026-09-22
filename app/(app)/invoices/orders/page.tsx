import Link from "next/link";
import { Plus } from "lucide-react";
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
import { buttonVariants } from "@/components/ui/button";
import { getCustomerOptions, getOrderViewCounts, getOrders } from "@/modules/invoices/queries";
import { orderFilters, partyFilter } from "@/modules/invoices/filters";
import type { OrderStatus } from "@/lib/generated/prisma/client";
import { ORDER_SORTABLE, ORDER_VIEWS, type OrderView } from "@/modules/invoices/service";
import { orderColumns } from "@/modules/invoices/order-columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

// ---------------------------------------------------------------------------
// Sale orders (2026-09-22 redesign): chips for the stages an order sits in —
// above all "to invoice", confirmed orders holding stock and billing nothing,
// each marked with how long it has waited — and a customer filter.
// ---------------------------------------------------------------------------

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: ORDER_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });
  const rawView = typeof raw.view === "string" ? raw.view : null;
  const view = ORDER_VIEWS.includes(rawView as OrderView) ? (rawView as OrderView) : null;

  const customers = await getCustomerOptions();
  const filterDefs = [partyFilter(customers), ...orderFilters];
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);
  const customerId = filters.customerId.values[0];

  const [{ rows, total }, counts] = await Promise.all([
    getOrders({
      ...params,
      status: selectedValues<OrderStatus>(filters.status),
      dateFrom: from,
      dateTo: to,
      customerId,
      view: view ?? undefined,
    }),
    getOrderViewCounts({ customerId }),
  ]);
  const user = await getCurrentUser();
  const canCreate = can(user, "invoices:create");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).invoices.orders;
  const chips = [
    { key: "all", label: t.views.all, href: viewHref("/invoices/orders", raw, null), active: view === null },
    ...ORDER_VIEWS.map((v) => ({
      key: v,
      label: t.views[v],
      href: viewHref("/invoices/orders", raw, v),
      active: view === v,
      count: counts[v],
      alert: v === "toInvoice",
    })),
  ];

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={
          canCreate ? (
            <Link href="/invoices/orders/new" className={cn(buttonVariants({ size: "sm" }))}>
              <Plus />
              {t.new}
            </Link>
          ) : undefined
        }
      />
      <ViewChips chips={chips} />
      <DataTable
        columns={orderColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/invoices/orders/${row.id}`}
        filters={filterDefs}
      />
    </Page>
  );
}

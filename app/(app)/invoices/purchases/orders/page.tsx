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
import {
  getPurchaseOrderViewCounts,
  getPurchaseOrders,
  getVendorOptions,
} from "@/modules/invoices/queries";
import { orderFilters, vendorFilter } from "@/modules/invoices/filters";
import type { OrderStatus } from "@/lib/generated/prisma/client";
import {
  ORDER_SORTABLE,
  PURCHASE_ORDER_VIEWS,
  type PurchaseOrderView,
} from "@/modules/invoices/service";
import { purchaseOrderColumns } from "@/modules/invoices/purchase-order-columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

// ---------------------------------------------------------------------------
// Purchase orders (2026-09-22 redesign): chips for the stages a PO sits in —
// waiting for the vendor's bill, goods still to come in — a vendor filter,
// and on each row how much has been received and which bill it became.
// ---------------------------------------------------------------------------

export default async function PurchaseOrdersPage({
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
  const view = PURCHASE_ORDER_VIEWS.includes(rawView as PurchaseOrderView)
    ? (rawView as PurchaseOrderView)
    : null;

  const vendors = await getVendorOptions();
  const filterDefs = [vendorFilter(vendors), ...orderFilters];
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);
  const customerId = filters.customerId.values[0];

  const [{ rows, total }, counts] = await Promise.all([
    getPurchaseOrders({
      ...params,
      status: selectedValues<OrderStatus>(filters.status),
      dateFrom: from,
      dateTo: to,
      customerId,
      purchaseView: view ?? undefined,
    }),
    getPurchaseOrderViewCounts({ customerId }),
  ]);
  const user = await getCurrentUser();
  const canCreate = can(user, "invoices:create");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.orders;
  const path = "/invoices/purchases/orders";
  const chips = [
    { key: "all", label: t.views.all, href: viewHref(path, raw, null), active: view === null },
    ...PURCHASE_ORDER_VIEWS.map((v) => ({
      key: v,
      label: t.views[v],
      href: viewHref(path, raw, v),
      active: view === v,
      count: counts[v],
    })),
  ];

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={
          canCreate ? (
            <Link href="/invoices/purchases/orders/new" className={cn(buttonVariants({ size: "sm" }))}>
              <Plus />
              {t.new}
            </Link>
          ) : undefined
        }
      />
      <ViewChips chips={chips} />
      <DataTable
        columns={purchaseOrderColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/invoices/purchases/orders/${row.id}`}
        filters={filterDefs}
      />
    </Page>
  );
}

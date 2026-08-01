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
import { buttonVariants } from "@/components/ui/button";
import { getPurchaseOrders } from "@/modules/invoices/queries";
import { orderFilters } from "@/modules/invoices/filters";
import type { OrderStatus } from "@/lib/generated/prisma/client";
import { ORDER_SORTABLE } from "@/modules/invoices/service";
import { purchaseOrderColumns } from "@/modules/invoices/purchase-order-columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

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

  const filters = parseFilters(raw, orderFilters);
  const { from, to } = dateBounds(filters.date);
  const { rows, total } = await getPurchaseOrders({
    ...params,
    status: selectedValues<OrderStatus>(filters.status),
    dateFrom: from,
    dateTo: to,
  });
  const user = await getCurrentUser();
  const canCreate = can(user, "invoices:create");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.orders;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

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
        filters={orderFilters}
        toolbar={
          canCreate ? (
            <Link
              href="/invoices/purchases/orders/new"
              className={cn(buttonVariants({ size: "sm" }))}
            >
              <Plus />
              {t.new}
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}

import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { parseFilters } from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { buttonVariants } from "@/components/ui/button";
import { getWarehouses } from "@/modules/warehouses/queries";
import { WAREHOUSE_SORTABLE } from "@/modules/warehouses/service";
import { warehouseColumns } from "@/modules/warehouses/columns";
import { warehouseFilters } from "@/modules/warehouses/filters";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function WarehousesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("warehouses:read");
  const raw = await searchParams;
  const filters = parseFilters(raw, warehouseFilters);
  const status =
    filters.status.values[0] === "archived" ? "archived" : "active";

  const params = parseListParams(raw, {
    sortable: WAREHOUSE_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const { rows, total } = await getWarehouses({ ...params, status });

  const user = await getCurrentUser();
  const canCreate = can(user, "warehouses:create");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).warehouses;
  const heading = status === "archived" ? t.archived : t.all;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{heading}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={warehouseColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/products/warehouses/${row.id}`}
        filters={warehouseFilters}
        toolbar={
          canCreate ? (
            <Link
              href="/products/warehouses/new"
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

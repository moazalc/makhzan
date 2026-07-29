import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { getMovements, getWarehouseOptions } from "@/modules/warehouses/queries";
import { MOVEMENT_SORTABLE } from "@/modules/warehouses/service";
import { movementColumns } from "@/modules/warehouses/movement-columns";
import { movementFilters } from "@/modules/warehouses/filters";
import type { StockMovementType } from "@/lib/generated/prisma/client";
import { guardPage } from "@/lib/rbac/guard";

export default async function MovementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("stock:read");
  const raw = await searchParams;
  const warehouses = await getWarehouseOptions();
  const filterDefs = movementFilters(warehouses);
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);

  const params = parseListParams(raw, {
    sortable: MOVEMENT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const { rows, total } = await getMovements({
    ...params,
    type: selectedValues<StockMovementType>(filters.type),
    warehouseId: filters.warehouseId.values[0],
    dateFrom: from,
    dateTo: to,
  });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).warehouses;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.movements.title}</h1>
        <p className="text-sm text-muted-foreground">{t.movements.subtitle}</p>
      </div>

      <DataTable
        columns={movementColumns({ showWarehouse: true })}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        filters={filterDefs}
        export={{ resource: "stock-movements" }}
      />
    </div>
  );
}

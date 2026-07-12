import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { DataTable } from "@/components/data-table/data-table";
import { getMovements } from "@/modules/warehouses/queries";
import { MOVEMENT_SORTABLE } from "@/modules/warehouses/service";
import { movementColumns } from "@/modules/warehouses/movement-columns";
import type { StockMovementType } from "@/lib/generated/prisma/client";

const TYPES = [
  "INITIAL",
  "PURCHASE_IN",
  "SALE_OUT",
  "TRANSFER_IN",
  "TRANSFER_OUT",
  "ADJUSTMENT",
] as const;

export default async function MovementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const type =
    typeof raw.type === "string" && (TYPES as readonly string[]).includes(raw.type)
      ? (raw.type as StockMovementType)
      : undefined;

  const params = parseListParams(raw, {
    sortable: MOVEMENT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const { rows, total } = await getMovements({ ...params, type });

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
      />
    </div>
  );
}

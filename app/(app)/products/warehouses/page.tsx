import Link from "next/link";
import { Plus, Printer } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { parseFilters } from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { buttonVariants } from "@/components/ui/button";
import { getWarehouseListFigures, getWarehouses } from "@/modules/warehouses/queries";
import { getMainCurrency } from "@/lib/fx";
import { WAREHOUSE_SORTABLE } from "@/modules/warehouses/service";
import { warehouseColumns } from "@/modules/warehouses/columns";
import { warehouseFilters } from "@/modules/warehouses/filters";
import { ReorderReportMenu } from "@/modules/warehouses/components/reorder-report-menu";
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
  // Value and reorder counts are stock figures; without `stock:read` the
  // columns stay empty rather than the page refusing.
  const figures = can(user, "stock:read")
    ? await getWarehouseListFigures(rows.map((r) => r.id))
    : null;
  const mainCurrency = await getMainCurrency();
  const listRows = rows.map((row) => ({
    ...row,
    figures: figures?.get(row.id) ?? null,
    measureCurrency: mainCurrency,
  }));

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.warehouses;
  const heading = status === "archived" ? t.archived : t.all;

  return (
    <Page>
      <PageHeader
        title={heading}
        subtitle={t.subtitle}
        actions={
          <>
            {/* Two things that only exist on screen today: what to reorder,
                and what to count. The reorder report also downloads, because
                its rows get re-typed into a purchase order; the count sheet is
                paper by definition — it is carried around with a pen. */}
            <ReorderReportMenu />
            <Link
              href="/products/warehouses/count-sheet"
              target="_blank"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Printer />
              {dict.warehouses.countSheet.action}
            </Link>
            {canCreate && (
              <Link
                href="/products/warehouses/new"
                className={cn(buttonVariants({ size: "sm" }))}
              >
                <Plus />
                {t.new}
              </Link>
            )}
          </>
        }
      />

      <DataTable
        columns={warehouseColumns}
        rows={listRows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/products/warehouses/${row.id}`}
        filters={warehouseFilters}
      />
    </Page>
  );
}

import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { buttonVariants } from "@/components/ui/button";
import { getProducts, getCategoryOptions } from "@/modules/products/queries";
import { PRODUCT_SORTABLE } from "@/modules/products/service";
import { productColumns } from "@/modules/products/columns";
import { productFilters } from "@/modules/products/filters";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("products:read");
  const raw = await searchParams;
  const categories = await getCategoryOptions();
  const filterDefs = productFilters(categories);
  const filters = parseFilters(raw, filterDefs);
  const status = filters.status.values[0] === "archived" ? "archived" : "active";

  const params = parseListParams(raw, {
    sortable: PRODUCT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const { rows, total } = await getProducts({
    ...params,
    status,
    category: filters.category.values[0],
    nature: selectedValues(filters.nature),
  });

  const user = await getCurrentUser();
  const canCreate = can(user, "products:create");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const heading = status === "archived" ? dict.products.archived : dict.products.all;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{heading}</h1>
          <p className="text-sm text-muted-foreground">{dict.products.subtitle}</p>
        </div>
      </div>

      <DataTable
        columns={productColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/products/${row.id}`}
        filters={filterDefs}
        export={{ resource: "products" }}
        toolbar={
          canCreate ? (
            <Link href="/products/new" className={cn(buttonVariants({ size: "sm" }))}>
              <Plus />
              {dict.products.new}
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}

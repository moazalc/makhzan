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
import { Page, PageHeader } from "@/components/layout/page";
import { buttonVariants } from "@/components/ui/button";
import {
  getProducts,
  getCategoryOptions,
  getManufacturerOptions,
  getProductAvailability,
} from "@/modules/products/queries";
import { NO_AVAILABILITY } from "@/modules/products/availability";
import { PRODUCT_SORTABLE } from "@/modules/products/service";
import { productColumns } from "@/modules/products/columns";
import { withCatalogHeaders } from "@/lib/catalog-profile";
import { catalogProfile } from "@/lib/preferences";
import { productFilters } from "@/modules/products/filters";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";
import { countPriceDrift } from "@/modules/products/reprice";

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("products:read");
  const raw = await searchParams;
  const [categories, manufacturers] = await Promise.all([
    getCategoryOptions(),
    getManufacturerOptions(),
  ]);
  const filterDefs = productFilters(categories, manufacturers);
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
    manufacturer: filters.manufacturer.values[0],
    nature: selectedValues(filters.nature),
  });

  // Stock for the page's rows only, after the page is known — the Available
  // column and its ⓘ (modules/products/availability.ts).
  const availability = await getProductAvailability(rows.map((row) => row.id));
  const listRows = rows.map((row) => ({
    ...row,
    availability: availability.get(row.id) ?? NO_AVAILABILITY,
  }));

  const user = await getCurrentUser();
  const canCreate = can(user, "products:create");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const heading = status === "archived" ? dict.products.archived : dict.products.all;

  // The safety net for the one weakness of "prices change when he presses
  // apply": forgetting to press it. Costs move on every receipt, and without
  // this a part repriced in 2022 would sit at a 2022 price until someone
  // happened to notice. Only on the active list — an archived part is not
  // being sold, so its price being out of step is not a problem to fix.
  const driftCount = status === "archived" ? 0 : await countPriceDrift();

  return (
    <Page>
      <PageHeader
        title={heading}
        subtitle={dict.products.subtitle}
        actions={
          canCreate ? (
            <Link
              href="/products/new"
              className={cn(buttonVariants({ size: "sm" }))}
            >
              <Plus />
              {dict.products.new}
            </Link>
          ) : undefined
        }
      />

      {driftCount > 0 && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm">
          <span>
            {dict.products.pricing.driftBanner.replace("{n}", String(driftCount))}
          </span>
          <Link href="/products/pricing?drifted=1" className="font-medium underline">
            {dict.products.pricing.driftLink}
          </Link>
        </p>
      )}

      <DataTable
        columns={withCatalogHeaders(productColumns, await catalogProfile())}
        rows={listRows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/products/${row.id}`}
        filters={filterDefs}
        export={{ resource: "products" }}
      />
    </Page>
  );
}

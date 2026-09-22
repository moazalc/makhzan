import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { getManufacturerOptions, getManufacturers } from "@/modules/products/queries";
import { MANUFACTURER_SORTABLE } from "@/modules/products/service";
import { manufacturerColumns } from "@/modules/products/manufacturer-columns";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { ManufacturerDialog } from "@/modules/products/components/catalog-dialogs";
import { guardPage } from "@/lib/rbac/guard";

export default async function ManufacturersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("manufacturers:manage");
  const locale = await getLocale();
  const t = (await getDictionary(locale)).products.manufacturers;

  const params = parseListParams(await searchParams, {
    sortable: MANUFACTURER_SORTABLE,
    defaultSort: { field: "name", dir: "asc" },
  });
  const [{ rows, total }, all] = await Promise.all([
    getManufacturers(params),
    // Every make, for the merge picker — a duplicate is rarely on the same page.
    getManufacturerOptions(),
  ]);

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={<ManufacturerDialog mode={{ kind: "new" }} />}
      />

      <DataTable
        columns={manufacturerColumns}
        rows={rows.map((row) => ({
          ...row,
          mergeOptions: all.filter((m) => m.id !== row.id).map((m) => ({ id: m.id, label: m.name })),
        }))}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
      />
    </Page>
  );
}

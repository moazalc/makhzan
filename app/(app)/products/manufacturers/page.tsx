import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { getManufacturers } from "@/modules/products/queries";
import { MANUFACTURER_SORTABLE } from "@/modules/products/service";
import { manufacturerColumns } from "@/modules/products/manufacturer-columns";
import { createManufacturerAction } from "@/modules/products/actions";
import { DataTable } from "@/components/data-table/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CountrySelect } from "@/components/ui/country-select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { guardPage } from "@/lib/rbac/guard";

export default async function ManufacturersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("manufacturers:manage");
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.products.manufacturers;

  const params = parseListParams(await searchParams, {
    sortable: MANUFACTURER_SORTABLE,
    defaultSort: { field: "name", dir: "asc" },
  });
  const { rows, total } = await getManufacturers(params);

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.newHeading}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createManufacturerAction} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="name">{t.name}</Label>
              <Input id="name" name="name" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="nameEn">{t.nameEn}</Label>
              <Input id="nameEn" name="nameEn" dir="ltr" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="country">{t.country}</Label>
              <CountrySelect id="country" name="country" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="note">{t.note}</Label>
              <Input id="note" name="note" />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">{t.add}</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <DataTable
        columns={manufacturerColumns}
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

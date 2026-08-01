import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { getManufacturers } from "@/modules/products/queries";
import { MANUFACTURER_SORTABLE } from "@/modules/products/service";
import { manufacturerColumns } from "@/modules/products/manufacturer-columns";
import { createManufacturerAction } from "@/modules/products/actions";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { SectionCard } from "@/components/layout/detail";
import { FormGrid, FormSpan } from "@/components/layout/form";
import { Field } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CountrySelect } from "@/components/ui/country-select";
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
    <Page width="narrow">
      <PageHeader title={t.title} subtitle={t.subtitle} />

      <SectionCard title={t.newHeading}>
        <form action={createManufacturerAction}>
          <FormGrid>
            <Field id="name" label={t.name}>
              <Input id="name" name="name" required />
            </Field>
            <Field id="nameEn" label={t.nameEn}>
              <Input id="nameEn" name="nameEn" dir="ltr" />
            </Field>
            <Field id="country" label={t.country}>
              <CountrySelect id="country" name="country" />
            </Field>
            <Field id="note" label={t.note}>
              <Input id="note" name="note" />
            </Field>
            <FormSpan>
              <Button type="submit">{t.add}</Button>
            </FormSpan>
          </FormGrid>
        </form>
      </SectionCard>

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
    </Page>
  );
}

import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { getCategories, getCategoryTree } from "@/modules/products/queries";
import { categoryColumns } from "@/modules/products/category-columns";
import { createCategoryAction } from "@/modules/products/actions";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { SectionCard } from "@/components/layout/detail";
import { FormGrid, FormSpan } from "@/components/layout/form";
import { Field } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CategoryParentSelect } from "@/modules/products/components/category-parent-select";
import { guardPage } from "@/lib/rbac/guard";

export default async function ProductCategoriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("product-categories:manage");
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.products.categories;

  // Tree order is preserved (no column sorting) so parents lead their children.
  const params = parseListParams(await searchParams, { sortable: [] });
  const [{ rows, total }, tree] = await Promise.all([
    getCategories(params),
    getCategoryTree(),
  ]);

  return (
    <Page width="narrow">
      <PageHeader title={t.title} subtitle={t.subtitle} />

      <SectionCard title={t.newHeading}>
        <form action={createCategoryAction}>
          <FormGrid>
            <Field id="name" label={t.name}>
              <Input id="name" name="name" dir="rtl" required />
            </Field>
            <Field id="nameEn" label={t.nameEn}>
              <Input id="nameEn" name="nameEn" dir="ltr" />
            </Field>
            <FormSpan>
              <Field id="parentId" label={t.parent}>
                <CategoryParentSelect
                  id="parentId"
                  name="parentId"
                  options={tree}
                  defaultValue=""
                />
              </Field>
            </FormSpan>
            <FormSpan>
              <Button type="submit">{t.add}</Button>
            </FormSpan>
          </FormGrid>
        </form>
      </SectionCard>

      <DataTable
        columns={categoryColumns}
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

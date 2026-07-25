import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { getCategories, getCategoryTree } from "@/modules/products/queries";
import { categoryColumns } from "@/modules/products/category-columns";
import { createCategoryAction } from "@/modules/products/actions";
import { DataTable } from "@/components/data-table/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CategoryParentSelect } from "@/modules/products/components/category-parent-select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.newHeading}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createCategoryAction} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="name">{t.name}</Label>
              <Input id="name" name="name" dir="rtl" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="nameEn">{t.nameEn}</Label>
              <Input id="nameEn" name="nameEn" dir="ltr" />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="parentId">{t.parent}</Label>
              <CategoryParentSelect
                id="parentId"
                name="parentId"
                options={tree}
                defaultValue=""
              />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">{t.add}</Button>
            </div>
          </form>
        </CardContent>
      </Card>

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
    </div>
  );
}

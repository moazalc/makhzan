import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCategoryTree } from "@/modules/products/queries";
import { Page, PageHeader } from "@/components/layout/page";
import { CategoryTree } from "@/modules/products/components/category-tree";
import { CategoryDialog } from "@/modules/products/components/catalog-dialogs";
import { guardPage } from "@/lib/rbac/guard";

export default async function ProductCategoriesPage() {
  await guardPage("product-categories:manage");
  const locale = await getLocale();
  const t = (await getDictionary(locale)).products.categories;
  // The whole tree, unpaged: a catalogue has tens of categories, not
  // thousands, and a page break inside a tree splits a parent from its children.
  const tree = await getCategoryTree();

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <CategoryDialog
            mode={{ kind: "new" }}
            parents={tree.map((c) => ({ id: c.id, name: c.name, nameEn: c.nameEn, depth: c.depth }))}
          />
        }
      />
      <CategoryTree nodes={tree} canManage />
    </Page>
  );
}

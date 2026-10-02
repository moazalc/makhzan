import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ProductForm } from "@/modules/products/components/product-form";
import { createProductAction } from "@/modules/products/actions";
import { getCategoryTree, getManufacturerOptions } from "@/modules/products/queries";
import { peekNextProductRef } from "@/modules/products/service";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { catalogProfile } from "@/lib/preferences";

export default async function NewProductPage() {
  await guardPage("products:create");
  const locale = await getLocale();
  const dict = await getDictionary(locale);

  const [nextRef, categories, manufacturers] = await Promise.all([
    peekNextProductRef(),
    getCategoryTree(),
    getManufacturerOptions(),
  ]);

  return (
    <Page>
      <PageHeader title={dict.products.newTitle} />
      <ProductForm
        catalogProfile={await catalogProfile()}
        action={createProductAction}
        nextRef={nextRef}
        categories={categories}
        manufacturers={manufacturers}
      />
    </Page>
  );
}

import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ProductForm } from "@/modules/products/components/product-form";
import { createProductAction } from "@/modules/products/actions";
import { getCategoryTree, getManufacturerOptions } from "@/modules/products/queries";
import { peekNextProductRef } from "@/modules/products/service";
import { Page, PageHeader } from "@/components/layout/page";
import { perMainRates } from "@/lib/fx";
import { guardPage } from "@/lib/rbac/guard";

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
        perMain={await perMainRates()}
        action={createProductAction}
        nextRef={nextRef}
        categories={categories}
        manufacturers={manufacturers}
      />
    </Page>
  );
}

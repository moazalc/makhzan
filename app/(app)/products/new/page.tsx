import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ProductForm } from "@/modules/products/components/product-form";
import { createProductAction } from "@/modules/products/actions";
import { getCategoryTree, getManufacturerOptions } from "@/modules/products/queries";
import { peekNextProductRef } from "@/modules/products/service";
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
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{dict.products.newTitle}</h1>
      <ProductForm
        action={createProductAction}
        nextRef={nextRef}
        categories={categories}
        manufacturers={manufacturers}
      />
    </div>
  );
}

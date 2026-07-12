import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ProductForm } from "@/modules/products/components/product-form";
import { updateProductAction } from "@/modules/products/actions";
import { getProductById, getCategoryTree, getManufacturerOptions } from "@/modules/products/queries";
import { serializeProductForForm } from "@/modules/products/serialize";

export default async function EditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [record, categories, manufacturers] = await Promise.all([
    getProductById(id),
    getCategoryTree(),
    getManufacturerOptions(),
  ]);
  if (!record) notFound();

  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{dict.products.editTitle}</h1>
      <ProductForm
        action={updateProductAction.bind(null, id)}
        initial={serializeProductForForm(record)}
        categories={categories}
        manufacturers={manufacturers}
      />
    </div>
  );
}

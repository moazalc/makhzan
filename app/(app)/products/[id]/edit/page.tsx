import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ProductForm } from "@/modules/products/components/product-form";
import { updateProductAction } from "@/modules/products/actions";
import { getProductById, getCategoryTree, getManufacturerOptions } from "@/modules/products/queries";
import { serializeProductForForm } from "@/modules/products/serialize";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function EditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("products:read", "products:update");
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
    <Page width="narrow">
      <PageHeader
        title={dict.products.editTitle}
        breadcrumbs={[
          { label: record.label, href: `/products/${id}` },
          { label: dict.products.editTitle },
        ]}
      />
      <ProductForm
        action={updateProductAction.bind(null, id)}
        initial={serializeProductForForm(record)}
        categories={categories}
        manufacturers={manufacturers}
      />
    </Page>
  );
}

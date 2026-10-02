import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ProductForm } from "@/modules/products/components/product-form";
import { updateProductAction } from "@/modules/products/actions";
import { getProductById, getCategoryTree, getManufacturerOptions } from "@/modules/products/queries";
import { serializeProductForForm } from "@/modules/products/serialize";
import { listProductPhotos } from "@/modules/products/photos";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { catalogProfile } from "@/lib/preferences";

export default async function EditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("products:read", "products:update");
  const { id } = await params;
  const [record, categories, manufacturers, photos] = await Promise.all([
    getProductById(id),
    getCategoryTree(),
    getManufacturerOptions(),
    listProductPhotos(id),
  ]);
  if (!record) notFound();

  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <Page>
      <PageHeader
        title={dict.products.editTitle}
        breadcrumbs={[
          { label: record.label, href: `/products/${id}` },
          { label: dict.products.editTitle },
        ]}
      />
      <ProductForm
        catalogProfile={await catalogProfile()}
        action={updateProductAction.bind(null, id)}
        initial={serializeProductForForm(record)}
        existingPhotos={photos.map((photo) => ({
          id: photo.id,
          originalName: photo.originalName,
          isPrimary: photo.isPrimary,
        }))}
        categories={categories}
        manufacturers={manufacturers}
      />
    </Page>
  );
}

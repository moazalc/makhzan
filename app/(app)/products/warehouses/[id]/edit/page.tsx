import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { WarehouseForm } from "@/modules/warehouses/components/warehouse-form";
import { updateWarehouseAction } from "@/modules/warehouses/actions";
import { getWarehouseById } from "@/modules/warehouses/queries";
import { serializeWarehouseForForm } from "@/modules/warehouses/serialize";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function EditWarehousePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("warehouses:read", "warehouses:update");
  const { id } = await params;
  const record = await getWarehouseById(id);
  if (!record) notFound();

  const locale = await getLocale();
  const t = (await getDictionary(locale)).warehouses;
  const initial = serializeWarehouseForForm(record);

  return (
    <Page width="narrow">
      <PageHeader
        title={t.editTitle}
        breadcrumbs={[
          { label: initial.name, href: `/products/warehouses/${id}` },
          { label: t.editTitle },
        ]}
      />
      <WarehouseForm
        action={updateWarehouseAction.bind(null, id)}
        initial={initial}
      />
    </Page>
  );
}

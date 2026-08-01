import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { WarehouseForm } from "@/modules/warehouses/components/warehouse-form";
import { createWarehouseAction } from "@/modules/warehouses/actions";
import { peekNextWarehouseRef } from "@/modules/warehouses/service";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewWarehousePage() {
  await guardPage("warehouses:create");
  const locale = await getLocale();
  const t = (await getDictionary(locale)).warehouses;
  const nextRef = await peekNextWarehouseRef();

  return (
    <Page width="narrow">
      <PageHeader title={t.newTitle} />
      <WarehouseForm action={createWarehouseAction} nextRef={nextRef} />
    </Page>
  );
}

import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { WarehouseForm } from "@/modules/warehouses/components/warehouse-form";
import { createWarehouseAction } from "@/modules/warehouses/actions";
import { peekNextWarehouseRef } from "@/modules/warehouses/service";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewWarehousePage() {
  await guardPage("warehouses:create");
  const locale = await getLocale();
  const t = (await getDictionary(locale)).warehouses;
  const nextRef = await peekNextWarehouseRef();

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t.newTitle}</h1>
      <WarehouseForm action={createWarehouseAction} nextRef={nextRef} />
    </div>
  );
}

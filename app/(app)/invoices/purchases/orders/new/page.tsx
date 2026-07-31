import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getVendorOptions,
  getPurchasableProductPage,
  getDailyRates,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { PurchaseOrderBuilder } from "@/modules/invoices/components/purchase-order-builder";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";

export default async function NewPurchaseOrderPage() {
  await guardPage("invoices:read", "invoices:create");
  const [vendors, firstPage] = await Promise.all([
    getVendorOptions(),
    getPurchasableProductPage({ page: 1 }),
  ]);

  const vendorData = vendors.map((v) => ({
    id: v.id,
    code: v.code,
    name: v.name,
    currency: v.currency ?? "LYD",
  }));

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.form;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>
      <PurchaseOrderBuilder
        vendors={vendorData}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        baseCurrency={await getBaseCurrency()}
        dailyRates={await getDailyRates()}
      />
    </div>
  );
}

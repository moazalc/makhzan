import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getVendorOptions,
  getPurchasableProductPage,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { PurchaseOrderBuilder } from "@/modules/invoices/components/purchase-order-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency, perMainRates } from "@/lib/fx";

export default async function NewPurchaseOrderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read", "invoices:create");
  // Preselected when arriving from a party's page (`?party=`).
  // `?q=` opens the catalogue on a search — "New order" from a product's page.
  const { party, q } = await searchParams;
  const initialQuery = typeof q === "string" && q.trim() ? q.trim() : undefined;
  const mainCurrency = await getMainCurrency();
  const [vendors, firstPage] = await Promise.all([
    getVendorOptions(),
    getPurchasableProductPage({ page: 1, q: initialQuery }),
  ]);

  const vendorData = vendors.map((v) => ({
    id: v.id,
    code: v.code,
    name: v.name,
    currency: v.currency ?? mainCurrency,
  }));

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.form;

  return (
    <Page>
      <PurchaseOrderBuilder
        heading={{ title: t.title, subtitle: t.subtitle }}
        vendors={vendorData}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        mainCurrency={mainCurrency}
        perMain={await perMainRates()}
        initialVendorId={typeof party === "string" ? party : undefined}
        initialQuery={initialQuery}
      />
    </Page>
  );
}

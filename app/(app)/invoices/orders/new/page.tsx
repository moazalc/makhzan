import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getCustomerOptions,
  getSellableProductPage,
  getDailyRates,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { OrderBuilder } from "@/modules/invoices/components/order-builder";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";

export default async function NewOrderPage() {
  await guardPage("invoices:read", "invoices:create");
  // Only the first page of the catalog — the builder searches/paginates the rest
  // through a server action rather than shipping thousands of SKUs to the client.
  const [customers, firstPage] = await Promise.all([
    getCustomerOptions(),
    getSellableProductPage({ page: 1 }),
  ]);

  const customerData = customers.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    currency: c.currency ?? "LYD",
  }));

  const locale = await getLocale();
  const t = (await getDictionary(locale)).invoices.form;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>
      <OrderBuilder
        customers={customerData}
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

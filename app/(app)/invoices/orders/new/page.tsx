import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getCustomerOptions,
  getSellableProductPage,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { OrderBuilder } from "@/modules/invoices/components/order-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency, perMainRates } from "@/lib/fx";

export default async function NewOrderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read", "invoices:create");
  // Preselected when arriving from a party's page (`?party=`).
  // `?q=` opens the catalogue on a search — "New order" from a product's page.
  const { party, q } = await searchParams;
  const initialQuery = typeof q === "string" && q.trim() ? q.trim() : undefined;
  // Only the first page of the catalog — the builder searches/paginates the rest
  // through a server action rather than shipping thousands of SKUs to the client.
  const mainCurrency = await getMainCurrency();
  const [customers, firstPage] = await Promise.all([
    getCustomerOptions(),
    getSellableProductPage({ page: 1, q: initialQuery }),
  ]);

  const customerData = customers.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    currency: c.currency ?? mainCurrency,
  }));

  const locale = await getLocale();
  const t = (await getDictionary(locale)).invoices.form;

  return (
    <Page>
      <OrderBuilder
        heading={{ title: t.title, subtitle: t.subtitle }}
        customers={customerData}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        mainCurrency={mainCurrency}
        perMain={await perMainRates()}
        initialCustomerId={typeof party === "string" ? party : undefined}
        initialQuery={initialQuery}
      />
    </Page>
  );
}

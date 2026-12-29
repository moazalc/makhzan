import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getMainCurrency } from "@/lib/fx";
import { guardPage } from "@/lib/rbac/guard";
import {
  getPaymentAccounts,
  getSellableProductPage,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { DocumentBuilder } from "@/modules/invoices/components/document-builder";
import { Page, PageHeader } from "@/components/layout/page";
import { Banner } from "@/components/ui/banner";

// ---------------------------------------------------------------------------
// The counter (بيع نقدي).
//
// It needs `invoices:validate` as well as `invoices:create`, and that is not
// incidental: this screen posts a numbered invoice the moment it is submitted.
// Someone who may only draft documents must not be able to reach it and find
// out at the last step.
// ---------------------------------------------------------------------------

export default async function CounterSalePage() {
  await guardPage("invoices:read", "invoices:create", "invoices:validate");

  const locale = await getLocale();
  const [dict, firstPage, warehouses, accounts] = await Promise.all([
    getDictionary(locale),
    // Only the first page: the builder searches the rest through a server
    // action rather than shipping the whole catalogue to the counter.
    getSellableProductPage({ page: 1 }),
    // Read through the INVOICES-scoped loader, not the warehouses module's own:
    // a counter clerk is not necessarily allowed to administer warehouses, and
    // needing `warehouses:read` to sell a filter would be the wrong permission
    // asked at the wrong moment.
    getWarehouseStockForProducts([]),
    getPaymentAccounts(await getMainCurrency()),
  ]);
  const t = dict.invoices.counter;

  const shelves = warehouses.warehouses.map((w) => ({ id: w.id, name: w.name }));
  const drawers = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    currency: a.currency,
  }));

  // A counter sale cannot happen without somewhere to sell from and somewhere
  // to put the cash. Said here rather than letting the form submit into a
  // validation error that names a field the user cannot see.
  if (shelves.length === 0 || drawers.length === 0) {
    return (
      <Page>
        <PageHeader title={t.title} subtitle={t.subtitle} />
        <Banner tone="caution">
          {shelves.length === 0 ? t.noWarehouses : t.noAccounts}
        </Banner>
      </Page>
    );
  }

  return (
    <Page>
      <DocumentBuilder
        kind="counter"
        heading={{ title: t.title, subtitle: t.subtitle }}
        pageSize={SELLABLE_PAGE_SIZE}
        warehouses={shelves}
        accounts={drawers}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        locale={locale}
      />
    </Page>
  );
}

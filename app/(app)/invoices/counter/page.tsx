import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getBaseCurrency } from "@/lib/fx";
import { guardPage } from "@/lib/rbac/guard";
import {
  getDailyBankRate,
  getDailyRates,
  getPaymentAccounts,
  getSellableProductPage,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import { CounterSaleBuilder } from "@/modules/invoices/components/counter-sale-builder";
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
  const baseCurrency = await getBaseCurrency();
  const [dict, firstPage, warehouses, accounts, dailyRates, dailyBankRate] = await Promise.all([
    getDictionary(locale),
    // Only the first page: the builder searches the rest through a server
    // action rather than shipping the whole catalogue to the counter.
    getSellableProductPage({ page: 1 }),
    // Read through the INVOICES-scoped loader, not the warehouses module's own:
    // a counter clerk is not necessarily allowed to administer warehouses, and
    // needing `warehouses:read` to sell a filter would be the wrong permission
    // asked at the wrong moment.
    getWarehouseStockForProducts([]),
    getPaymentAccounts(baseCurrency),
    getDailyRates(),
    // A transfer is priced at today's bank rate (مصرف), and refused without one.
    getDailyBankRate(),
  ]);
  const t = dict.invoices.counter;

  const shelves = warehouses.warehouses.map((w) => ({ id: w.id, name: w.name }));
  const drawers = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    currency: a.currency,
    type: a.type,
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
      <CounterSaleBuilder
        warehouses={shelves}
        accounts={drawers}
        baseCurrency={baseCurrency}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        locale={locale}
        dailyRates={dailyRates}
        dailyBankRate={dailyBankRate}
      />
    </Page>
  );
}

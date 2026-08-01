import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getVendorOptions, getAllPaymentAccounts } from "@/modules/invoices/queries";
import { BulkPaymentForm } from "@/modules/invoices/components/bulk-payment-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

// Pay one vendor across several of their open invoices — the mirror of the
// customer receipt screen, same component.
export default async function NewVendorPaymentPage() {
  await guardPage("invoices:read", "invoices:update");
  const [parties, accounts] = await Promise.all([getVendorOptions(), getAllPaymentAccounts()]);

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.bulkPayment;

  return (
    <Page width="full">
      <PageHeader
        title={t.titlePurchase}
        subtitle={t.subtitlePurchase}
      />

      <BulkPaymentForm direction="PURCHASE" parties={parties} accounts={accounts} />
    </Page>
  );
}

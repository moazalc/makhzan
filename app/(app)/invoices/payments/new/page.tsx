import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCustomerOptions, getAllPaymentAccounts } from "@/modules/invoices/queries";
import { BulkPaymentForm } from "@/modules/invoices/components/bulk-payment-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

// Receive one payment from a customer and spread it over their open invoices.
export default async function NewCustomerPaymentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read", "invoices:update");
  // Preselected when arriving from a party's page (`?party=`).
  const { party } = await searchParams;
  const [parties, accounts] = await Promise.all([getCustomerOptions(), getAllPaymentAccounts()]);

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.bulkPayment;

  return (
    <Page width="full">
      <PageHeader
        title={t.titleSale}
        subtitle={t.subtitleSale}
      />

      <BulkPaymentForm
        direction="SALE"
        parties={parties}
        accounts={accounts}
        initialPartyId={typeof party === "string" ? party : undefined}
      />
    </Page>
  );
}

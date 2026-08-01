import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getAccountOptions, getDailyRates } from "@/modules/banking/queries";
import { TransferForm } from "@/modules/banking/components/transfer-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewTransferPage() {
  await guardPage("banking:transfer");
  const [accounts, dailyRates] = await Promise.all([getAccountOptions(), getDailyRates()]);
  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.transfer;

  return (
    <Page width="narrow">
      <PageHeader title={t.newTitle} subtitle={t.subtitle} />
      <TransferForm accounts={accounts} dailyRates={dailyRates} />
    </Page>
  );
}

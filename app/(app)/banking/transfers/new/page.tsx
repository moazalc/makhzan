import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getAccountOptions, getDailyRates } from "@/modules/banking/queries";
import { TransferForm } from "@/modules/banking/components/transfer-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewTransferPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("banking:transfer");
  // `?from=` — opened from an account's page, so it leaves from that account.
  const from = (await searchParams).from;
  const [accounts, dailyRates] = await Promise.all([getAccountOptions(), getDailyRates()]);
  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.transfer;

  return (
    <Page>
      <PageHeader title={t.newTitle} subtitle={t.subtitle} />
      <TransferForm
        accounts={accounts}
        dailyRates={dailyRates}
        initialFromId={typeof from === "string" ? from : undefined}
      />
    </Page>
  );
}

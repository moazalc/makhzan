import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCounterpartyOptions } from "@/modules/banking/queries";
import { SettlementForm } from "@/modules/banking/components/settlement-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewSettlementPage() {
  await guardPage("banking:settle");
  const parties = await getCounterpartyOptions();
  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.settlement;

  return (
    <Page>
      <PageHeader title={t.newTitle} subtitle={t.subtitle} />
      <SettlementForm parties={parties} />
    </Page>
  );
}

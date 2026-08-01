import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getAccountOptions, getDailyRates } from "@/modules/banking/queries";
import { TransferForm } from "@/modules/banking/components/transfer-form";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewTransferPage() {
  await guardPage("banking:transfer");
  const [accounts, dailyRates] = await Promise.all([getAccountOptions(), getDailyRates()]);
  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.transfer;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.newTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>
      <TransferForm accounts={accounts} dailyRates={dailyRates} />
    </div>
  );
}

import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCounterpartyOptions, getAccountOptions } from "@/modules/banking/queries";
import { LoanForm } from "@/modules/banking/components/loan-form";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewLoanPage() {
  await guardPage("loans:manage");
  const [counterparties, accounts] = await Promise.all([
    getCounterpartyOptions(),
    getAccountOptions(),
  ]);
  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.loan;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.newTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.newSubtitle}</p>
      </div>
      <LoanForm counterparties={counterparties} accounts={accounts} />
    </div>
  );
}

import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCounterpartyOptions, getAccountOptions } from "@/modules/banking/queries";
import { LoanForm } from "@/modules/banking/components/loan-form";
import { Page, PageHeader } from "@/components/layout/page";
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
    <Page width="narrow">
      <PageHeader title={t.newTitle} subtitle={t.newSubtitle} />
      <LoanForm counterparties={counterparties} accounts={accounts} />
    </Page>
  );
}

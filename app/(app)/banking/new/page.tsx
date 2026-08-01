import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { createAccountAction } from "@/modules/banking/actions";
import { peekNextAccountRef } from "@/modules/banking/service";
import { AccountForm } from "@/modules/banking/components/account-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewAccountPage() {
  await guardPage("banking:create");
  const nextRef = await peekNextAccountRef();
  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking;

  return (
    <Page width="narrow">
      <PageHeader title={t.newTitle} />
      <AccountForm action={createAccountAction} nextRef={nextRef} />
    </Page>
  );
}

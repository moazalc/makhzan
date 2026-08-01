import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ThirdPartyForm } from "@/modules/third-parties/components/third-party-form";
import { createThirdPartyAction } from "@/modules/third-parties/actions";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewThirdPartyPage() {
  await guardPage("third-parties:create");
  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <Page width="narrow">
      <PageHeader title={dict.thirdParties.newTitle} />
      <ThirdPartyForm action={createThirdPartyAction} />
    </Page>
  );
}

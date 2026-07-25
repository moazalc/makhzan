import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ThirdPartyForm } from "@/modules/third-parties/components/third-party-form";
import { createThirdPartyAction } from "@/modules/third-parties/actions";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewThirdPartyPage() {
  await guardPage("third-parties:create");
  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        {dict.thirdParties.newTitle}
      </h1>
      <ThirdPartyForm action={createThirdPartyAction} />
    </div>
  );
}

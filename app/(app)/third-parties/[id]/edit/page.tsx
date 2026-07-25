import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getThirdPartyById } from "@/modules/third-parties/queries";
import { updateThirdPartyAction } from "@/modules/third-parties/actions";
import { ThirdPartyForm } from "@/modules/third-parties/components/third-party-form";
import { guardPage } from "@/lib/rbac/guard";

export default async function EditThirdPartyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("third-parties:read", "third-parties:update");
  const { id } = await params;
  const record = await getThirdPartyById(id);
  if (!record) notFound();

  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        {dict.thirdParties.editTitle}
      </h1>
      <ThirdPartyForm
        action={updateThirdPartyAction.bind(null, id)}
        initial={record}
      />
    </div>
  );
}

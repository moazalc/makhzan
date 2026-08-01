import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getThirdPartyById } from "@/modules/third-parties/queries";
import { updateThirdPartyAction } from "@/modules/third-parties/actions";
import { ThirdPartyForm } from "@/modules/third-parties/components/third-party-form";
import { Page, PageHeader } from "@/components/layout/page";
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
    <Page width="narrow">
      <PageHeader
        title={dict.thirdParties.editTitle}
        breadcrumbs={[
          {
            label: record.displayName ?? record.name,
            href: `/third-parties/${id}`,
          },
          { label: dict.thirdParties.editTitle },
        ]}
      />
      <ThirdPartyForm
        action={updateThirdPartyAction.bind(null, id)}
        initial={record}
      />
    </Page>
  );
}

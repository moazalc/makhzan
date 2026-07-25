import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getAccountById } from "@/modules/banking/queries";
import { updateAccountAction } from "@/modules/banking/actions";
import { serializeAccountForForm } from "@/modules/banking/serialize";
import { AccountForm } from "@/modules/banking/components/account-form";
import { guardPage } from "@/lib/rbac/guard";

export default async function EditAccountPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("banking:read", "banking:update");
  const { id } = await params;
  const record = await getAccountById(id);
  if (!record) notFound();

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking;
  const update = updateAccountAction.bind(null, id);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t.editTitle}</h1>
      <AccountForm action={update} initial={serializeAccountForForm(record)} />
    </div>
  );
}

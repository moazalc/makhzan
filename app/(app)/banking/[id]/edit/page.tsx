import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getAccountById, getAccountCurrencyLocked } from "@/modules/banking/queries";
import { updateAccountAction } from "@/modules/banking/actions";
import { serializeAccountForForm } from "@/modules/banking/serialize";
import { AccountForm } from "@/modules/banking/components/account-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function EditAccountPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("banking:read", "banking:update");
  const { id } = await params;
  const [record, currencyLocked] = await Promise.all([getAccountById(id), getAccountCurrencyLocked(id)]);
  if (!record) notFound();

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking;
  const update = updateAccountAction.bind(null, id);

  return (
    <Page>
      <PageHeader title={t.editTitle}
        breadcrumbs={[{ label: record.name, href: `/banking/${id}` }, { label: t.editTitle }]} />
      <AccountForm action={update} initial={serializeAccountForForm(record)}
        currencyLocked={currencyLocked} />
    </Page>
  );
}

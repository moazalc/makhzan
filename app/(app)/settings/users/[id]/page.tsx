import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getUserById, getAssignableRoles } from "@/modules/rbac/queries";
import { updateUserAction } from "@/modules/rbac/users-actions";
import { UserForm } from "@/modules/rbac/components/user-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function EditUserPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // The whole page is an editor, so `users:manage` (not `users:read`) gates it —
  // replacing a `notFound()` on the same permission with a proper 403.
  await guardPage("users:manage");
  const { id } = await params;

  const target = await getUserById(id);
  if (!target) notFound();

  const roles = await getAssignableRoles();
  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <Page width="narrow">
      <PageHeader title={dict.users.editTitle}
        breadcrumbs={[{ label: target.name }]} />
      <UserForm
        action={updateUserAction.bind(null, id)}
        roles={roles}
        initial={{
          id: target.id,
          name: target.name,
          email: target.email,
          roleIds: target.roleIds,
          disabled: target.disabled,
          isSuperAdmin: target.isSuperAdmin,
        }}
      />
    </Page>
  );
}

import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getAssignableRoles } from "@/modules/rbac/queries";
import { createUserAction } from "@/modules/rbac/users-actions";
import { UserForm } from "@/modules/rbac/components/user-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewUserPage() {
  // Replaces a `notFound()` on the same permission: a denial is a 403, not a
  // missing page. The action still enforces `users:manage` authoritatively.
  await guardPage("users:manage");

  const roles = await getAssignableRoles();
  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <Page width="narrow">
      <PageHeader title={dict.users.newTitle} />
      <UserForm action={createUserAction} roles={roles} />
    </Page>
  );
}

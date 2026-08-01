import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { RoleForm } from "@/modules/rbac/components/role-form";
import { createRoleAction } from "@/modules/rbac/actions";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewRolePage() {
  // Replaces a `notFound()` on the same permission: a denial is a 403, not a
  // missing page. The action still enforces `roles:manage` authoritatively.
  await guardPage("roles:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <Page width="narrow">
      <PageHeader title={dict.roles.newTitle} />
      <RoleForm action={createRoleAction} canManage />
    </Page>
  );
}

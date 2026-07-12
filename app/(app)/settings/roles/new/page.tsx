import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { RoleForm } from "@/modules/rbac/components/role-form";
import { createRoleAction } from "@/modules/rbac/actions";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";

export default async function NewRolePage() {
  const user = await getCurrentUser();
  if (!can(user, "roles:manage")) notFound();

  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        {dict.roles.newTitle}
      </h1>
      <RoleForm action={createRoleAction} canManage />
    </div>
  );
}

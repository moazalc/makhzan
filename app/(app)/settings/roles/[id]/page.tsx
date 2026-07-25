import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getRoleById } from "@/modules/rbac/queries";
import { updateRoleAction } from "@/modules/rbac/actions";
import { RoleForm } from "@/modules/rbac/components/role-form";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { guardPage } from "@/lib/rbac/guard";

export default async function EditRolePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("roles:read");
  const { id } = await params;
  const role = await getRoleById(id);
  if (!role) notFound();

  const user = await getCurrentUser();
  const canManage = can(user, "roles:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  // System roles (and read-only viewers) get a read-only form.
  const readOnly = role.isSystem || !canManage;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        {readOnly ? dict.roles.viewTitle : dict.roles.editTitle}
      </h1>
      <RoleForm
        action={updateRoleAction.bind(null, id)}
        canManage={canManage}
        initial={{
          id: role.id,
          name: role.name,
          description: role.description,
          isSystem: role.isSystem,
          permissionKeys: role.permissionKeys,
        }}
      />
    </div>
  );
}

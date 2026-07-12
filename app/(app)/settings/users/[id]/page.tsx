import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getUserById, getAssignableRoles } from "@/modules/rbac/queries";
import { updateUserAction } from "@/modules/rbac/users-actions";
import { UserForm } from "@/modules/rbac/components/user-form";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";

export default async function EditUserPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const currentUser = await getCurrentUser();
  if (!can(currentUser, "users:manage")) notFound();

  const target = await getUserById(id);
  if (!target) notFound();

  const roles = await getAssignableRoles();
  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        {dict.users.editTitle}
      </h1>
      <UserForm
        action={updateUserAction.bind(null, id)}
        roles={roles}
        initial={{
          id: target.id,
          name: target.name,
          email: target.email,
          roleId: target.roleId,
          disabled: target.disabled,
          isSuperAdmin: target.isSuperAdmin,
        }}
      />
    </div>
  );
}

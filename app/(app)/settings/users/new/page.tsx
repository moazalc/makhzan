import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getAssignableRoles } from "@/modules/rbac/queries";
import { createUserAction } from "@/modules/rbac/users-actions";
import { UserForm } from "@/modules/rbac/components/user-form";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";

export default async function NewUserPage() {
  const user = await getCurrentUser();
  if (!can(user, "users:manage")) notFound();

  const roles = await getAssignableRoles();
  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        {dict.users.newTitle}
      </h1>
      <UserForm action={createUserAction} roles={roles} />
    </div>
  );
}

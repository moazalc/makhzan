import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getUserById, getAssignableRoles } from "@/modules/rbac/queries";
import {
  clearUserAvatarAction,
  setUserAvatarAction,
  updateUserAction,
} from "@/modules/rbac/users-actions";
import { UserForm } from "@/modules/rbac/components/user-form";
import { Page, PageHeader } from "@/components/layout/page";
import { AvatarCard } from "@/components/settings/avatar-card";
import { UserAvatar } from "@/components/ui/user-avatar";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
    <Page>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-3">
            <UserAvatar
              id={target.id}
              name={target.name}
              imagePath={target.imagePath}
              size="lg"
            />
            {dict.users.editTitle}
          </span>
        }
        breadcrumbs={[{ label: target.name }]}
      />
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

      {/* The admin write path. Same card as the profile page, same copy —
          different verbs underneath, and audited, because this is an act on
          someone else's account. */}
      <Card>
        <CardHeader>
          <CardTitle>{dict.profile.avatar.title}</CardTitle>
          <CardDescription>{dict.profile.avatar.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <AvatarCard
            userId={target.id}
            name={target.name}
            imagePath={target.imagePath}
            uploadAction={setUserAvatarAction.bind(null, target.id)}
            clearAction={clearUserAvatarAction.bind(null, target.id)}
          />
        </CardContent>
      </Card>
    </Page>
  );
}

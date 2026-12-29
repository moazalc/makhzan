import { formatDate } from "@/lib/format";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { Page, PageHeader } from "@/components/layout/page";
import {
  getMyPreferences,
  getMyProfile,
  listMySessions,
} from "@/modules/profile/profile-service";
import {
  clearAvatarAction,
  updateAvatarAction,
  updatePreferencesAction,
} from "@/modules/profile/profile-actions";
import { ProfileDetailsForm } from "@/modules/profile/components/profile-details-form";
import { ProfilePreferencesForm } from "@/modules/profile/components/preferences-form";
import { SessionsCard } from "@/modules/profile/components/sessions-card";
import { ChangePasswordForm } from "@/components/settings/change-password-form";
import { AvatarCard } from "@/components/settings/avatar-card";
import { UserAvatar } from "@/components/ui/user-avatar";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { listWarehouseOptions } from "@/modules/warehouses/service";
import { listAccountOptions } from "@/modules/banking/service";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { accountOptionLabel } from "@/modules/banking/colors";

export default async function ProfilePage() {
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.profile;
  const profile = await getMyProfile();
  const preferences = await getMyPreferences();
  const sessions = await listMySessions();
  const calendar = await getCalendar();

  // The operational-default pickers only exist for someone who can see the
  // things they pick. A clerk with no banking access gets no account field —
  // not an empty one.
  const viewer = await getCurrentUser();
  const [warehouses, accounts] = await Promise.all([
    can(viewer, "warehouses:read") ? listWarehouseOptions() : null,
    can(viewer, "banking:read") ? listAccountOptions() : null,
  ]);

  const memberSince = formatDate(profile.createdAt, {
    locale,
    calendar,
    dateStyle: "long",
  });

  return (
    <Page>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-3">
            <UserAvatar
              id={profile.id}
              name={profile.name}
              imagePath={profile.imagePath}
              size="lg"
            />
            {profile.name}
          </span>
        }
        subtitle={profile.email}
      />

      <Card>
        <CardHeader>
          <CardTitle>{t.details.title}</CardTitle>
          <CardDescription>{t.details.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileDetailsForm name={profile.name} email={profile.email} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.avatar.title}</CardTitle>
          <CardDescription>{t.avatar.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <AvatarCard
            userId={profile.id}
            name={profile.name}
            imagePath={profile.imagePath}
            uploadAction={updateAvatarAction}
            clearAction={clearAvatarAction}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.preferences.title}</CardTitle>
          <CardDescription>{t.preferences.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfilePreferencesForm
            action={updatePreferencesAction}
            initial={preferences}
            warehouses={
              warehouses?.map((w) => ({ id: w.id, label: `${w.ref} — ${w.name}` })) ?? null
            }
            accounts={
              accounts?.map((a) => ({
                id: a.id,
                label: `${a.ref} — ${accountOptionLabel(a)}`,
              })) ?? null
            }
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.security.title}</CardTitle>
          <CardDescription>{t.security.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.sessions.title}</CardTitle>
          <CardDescription>{t.sessions.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <SessionsCard
            sessions={sessions.map((s) => ({
              ...s,
              signedIn: formatDate(s.createdAt, { locale, calendar, timeStyle: "short" }),
            }))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.access.title}</CardTitle>
          <CardDescription>{t.access.description}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground">{t.access.roles}</span>
            <div className="flex flex-wrap justify-end gap-1.5">
              {profile.isSuperAdmin && (
                <Badge>{dict.users.superAdmin}</Badge>
              )}
              {profile.roles.length > 0 ? (
                profile.roles.map((role) => (
                  <Badge key={role} variant="secondary">
                    {role}
                  </Badge>
                ))
              ) : profile.isSuperAdmin ? null : (
                <span className="text-muted-foreground">{dict.users.noRole}</span>
              )}
            </div>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground">{t.access.memberSince}</span>
            <span className="font-medium">{memberSince}</span>
          </div>
        </CardContent>
      </Card>
    </Page>
  );
}

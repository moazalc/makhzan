import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getMyPreferences,
  getMyProfile,
  listMySessions,
} from "@/modules/profile/profile-service";
import { updatePreferencesAction } from "@/modules/profile/profile-actions";
import { ProfileDetailsForm } from "@/modules/profile/components/profile-details-form";
import { ProfilePreferencesForm } from "@/modules/profile/components/preferences-form";
import { SessionsCard } from "@/modules/profile/components/sessions-card";
import { ChangePasswordForm } from "@/components/settings/change-password-form";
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

// Derives up-to-two-letter initials from a display name for the avatar chip.
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default async function ProfilePage() {
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.profile;
  const profile = await getMyProfile();
  const preferences = await getMyPreferences();
  const sessions = await listMySessions();

  // The operational-default pickers only exist for someone who can see the
  // things they pick. A clerk with no banking access gets no account field —
  // not an empty one.
  const viewer = await getCurrentUser();
  const [warehouses, accounts] = await Promise.all([
    can(viewer, "warehouses:read") ? listWarehouseOptions() : null,
    can(viewer, "banking:read") ? listAccountOptions() : null,
  ]);

  const memberSince = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "long",
  }).format(profile.createdAt);

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-center gap-4">
        <span
          aria-hidden
          className="grid size-14 shrink-0 place-items-center rounded-full bg-primary/10 text-lg font-semibold text-primary"
        >
          {initials(profile.name)}
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {profile.name}
          </h1>
          <p className="text-sm text-muted-foreground">{profile.email}</p>
        </div>
      </div>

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
                label: `${a.ref} — ${a.name} (${a.currency})`,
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
          <SessionsCard sessions={sessions} />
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
    </div>
  );
}

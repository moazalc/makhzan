import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getMyProfile } from "@/modules/profile/profile-service";
import { ProfileDetailsForm } from "@/modules/profile/components/profile-details-form";
import { ChangePasswordForm } from "@/components/settings/change-password-form";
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
          <CardTitle>{t.security.title}</CardTitle>
          <CardDescription>{t.security.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm />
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

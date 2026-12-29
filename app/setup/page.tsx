import { redirect } from "next/navigation";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { getTheme } from "@/lib/theme/theme";
import { getOrganizationName } from "@/modules/organization/service";
import { getSettings } from "@/modules/settings/service";
import { completeSetupAction } from "@/modules/setup/actions";
import { SetupShell, SetupWaiting } from "@/modules/setup/components/setup-shell";
import { SetupWizard } from "@/modules/setup/components/setup-wizard";

// A new company's first screen, outside the app shell: there is nothing to
// navigate to yet. Finished once, it is never shown again.
export default async function SetupPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const settings = await getSettings();
  if (settings.setupComplete) redirect("/");

  const [theme, org] = await Promise.all([getTheme(), getOrganizationName()]);

  return (
    <SetupShell theme={theme}>
      {can(user, "settings:manage") ? (
        <SetupWizard
          action={completeSetupAction}
          initial={{
            name: org.name ?? "",
            nameAr: org.nameAr ?? "",
            timezone: settings.timezone,
            weekStartDay: String(settings.weekStartDay),
            calendar: settings.defaultCalendar,
          }}
        />
      ) : (
        <SetupWaiting />
      )}
    </SetupShell>
  );
}

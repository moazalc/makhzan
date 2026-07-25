import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getOrganizationProfile } from "@/modules/organization/queries";
import { updateOrganizationAction } from "@/modules/organization/actions";
import { OrganizationForm } from "@/modules/organization/components/organization-form";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { guardPage } from "@/lib/rbac/guard";
import { EntityActivity } from "@/modules/audit/components/entity-activity";

export default async function CompanySettingsPage() {
  await guardPage("organization:read");
  const organization = await getOrganizationProfile();

  const user = await getCurrentUser();
  const canManage = can(user, "organization:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.organization;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <OrganizationForm
        action={updateOrganizationAction}
        initial={organization}
        canManage={canManage}
      />

      {/* Renders itself away for a viewer without `audit:read`. */}
      <EntityActivity entityType="Organization" entityId="org" />
    </div>
  );
}

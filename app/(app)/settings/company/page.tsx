import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getOrganizationProfile } from "@/modules/organization/queries";
import {
  clearBrandingAction,
  updateBrandingAction,
  updateOrganizationAction,
} from "@/modules/organization/actions";
import { OrganizationForm } from "@/modules/organization/components/organization-form";
import { BrandingCard } from "@/modules/organization/components/branding-card";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/layout/page";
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
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} />

      <OrganizationForm
        action={updateOrganizationAction}
        initial={organization}
        canManage={canManage}
      />

      {/* Branding is its own card rather than another fieldset in the profile
          form: uploads post immediately and independently, so putting them
          inside a form whose Save button means something else would be a lie
          about when the change takes effect. */}
      <Card>
        <CardHeader>
          <CardTitle>{t.branding.title}</CardTitle>
          <p className="text-sm text-muted-foreground">{t.branding.description}</p>
        </CardHeader>
        <CardContent>
          <BrandingCard
            logoPath={organization?.logoPath ?? null}
            stampPath={organization?.stampPath ?? null}
            uploadAction={updateBrandingAction}
            clearAction={clearBrandingAction}
            canManage={canManage}
          />
        </CardContent>
      </Card>

      {/* Renders itself away for a viewer without `audit:read`. */}
      <EntityActivity entityType="Organization" entityId="org" />
    </Page>
  );
}

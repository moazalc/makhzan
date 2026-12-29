import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { LanguageToggle } from "@/components/language-toggle";
import { EntityActivity } from "@/modules/audit/components/entity-activity";
import { getAppSettings } from "@/modules/settings/queries";
import { isMainCurrencyLocked } from "@/modules/settings/main-currency";
import { updateSettingsAction } from "@/modules/settings/actions";
import { PreferencesForm } from "@/modules/settings/components/preferences-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default async function PreferencesPage() {
  await guardPage("settings:read");
  const [settings, mainLocked] = await Promise.all([getAppSettings(), isMainCurrencyLocked()]);

  const user = await getCurrentUser();
  const canManage = can(user, "settings:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.settings.preferences;

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} />

      {/* The language toggle moved here from the old /settings card. It switches
          THIS session only (a cookie); the form below sets the default for
          users who have never chosen one. */}
      <Card>
        <CardHeader>
          <CardTitle>{dict.settings.language}</CardTitle>
          <CardDescription>{t.hints.sessionLanguage}</CardDescription>
        </CardHeader>
        <CardContent>
          <LanguageToggle />
        </CardContent>
      </Card>

      <PreferencesForm
        action={updateSettingsAction}
        initial={settings}
        mainLocked={mainLocked}
        canManage={canManage}
      />

      {/* Renders itself away for a viewer without `audit:read`. */}
      <EntityActivity entityType="AppSettings" entityId="app" />
    </Page>
  );
}

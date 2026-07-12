import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { LanguageToggle } from "@/components/language-toggle";
import { ChangePasswordForm } from "@/components/settings/change-password-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default async function SettingsPage() {
  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {dict.settings.title}
        </h1>
        <p className="text-sm text-muted-foreground">{dict.settings.subtitle}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{dict.settings.language}</CardTitle>
          <CardDescription>{dict.common.language}</CardDescription>
        </CardHeader>
        <CardContent>
          <LanguageToggle />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{dict.settings.password.title}</CardTitle>
          <CardDescription>{dict.settings.password.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm />
        </CardContent>
      </Card>
    </div>
  );
}

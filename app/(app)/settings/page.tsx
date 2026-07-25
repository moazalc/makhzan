import Link from "next/link";
import { ScrollText } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { LanguageToggle } from "@/components/language-toggle";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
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
  // Phase 2 turns this page into a permission-filtered hub generated from the
  // settings nav descriptor. Until then the audit log needs a way in, since
  // nothing else links to /settings/audit.
  const canReadAudit = can(await getCurrentUser(), "audit:read");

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

      {canReadAudit && (
        <Card>
          <CardHeader>
            <CardTitle>{dict.settings.audit.title}</CardTitle>
            <CardDescription>{dict.settings.audit.description}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link
              href="/settings/audit"
              className="inline-flex items-center gap-2 text-sm font-medium hover:underline"
            >
              <ScrollText className="size-4" />
              {dict.settings.audit.title}
            </Link>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

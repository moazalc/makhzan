import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { guardPage } from "@/lib/rbac/guard";
import { listSequences } from "@/modules/settings/service";
import { updateSequenceAction } from "@/modules/settings/actions";
import { NumberingTable } from "@/modules/settings/components/numbering-table";

export default async function NumberingPage() {
  await guardPage("settings:read");
  const rows = await listSequences();

  const user = await getCurrentUser();
  const canManage = can(user, "settings:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.settings.numbering;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <NumberingTable
        action={updateSequenceAction}
        rows={rows}
        canManage={canManage}
      />

      <p className="text-xs text-muted-foreground">{t.formatHint}</p>
    </div>
  );
}

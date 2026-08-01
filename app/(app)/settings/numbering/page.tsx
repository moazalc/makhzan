import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Page, PageHeader } from "@/components/layout/page";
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
    <Page width="narrow">
      <PageHeader title={t.title} subtitle={t.subtitle} />

      <NumberingTable
        action={updateSequenceAction}
        rows={rows}
        canManage={canManage}
      />

      <p className="text-xs text-muted-foreground">{t.formatHint}</p>
    </Page>
  );
}

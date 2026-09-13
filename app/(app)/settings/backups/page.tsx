import { Page, PageHeader } from "@/components/layout/page";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { guardPage } from "@/lib/rbac/guard";
import { BackupNowButton } from "@/modules/backups/components/backup-now-button";
import {
  BackupsTable,
  HealthBanner,
  LastRunCard,
} from "@/modules/backups/components/backups-view";
import { getBackupsOverview } from "@/modules/backups/service";

export default async function BackupsPage() {
  await guardPage("backups:read");

  const [overview, locale, calendar] = await Promise.all([
    getBackupsOverview(),
    getLocale(),
    getCalendar(),
  ]);
  const t = (await getDictionary(locale)).backups;
  const ctx = { locale, calendar };

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={overview.mounted ? <BackupNowButton runState={overview.runState} /> : undefined}
      />

      <HealthBanner overview={overview} t={t} ctx={ctx} />
      {overview.lastRun && <LastRunCard lastRun={overview.lastRun} t={t} ctx={ctx} />}
      <BackupsTable
        entries={overview.entries}
        canDownload={overview.canDownload}
        t={t}
        ctx={ctx}
      />
      {overview.mounted && <p className="text-xs text-muted-foreground">{t.serverOnly}</p>}
    </Page>
  );
}

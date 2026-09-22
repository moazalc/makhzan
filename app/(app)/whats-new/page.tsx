import Link from "next/link";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate } from "@/lib/format";
import { Page, PageHeader } from "@/components/layout/page";
import { cn } from "@/lib/utils";
import { fill } from "@/components/dashboard/format";
import { getWhatsNew } from "@/modules/whats-new/service";
import { MarkWhatsNewSeen } from "@/modules/whats-new/components/mark-seen";
import type { ReleaseItemKind } from "@/lib/releases";

// ---------------------------------------------------------------------------
// What's new: every update, newest first, each item linking to the page it is
// about. Only the items this reader may open are listed (lib/releases.ts).
// ---------------------------------------------------------------------------

const KIND_TONE: Record<ReleaseItemKind, string> = {
  new: "bg-primary/10 text-primary",
  improved: "bg-success/10 text-success",
  fixed: "bg-muted text-muted-foreground",
};

export default async function WhatsNewPage() {
  const { releases, unseen } = await getWhatsNew();
  const unseenIds = new Set(unseen.map((r) => r.id));

  const locale = await getLocale();
  const calendar = await getCalendar();
  const t = (await getDictionary(locale)).whatsNew;

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      {unseen.length > 0 && <MarkWhatsNewSeen />}

      {releases.length === 0 && <p className="text-sm text-muted-foreground">{t.empty}</p>}

      <div className="space-y-6">
        {releases.map((release) => (
          <section key={release.id} className="rounded-lg border bg-card">
            <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-3">
              <span className="rounded-md border px-2 py-0.5 font-mono text-sm font-semibold">
                <bdi>{fill(t.version, { version: release.version })}</bdi>
              </span>
              <h2 className="text-base font-semibold">{release.title[locale]}</h2>
              {unseenIds.has(release.id) && (
                <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                  {t.unseen}
                </span>
              )}
              <span className="ms-auto text-sm text-muted-foreground">
                {formatDate(new Date(`${release.date}T12:00:00.000Z`), { locale, calendar })}
              </span>
            </header>
            <ul className="divide-y">
              {release.items.map((item, i) => (
                <li key={i} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:gap-3">
                  <span
                    className={cn(
                      "w-fit shrink-0 rounded-full px-2 py-0.5 text-xs font-medium sm:mt-0.5 sm:w-20 sm:text-center",
                      KIND_TONE[item.kind],
                    )}
                  >
                    {t.kind[item.kind]}
                  </span>
                  <p className="flex-1 text-sm leading-relaxed">{item.text[locale]}</p>
                  {item.href && (
                    <Link href={item.href} className="shrink-0 text-sm font-medium text-primary hover:underline">
                      {t.open}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Page>
  );
}

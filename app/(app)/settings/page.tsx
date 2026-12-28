import Link from "next/link";
import { getLocale } from "@/lib/i18n/locale";
import { Page, PageHeader } from "@/components/layout/page";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { viewerChecker } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { groupPages } from "@/lib/navigation";
import { getCurrencies } from "@/lib/fx";
import { settingsNav } from "@/modules/settings/nav";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

// The settings hub. Generated from `settingsNav` rather than hand-written, so a
// new settings page is one entry in the descriptor and shows up here and in the
// sidebar at once — the two can't drift.
//
// No guardPage: the hub is open to everyone and simply renders the cards the
// user can open. A user with no settings permissions sees the empty state, not
// a 403, which is the honest answer ("nothing here for you") rather than a
// denial for a page that denies nothing.
export default async function SettingsPage() {
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const can = viewerChecker(await getCurrentUser());

  const manyCurrencies = (await getCurrencies()).length > 1;

  const sections = groupPages(
    settingsNav.pages.filter(
      (page) =>
        !page.hubHidden && (!page.permission || can(page.permission)) && (manyCurrencies || !page.otherCurrency),
    ),
  );

  return (
    <Page width="full">
      <PageHeader title={dict.settings.title} subtitle={dict.settings.subtitle} />

      {sections.length === 0 && (
        <p className="text-sm text-muted-foreground">{dict.settings.empty}</p>
      )}

      {sections.map((group) => (
        <section key={group.section?.en ?? "_"} className="space-y-3">
          {group.section && (
            <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {group.section[locale]}
            </h2>
          )}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {group.pages.map((page) => {
              const Icon = page.icon;
              return (
                <Card
                  key={page.href}
                  className="relative transition-shadow hover:ring-primary/40"
                >
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      {Icon && (
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                      )}
                      {/* The whole card is the hit target; the link stretches
                          over it so the focus ring still lands on the title. */}
                      <Link
                        href={page.href}
                        className="after:absolute after:inset-0 hover:underline"
                      >
                        {page.label[locale]}
                      </Link>
                    </CardTitle>
                    {page.description && (
                      <CardDescription>
                        {page.description[locale]}
                      </CardDescription>
                    )}
                  </CardHeader>
                </Card>
              );
            })}
          </div>
        </section>
      ))}
    </Page>
  );
}

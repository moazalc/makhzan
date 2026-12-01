import Link from "next/link";
import { ArrowLeftRight } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { Page, PageHeader } from "@/components/layout/page";
import { viewerChecker } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { guardPage } from "@/lib/rbac/guard";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { visibleReports } from "@/modules/reports/catalogue";
import type { AnyReportMeta } from "@/modules/reports/types";

// The reports hub, GENERATED from the registry — the arrangement /settings uses.
// A new report appears here, in the sidebar and at its own route from one entry
// in REPORTS, so the three cannot drift apart.
//
// `guardPage("reports:read")` gates the hub and nothing else: that key grants no
// report on its own. The grid then renders only the reports whose EVERY
// permission the viewer holds, so someone with the hub key and nothing else sees
// an empty state — the honest answer ("nothing here for you") rather than a
// denial from a page that denies nothing.
export default async function ReportsPage() {
  await guardPage("reports:read");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const can = viewerChecker(await getCurrentUser());
  const reports = visibleReports(can);

  const sections = groupBySection(reports, locale);
  // The one-off before/after page for the switch to dollars. Not a registry
  // report (no dimension, filter or export), so it is listed by hand, under the
  // permissions its sales run enforces.
  const beforeAfter = can("reports:sales") && can("invoices:read");

  return (
    <Page width="full">
      <PageHeader title={dict.reports.title} subtitle={dict.reports.subtitle} />

      {reports.length === 0 && (
        <p className="text-sm text-muted-foreground">{dict.reports.empty}</p>
      )}

      {sections.map(({ section, entries }) => (
        <section key={section} className="space-y-3">
          <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {section}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {entries.map((report) => {
              const Icon = report.icon;
              return (
                <Card key={report.key} className="relative transition-shadow hover:ring-primary/40">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" />}
                      {/* The whole card is the hit target; the link stretches over
                          it so the focus ring still lands on the title. */}
                      <Link
                        href={`/reports/${report.key}`}
                        className="after:absolute after:inset-0 hover:underline"
                      >
                        {report.title[locale]}
                      </Link>
                    </CardTitle>
                    <CardDescription>{report.description[locale]}</CardDescription>
                  </CardHeader>
                </Card>
              );
            })}
          </div>
        </section>
      ))}

      {beforeAfter && (
        <section className="space-y-3">
          <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {dict.reports.beforeAfter.section}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="relative transition-shadow hover:ring-primary/40">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ArrowLeftRight className="size-4 shrink-0 text-muted-foreground" />
                  <Link href="/reports/before-after" className="after:absolute after:inset-0 hover:underline">
                    {dict.reports.beforeAfter.title}
                  </Link>
                </CardTitle>
                <CardDescription>{dict.reports.beforeAfter.description}</CardDescription>
              </CardHeader>
            </Card>
          </div>
        </section>
      )}
    </Page>
  );
}

function groupBySection(reports: AnyReportMeta[], locale: "en" | "ar") {
  const groups = new Map<string, AnyReportMeta[]>();
  for (const report of reports) {
    const key = report.section[locale];
    const existing = groups.get(key);
    if (existing) existing.push(report);
    else groups.set(key, [report]);
  }
  return [...groups].map(([section, entries]) => ({ section, entries }));
}

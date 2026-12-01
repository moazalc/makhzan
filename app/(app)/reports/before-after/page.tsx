import Link from "next/link";
import { CalendarDays, Printer } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { Page, PageHeader } from "@/components/layout/page";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";
import { LinkMenu } from "@/components/reports/link-menu";
import { BeforeAfterView } from "@/components/reports/before-after-view";
import type { PeriodPreset } from "@/lib/reports/period";
import {
  BEFORE_AFTER_DEFAULT_PERIOD,
  beforeAfterQuery,
  getBeforeAfter,
  resolveBeforeAfterPeriod,
} from "@/modules/reports/before-after";

// ---------------------------------------------------------------------------
// The switch to dollars, before and after: a one-off page for the client,
// printed from staging before go-live. Not a registry report — it has no
// dimension, filter or export of its own — but its figures come from the same
// report runs (see modules/reports/before-after.ts).
// ---------------------------------------------------------------------------

const BASE = "/reports/before-after";

/** The reports' own presets, minus the day and week ones: a month table needs months. */
const PRESETS: PeriodPreset[] = ["this-month", "last-month", "this-quarter", "this-year", "fiscal-ytd", "last-12-months"];

type RouteProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function BeforeAfterPage({ searchParams }: RouteProps) {
  // invoices:read too: the sales run enforces it, and a denial should be a 403
  // page rather than an error boundary.
  await guardPage("reports:sales", "invoices:read");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const raw = await searchParams;
  const period = await resolveBeforeAfterPeriod(raw);
  const data = await getBeforeAfter(period);
  const t = dict.reports;

  const query = (preset: PeriodPreset) => (preset === BEFORE_AFTER_DEFAULT_PERIOD ? "" : `?period=${preset}`);
  const current = beforeAfterQuery(raw);

  return (
    <Page width="full">
      <PageHeader
        title={t.beforeAfter.title}
        subtitle={period.label[locale]}
        breadcrumbs={[{ label: t.beforeAfter.title }]}
        actions={
          <Link href={`${BASE}/print${current ? `?${current}` : ""}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
            <Printer aria-hidden />
            {dict.invoices.print.print}
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <LinkMenu
          icon={<CalendarDays className="size-4 text-muted-foreground" aria-hidden />}
          value={period.preset === "custom" ? period.label[locale] : t.period[period.preset]}
          groups={[
            {
              items: PRESETS.map((preset) => ({
                label: t.period[preset],
                href: `${BASE}${query(preset)}`,
                active: period.preset === preset,
              })),
            },
          ]}
        />
      </div>

      <BeforeAfterView data={data} locale={locale} dict={dict} />
    </Page>
  );
}

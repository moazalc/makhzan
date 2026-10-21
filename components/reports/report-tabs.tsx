import Link from "next/link";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import { reportHrefWith } from "@/modules/reports/engine";
import { resolveGrain, type Grain } from "@/modules/reports/time-grain";
import type { AnyReportMeta, ReportParams } from "@/modules/reports/types";
import { Segment } from "./segment-links";

// ---------------------------------------------------------------------------
// The report's views as tabs — Invoices, Customers, Products, Brands, Over
// time — in place of a "Group by" row of buttons that sat beside the period
// and looked like a second period picker.
//
// A tab is a link that keeps the period, comparison, side and filters, and
// drops what belongs to the old view's table: its page, its sort, its hidden
// columns (a different view has different columns).
// ---------------------------------------------------------------------------

type Props = {
  report: AnyReportMeta;
  params: ReportParams<Record<string, unknown>>;
  locale: Locale;
};

export function ReportTabs({ report, params, locale }: Props) {
  const dimensions = report.dimensions ?? [];
  // One view is not a choice.
  if (dimensions.length < 2) return null;

  return (
    <nav aria-label="Views" className="-mb-2 flex gap-1 overflow-x-auto border-b">
      {dimensions.map((dimension) => {
        const active = params.dimension?.key === dimension.key;
        const label = report.dimensionLabel?.(dimension, params) ?? dimension.label;
        return (
          <Link
            key={dimension.key}
            href={reportHrefWith(report, params, { by: dimension.key })}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3.5 py-2 text-sm whitespace-nowrap transition-colors",
              active
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {label[locale]}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The "Over time" tab's bucket size, in the table's toolbar. Auto names what
 * it picked for this period, so the reader knows what they are looking at.
 */
export async function GrainSwitch({ report, params, grain, locale }: Props & { grain: string }) {
  const t = (await getDictionary(locale)).reports.salesMargin;
  const picked = resolveGrain("auto", params.period);
  const options: Grain[] = ["auto", "day", "week", "month"];
  return (
    <Segment
      items={options.map((option) => ({
        label: option === "auto" ? t.grain.auto.replace("{grain}", t.columns[picked]) : t.columns[option],
        href: reportHrefWith(report, params, { grain: option === "auto" ? null : option, page: null }),
        active: grain === option,
      }))}
    />
  );
}

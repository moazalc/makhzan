import Link from "next/link";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import { COMPARE_PRESETS, PERIOD_PRESETS } from "@/lib/reports/period";
import { reportHrefWith } from "@/modules/reports/engine";
import type { AnyReportMeta, ReportParams } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// The parameter bar: period, comparison, dimension, and the report's own knobs.
//
// Every control is a LINK, not a form. The report's whole state lives in the
// URL, so a control that changes state is a link to the state it changes to —
// which means the bar works with no client JavaScript, every setting is
// bookmarkable, the browser's back button steps through the reader's own
// exploration, and "save this view" is a name plus the address bar.
//
// A client-side control would have to serialise that state a second way and the
// two spellings would eventually disagree.
// ---------------------------------------------------------------------------

type BarProps = {
  report: AnyReportMeta;
  params: ReportParams<Record<string, unknown>>;
  /**
   * Passed in rather than read from the cookie, the way the document
   * components take theirs: it keeps this a pure function of its props, so the
   * print sheet can render it under a different locale and a test can render
   * it outside a request at all.
   */
  locale: Locale;
};

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <div className="flex flex-wrap items-center gap-1">{children}</div>
    </div>
  );
}

function Choice({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      // aria-current, not just a colour: the active period is information, and
      // a screen reader gets nothing from a background shade.
      aria-current={active ? "true" : undefined}
      className={cn(
        "rounded-md border px-2.5 py-1 text-sm transition-colors",
        active
          ? "border-primary bg-primary/10 font-medium text-primary"
          : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

export async function ParameterBar({ report, params, locale }: BarProps) {
  const dict = await getDictionary(locale);
  const t = dict.reports;

  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-card p-4 sm:flex-row sm:flex-wrap sm:gap-6">
      <Group label={t.period.label}>
        {PERIOD_PRESETS.filter((preset) => preset !== "custom").map((preset) => (
          <Choice
            key={preset}
            href={reportHrefWith(report, params, {
              period: preset === "this-month" ? null : preset,
              from: null,
              to: null,
            })}
            active={params.period.preset === preset}
          >
            {t.period[preset]}
          </Choice>
        ))}
        {/* A custom range has no preset button to press: it is arrived at from
            the date fields below, and shown here so the reader can see which
            window they are actually looking at. */}
        {params.period.preset === "custom" && (
          <span className="rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-sm font-medium text-primary">
            {params.period.label[locale]}
          </span>
        )}
      </Group>

      {report.dimensions?.length ? (
        <Group label={t.dimension.label}>
          {report.dimensions.map((dimension) => (
            <Choice
              key={dimension.key}
              href={reportHrefWith(report, params, { by: dimension.key })}
              active={params.dimension?.key === dimension.key}
            >
              {dimension.label[locale]}
            </Choice>
          ))}
        </Group>
      ) : null}

      {report.controls?.map((control) => (
        <Group key={control.key} label={control.label[locale]}>
          {control.options.map((option) => (
            <Choice
              key={option.value}
              href={reportHrefWith(report, params, { [control.key]: option.value })}
              active={String(params.extra[control.key] ?? "") === option.value}
            >
              {option.label[locale]}
            </Choice>
          ))}
        </Group>
      ))}

      {report.compare ? (
        <Group label={t.compare.label}>
          {COMPARE_PRESETS.map((preset) => (
            <Choice
              key={preset}
              href={reportHrefWith(report, params, {
                compare: preset === "none" ? null : preset,
              })}
              active={params.compare === preset}
            >
              {t.compare[preset]}
            </Choice>
          ))}
        </Group>
      ) : null}

      <CustomRange report={report} params={params} t={dict.reports.period} />
    </div>
  );
}

/**
 * The custom range, as a GET form.
 *
 * A form rather than links because two dates cannot be enumerated, and a GET
 * form keeps the same contract as everything else here: the submission is a
 * URL, so the result is still bookmarkable and still saveable as a view.
 *
 * Synchronous, and takes its strings from the parent: an async child would
 * suspend inside a synchronous render, which is exactly what the markup tests
 * cannot do and what the print sheet would trip over too.
 */
function CustomRange({
  report,
  params,
  t,
}: Omit<BarProps, "locale"> & { t: Dictionary["reports"]["period"] }) {
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const currentFrom = params.search.get("from") ?? day(params.period.from);
  // The stored bound is exclusive; the field shows the inclusive last day, the
  // way the reader typed it and the way the label prints it.
  const currentTo =
    params.search.get("to") ?? day(new Date(params.period.to.getTime() - 86_400_000));

  return (
    <form action={`/reports/${report.key}`} method="get" className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{t.custom}</span>
      <div className="flex flex-wrap items-end gap-2">
        {/* Everything the URL already carries has to ride along, or applying a
            date range would silently reset the dimension and the comparison. */}
        {carried(params).map(([key, value]) => (
          <input key={key} type="hidden" name={key} value={value} />
        ))}
        <input type="hidden" name="period" value="custom" />
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t.from}
          <input
            type="date"
            name="from"
            defaultValue={currentFrom}
            className="rounded-md border bg-background px-2 py-1 text-sm text-foreground"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t.to}
          <input
            type="date"
            name="to"
            defaultValue={currentTo}
            className="rounded-md border bg-background px-2 py-1 text-sm text-foreground"
          />
        </label>
        <button
          type="submit"
          className="rounded-md border bg-secondary px-3 py-1.5 text-sm font-medium hover:bg-secondary/80"
        >
          {t.apply}
        </button>
      </div>
    </form>
  );
}

/** The non-period parameters, so a date submission preserves them. */
function carried(params: ReportParams<Record<string, unknown>>) {
  const skip = new Set(["period", "from", "to"]);
  const out: [string, string][] = [];
  for (const [key, value] of params.search.entries()) {
    if (!skip.has(key)) out.push([key, value]);
  }
  return out;
}

import { CalendarDays } from "lucide-react";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";
import type { Locale } from "@/lib/i18n/config";
import { COMPARE_PRESETS, type PeriodPreset } from "@/lib/reports/period";
import { reportHrefWith } from "@/modules/reports/engine";
import type { AnyReportMeta, ReportParams } from "@/modules/reports/types";
import { LinkMenu } from "./link-menu";
import { Segment } from "./segment-links";

// ---------------------------------------------------------------------------
// The report bar: period, comparison, and the report's own switches, in one
// slim row above the figures.
//
// Every control is a LINK, not a form. The report's whole state lives in the
// URL, so a control that changes state is a link to the state it changes to —
// every setting is bookmarkable, the browser's Back button steps through the
// reader's own exploration, and "save this view" is a name plus the address bar.
//
// Long lists (the period's twelve presets, a currency list) open from a button
// rather than lying flat across the page: the bar has to stay one glance wide.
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
  /** The currencies the company uses; left out, a currency switch offers all of them. */
  currencies?: string[];
};

const PERIOD_GROUPS: { key: "days" | "weeks" | "months"; presets: PeriodPreset[] }[] = [
  { key: "days", presets: ["today", "yesterday"] },
  { key: "weeks", presets: ["this-week", "last-week", "last-7-days"] },
  {
    key: "months",
    presets: ["this-month", "last-month", "this-quarter", "this-year", "fiscal-ytd", "last-12-months"],
  },
];

/** A switch of up to three options, side by side; more open from a button. */
const INLINE_OPTIONS = 3;

/** The period menu's links, grouped — each keeps every other parameter. */
export function periodGroups(
  report: AnyReportMeta,
  params: ReportParams<Record<string, unknown>>,
  t: Dictionary["reports"]["period"],
) {
  return PERIOD_GROUPS.map((group) => ({
    label: t.groups[group.key],
    items: group.presets.map((p) => ({
      label: t[p],
      href: reportHrefWith(report, params, {
        period: p === "this-month" ? null : p,
        from: null,
        to: null,
      }),
      active: params.period.preset === p,
    })),
  }));
}

export async function ParameterBar({ report, params, locale, currencies }: BarProps) {
  const dict = await getDictionary(locale);
  const t = dict.reports;
  const preset = params.period.preset;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* A position report (aging, stock) has no period: it is "as of now",
          which is also why it has no comparison. */}
      {report.compare ? (
        <LinkMenu
          icon={<CalendarDays className="size-4 text-muted-foreground" aria-hidden />}
          value={preset === "custom" ? params.period.label[locale] : t.period[preset]}
          groups={periodGroups(report, params, t.period)}
        >
          <CustomRange report={report} params={params} t={t.period} />
        </LinkMenu>
      ) : null}

      {report.compare ? (
        <LinkMenu
          label={t.compare.label}
          value={t.compare[params.compare]}
          groups={[
            {
              items: COMPARE_PRESETS.map((c) => ({
                label: t.compare[c],
                href: reportHrefWith(report, params, { compare: c === "none" ? null : c }),
                active: params.compare === c,
              })),
            },
          ]}
        />
      ) : null}

      {report.controls?.map((control) => {
        const offered =
          control.key === "currency" && currencies
            ? control.options.filter((o) => currencies.includes(o.value))
            : control.options;
        // One choice is no choice.
        if (offered.length < 2) return null;
        const items = offered.map((option) => ({
          label: option.label[locale],
          href: reportHrefWith(report, params, { [control.key]: option.value }),
          active: String(params.extra[control.key] ?? "") === option.value,
        }));
        return items.length <= INLINE_OPTIONS ? (
          <Segment key={control.key} items={items} />
        ) : (
          <LinkMenu
            key={control.key}
            label={control.label[locale]}
            value={items.find((i) => i.active)?.label ?? "—"}
            groups={[{ items }]}
          />
        );
      })}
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
export function CustomRange({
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
    <form action={`/reports/${report.key}`} method="get" className="mt-1 flex flex-col gap-1.5 border-t px-2 pt-2 pb-1">
      <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{t.custom}</span>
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
  // A new period starts on the first page.
  const skip = new Set(["period", "from", "to", "page"]);
  const out: [string, string][] = [];
  for (const [key, value] of params.search.entries()) {
    if (!skip.has(key)) out.push([key, value]);
  }
  return out;
}
